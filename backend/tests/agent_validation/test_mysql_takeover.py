"""Overlap real Workers at a saved response, using public chapter and task receipts."""
import json
import os
import signal
from threading import Event
from uuid import uuid4

import pytest

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import workload, wait_for

from .controlled import CHAPTER
from .handover import candidate
from .test_admission import execute
from .test_mysql_budget import measured, submit

pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')


@pytest.mark.parametrize('mode', ['normal', 'resume', 'edit', 'cancel', 'after', 'revoke', 'stale', 'draft'])
def test_takeover(mode):
    release = Event()

    def answer(_request):
        assert release.wait(30)
        return json.dumps(candidate(), ensure_ascii=False)

    call = dict(type='function', id='read', function=dict(name='search_source', arguments=json.dumps(dict(query='林渡'))))
    rounds = iter([([call], 'tool_calls'), (answer, 'stop')])
    options = {}
    waiting = mode in ('revoke', 'stale')
    if waiting:
        options['tighten'] = '{"operation":{"requests":1}}'
    with workload(rounds, worker_env=options, provider_handler=measured,
                  mysql=True) as (client, _, receipts, launch):
        draft = str(uuid4()) if mode == 'draft' else None
        task, get = submit(client, draft_id=draft) if draft else submit(client, interactive=waiting)
        initial_history = get(CHAPTER + '/history')
        old = None
        try:
            if mode != 'normal':
                old = launch(interrupt='takeover')
                wait_for(old, lambda: os.waitpid(old.pid, os.WNOHANG | os.WUNTRACED)[0])
                assert len(receipts) == 1
            worker = launch()
            if waiting:
                wait_for(worker, lambda: get(task + '/status')['stage'] == 'awaiting_source_answer')
                current = get(task + '/result')
                pending = current['result']['pending']
                endpoint = CHAPTER + '/analysis/tasks'
                decision = dict(task_id=current['task_id'], question_id=pending['id'], action='extend', amount=1)
                if mode == 'stale':
                    client.patch(CHAPTER, json=dict(raw_text='已替换正文。',
                                                  expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
                else:
                    revoke = dict(task_id=current['task_id'], question_id=pending['id'], action='revoke')
                    client.post(endpoint, json=dict(request_id=str(uuid4()), decision=revoke)).raise_for_status()
                    assert '撤销' in get(task + '/result')['result']['budget']['stop_reason']
                chapter = get(CHAPTER)
                history = get(CHAPTER + '/history')
                result = get(task + '/result')
                old.send_signal(signal.SIGCONT)
                assert old.wait(timeout=10) == 82
                assert client.post(endpoint, json=dict(request_id=str(uuid4()), decision=decision)).status_code == 409
                assert get(task + '/result') == result and len(receipts) == 1
                assert chapter == get(CHAPTER) and history == get(CHAPTER + '/history')
                return
            wait_for(worker, lambda: len(receipts) == 2)
            if mode == 'resume':
                old.send_signal(signal.SIGCONT)
                assert old.wait(timeout=10) == 82
                assert get(task + '/status')['status'] == 'running'
            if mode == 'edit':
                client.patch(CHAPTER, json=dict(raw_text='已替换正文。',
                                              expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
            if mode == 'cancel':
                client.post(task + '/cancel', json={}).raise_for_status()
            if draft:
                active = str(uuid4())
            before = get(CHAPTER)
            release.set()
            wait_for(worker, lambda: get(task + '/status')['status'] in {'failed', 'succeeded', 'cancelled'})
            result = get(task + '/result')
            chapter = get(CHAPTER)
            history = get(CHAPTER + '/history')

            if mode == 'after':
                client.post(task + '/cancel', json={}).raise_for_status()
            if old and mode != 'resume':
                old.send_signal(signal.SIGCONT)
                assert old.wait(timeout=10) == 82
            assert result == get(task + '/result')
            assert chapter == get(CHAPTER)
            assert history == get(CHAPTER + '/history')
            assert result['task_id'] == task.rsplit('/', 1)[1]
            assert len(receipts) == 2
            assert json.loads(receipts[1]['request']['messages'][-1]['content'])['status'] == '完整'
            if draft:
                assert result['status'] == 'succeeded' and result['result']['draft_id'] == draft
                save = dict(raw_text=before['raw_text'], source_classifications=result['result']['classifications'],
                            expected_basis_version=before['basis_version'],
                            draft_analysis=dict(draft_id=active, task_id=result['task_id']))
                assert client.patch(CHAPTER, json=save).status_code == 409
                assert before == get(CHAPTER) and initial_history == get(CHAPTER + '/history')
            elif mode == 'edit':
                assert before == chapter and chapter['raw_text'] == '已替换正文。'
                assert result['result']['applied'] is False
                assert '依据已变化' in result['result']['not_applied_reason']
            elif mode == 'cancel':
                assert before == chapter and result['status'] == 'cancelled'
            else:
                assert result['status'] == 'succeeded' and result['result']['applied']
                assert [(e['start'], e['end'], e['action']) for e in chapter['understanding']['events']] == [
                    (0, 8, '工程师在车间外'), (8, 22, '林渡递眼镜给阿旧'),
                    (22, 34, '阿旧误认所有者'), (34, 46, '林渡澄清眼镜属于工程师')]
                assert not result['result'].get('pending_events')
                transfer = chapter['understanding']['events'][1]
                assert [(p['role'], p['name']) for p in transfer['participants']] == [
                    ('递交者', '林渡'), ('接收者', '阿旧'), ('物品', '眼镜'), ('所有者', '工程师')]
                assert [(r['subject'], r['kind'], r['target'], r['status']) for r in transfer['relations']] == [
                    ('林渡', '持有', '眼镜', '结束'), ('阿旧', '持有', '眼镜', '成立'), ('眼镜', '所属', '工程师', '成立')]
                report = result['result']['budget']
                assert report['search_results'] == ['完整']
                for scope in ('task', 'operation'):
                    settled = report[scope]['settled']
                    assert (settled['requests'], settled['tools'], settled['input'], settled['output']) == (2, 1, 480, 150)
        finally:
            release.set()
            if old and old.poll() is None:
                old.kill()


def test_late_unconfirmed_request():
    release = Event()

    def delayed(_request):
        assert release.wait(30)
        return json.dumps(candidate(), ensure_ascii=False)

    with workload(iter([(delayed, 'stop'), (json.dumps(candidate(), ensure_ascii=False), 'stop')]), worker_env={},
                  provider_handler=measured, mysql=True) as (client, _, receipts, launch):
        task, get = submit(client, interactive=True)
        before = get(CHAPTER)
        old = launch(interrupt='late')
        try:
            wait_for(old, lambda: len(receipts) == 1)
            worker = launch()
            wait_for(worker, lambda: get(task + '/status')['status'] == 'failed')
            result = get(task + '/result')
            assert 'response' not in receipts[0]
        finally:
            release.set()
        assert old.wait(timeout=10) == 82
        assert len(receipts) == 1 and receipts[0]['http'] == 200
        settled = get(task + '/result')
        assert settled['result'] == result['result'] and get(CHAPTER) == before
        assert settled == result  # 迟报仅结算原调用，终态回执保持冻结。
        assert result['error_code'] == 'chapter_request_unknown'
        report = result['result']['budget']
        assert report['pending_output'] > 0 and report['task']['used']['requests'] == 1

        endpoint = CHAPTER + '/analysis/tasks'
        body = dict(request_id=str(uuid4()), followup=dict(task_id=result['task_id'], intent='retry'), interactive=True)
        recovered = execute(client, worker, client.post(endpoint, json=body))
        assert recovered['status'] == 'succeeded' and recovered['result']['applied']
        chapter = get(CHAPTER)
        history = get(CHAPTER + '/history')
        assert recovered['result']['events'] == chapter['understanding']['events']
        assert execute(client, worker, client.post(endpoint, json=body)) == recovered
        assert chapter == get(CHAPTER) and history == get(CHAPTER + '/history')
        # 补核后操作累计可更新，原任务终态和已发布的结果仍须冻结。
        final_result = get(task + '/result')
        for key in ('task_id', 'status', 'stage', 'error_code', 'result'):
            assert final_result[key] == result[key]
        assert len(receipts) == 2
        for scope in ('task', 'operation'):
            assert report[scope]['unknown']['output'] > 0
            final = recovered['result']['budget'][scope]
            assert final['unknown'] == dict(input=0, output=0)
            settled = final['settled']
            assert (settled['requests'], settled['input'], settled['output']) == (2, 480, 150)
