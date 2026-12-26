import asyncio
import json
from uuid import uuid4

import pytest

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider, reject_other_creator
from .handover import inputs, candidate
from .test_admission import execute


@pytest.mark.parametrize('fault, spare', [(429, False), (503, False), (503, True), (400, False)])
def test_explicit_retry(fault, spare):
    assert not (BACKEND / '.env').exists()
    replies = [(None, fault), (json.dumps(candidate(), ensure_ascii=False), 'stop')]
    env = {'JELLYFISH_SOURCE_AGENT': '1'}
    if fault == 400:
        env['JELLYFISH_SOURCE_LIMITS'] = '{"operation":{"requests":1}}'
    with workload(iter(replies), worker_env=env, provider_handler=provider) as (client, database, receipts, launch):
        version = client.get(CHAPTER).raise_for_status().json()['data']['basis_version']
        client.patch(CHAPTER, json=dict(raw_text=inputs().raw_text, expected_basis_version=version)).raise_for_status()
        worker = launch()

        def submit(**body):
            return client.post(CHAPTER + '/analysis/tasks', json=body)

        if spare:
            client.patch('/api/v1/llm/models/model', json=dict(capability_profile=dict(max_output_tokens=4096))).raise_for_status()
        key = str(uuid4())
        advice = '请核对两处称呼'
        original = execute(client, worker, submit(request_id=key, suggestion=advice))
        assert original['status'] == 'failed' and original['error']
        assert submit(request_id=key, suggestion=advice).json()['data']['task_id'] == original['task_id']
        assert submit(request_id=key, scope='full').status_code == 409
        assert len(receipts) == 1
        retry = str(uuid4())
        assert submit(request_id=retry).status_code == 409
        action = dict(intent='retry', task_id=original['task_id'])
        if fault == 503:
            assert submit(request_id=retry, followup=action).status_code == 409
            assert submit(request_id=retry, followup=dict(action, intent='reanalyze_with_new_budget')).status_code == 409
            assert submit(request_id=retry, followup=dict(action, accept_duplicate_charge=1)).status_code == 422
            for choice in (dict(action='answer', answer='继续'), dict(action='extend', amount=1)):
                decision = dict(choice, task_id=original['task_id'], question_id=original['task_id'])
                assert submit(request_id=retry, decision=decision).status_code == 409
            action['accept_duplicate_charge'] = True
            asyncio.run(reject_other_creator(database, CHAPTER + '/analysis/tasks',
                                             followup=dict(action, intent='reanalyze_with_new_budget')))
            assert len(receipts) == 1
        assert submit(request_id=retry, followup=action, suggestion='替换建议').status_code == 409
        assert submit(request_id=retry, followup=action, suggestion='').status_code == 409
        child = execute(client, worker, submit(request_id=retry, followup=action))
        assert all(advice in json.dumps(r['request']['messages'], ensure_ascii=False) for r in receipts)
        assert submit(request_id=retry, followup=action).json()['data']['task_id'] == child['task_id'] != original['task_id']
        path = '/api/v1/film/tasks/'
        assert client.get(path + child['task_id'] + '/status').json()['data']['retry_of_task_id'] == original['task_id']
        retained = client.get(path + original['task_id'] + '/result').json()['data']
        for field in ('status', 'result', 'error', 'error_code'):
            assert retained[field] == original[field]
        if fault == 400:
            assert child['status'] == 'failed' and len(receipts) == 1
            assert child['result']['budget']['stop_reason'] == '操作总预算：模型请求次数已达上限'
            return
        if fault == 503:
            assert receipts[0]['http'] == 503
            report = original['result']['budget']
            assert report['stages']['initial']['unavailable'] == 1
            assert report['pending_output'] > 0
            assert report['task']['used']['output'] == report['operation']['used']['output'] == report['pending_output']
            assert '重复计费' in str(original), original.get('error')
            if spare:
                assert child['status'] == 'succeeded' and len(receipts) == 2
                for layer in ('task', 'operation'):
                    assert report[layer]['remaining']['output'] > 0
                    assert child['result']['budget'][layer]['reserved'] == report[layer]['reserved']
                return
            assert child['status'] == 'failed' and len(receipts) == 1
            assert '待核实' in child['result']['budget']['stop_reason']
            assert child['result']['budget']['pending_output'] == report['pending_output']
            return
        assert child['status'] == 'succeeded', child.get('error')
        assert [r['http'] for r in receipts] == [fault, 200]
        assert child['result']['applied']
        report = child['result']['budget']
        assert report['operation']['used']['requests'] == report['task']['used']['requests'] == 2
        assert report['stages']['retry']['estimated_input'] > 0


def test_revision_shares_operation_until_new_authorization():
    assert not (BACKEND / '.env').exists()
    env = {'JELLYFISH_SOURCE_AGENT': '1', 'JELLYFISH_SOURCE_LIMITS': '{"operation":{"requests":1}}'}
    with workload(iter([(None, 429), (None, 429)]), worker_env=env, provider_handler=provider) as (client, _, receipts, launch):
        def submit(**body):
            return client.post(CHAPTER + '/analysis/tasks', json=dict(request_id=str(uuid4()), **body))

        def save(raw):
            version = client.get(CHAPTER).json()['data']['basis_version']
            return client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=version)).raise_for_status().json()['data']

        save(inputs().raw_text)
        worker = launch()
        original = execute(client, worker, submit())
        updated = save(inputs().raw_text + '雨停了。')
        client.patch('/api/v1/llm/models/model', json=dict(params=dict(temperature=0.5))).raise_for_status()
        action = dict(task_id=original['task_id'], intent='retry')
        assert submit(followup=action).status_code == 409
        revision = dict(scope='full', basis_version=updated['basis_version'], followup=dict(action, intent='revise'))
        blocked = submit(**revision)
        assert blocked.status_code == 409
        token = blocked.json()['data']['target']['confirmation']
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(request_id=str(uuid4()), **revision),
                               headers={'X-Storyboard-Model': token})
        revised = execute(client, worker, accepted)
        assert len(receipts) == 1 and '操作总预算' in revised['result']['budget']['stop_reason']
        fresh = execute(client, worker, submit(followup=dict(task_id=revised['task_id'], intent='reanalyze_with_new_budget')))
        assert len(receipts) == 2 and receipts[-1]['request']['temperature'] == 0.5
        assert fresh['result']['budget']['operation']['used']['requests'] == 1


@pytest.mark.parametrize('followup', [
    {'intent': 'retry'}, {'task_id': 'prior', 'intent': 'reanalyze'},
    {'task_id': 'prior', 'intent': 'retry', 'budget': 100},
])
def test_followup_contract(followup):
    from pydantic import ValidationError
    from app.services.chapters.tasks import SourceAnalysisRequest

    with pytest.raises(ValidationError):
        SourceAnalysisRequest(request_id='new', followup=followup)


@pytest.mark.parametrize('cancel', [False, True])
def test_reconcile_late_response(cancel):
    """失去执行权后可结算原请求，不能交付原回包。"""
    import sqlite3
    from threading import Event
    from tests.simplification_baseline import wait_for
    from .test_mysql_budget import measured, submit

    release = Event()

    def delayed(_request):
        assert release.wait(45)
        return json.dumps(candidate(), ensure_ascii=False)

    assert not (BACKEND / '.env').exists()
    with workload(iter([(delayed, 'stop'), (json.dumps(candidate(), ensure_ascii=False), 'stop')]), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=measured) as (client, database, receipts, launch):
        task, get = submit(client)
        before = get(CHAPTER)
        old = launch(interrupt='late')
        try:
            wait_for(old, lambda: len(receipts) == 1)
            if cancel:
                client.post(task + '/cancel', json={}).raise_for_status()
            worker = launch()
            wait_for(worker, lambda: get(task + '/status')['status'] == ('cancelled' if cancel else 'failed'))
            original = get(task + '/result')
            assert original['result']['budget']['pending_output'] > 0
        finally:
            release.set()
        assert old.wait(timeout=15) == 82
        settled = get(task + '/result')
        assert get(CHAPTER) == before and len(receipts) == 1
        assert settled == original
        assert settled['usage']['stages']['initial']['unavailable'] == 1
        # 终态回执冻结。取消后没有重试载体，另核对原操作已补记的实耗。
        with sqlite3.connect(database) as db:
            progress, = db.execute('SELECT execution_progress FROM tasks WHERE id=?', (original['task_id'],)).fetchone()
        usage = json.loads(progress)['chapter']['operation_usage']
        assert (usage['requests'], usage['input'], usage['output']) == (1, 240, 75)
        assert usage['pending_requests'] == usage['pending_input'] == usage['pending_output'] == 0
        if cancel:
            return
        action = dict(intent='retry', task_id=original['task_id'])
        child = execute(client, worker, client.post(CHAPTER + '/analysis/tasks',
                        json=dict(request_id=str(uuid4()), followup=action)))
        assert child['status'] == 'succeeded' and child['result']['applied']
        assert len(receipts) == 2
        assert get(task + '/result') == original
        report = child['result']['budget']
        for layer in ('task', 'operation'):
            used = report[layer]['used']
            assert (used['requests'], used['input'], used['output']) == (2, 480, 150)
            assert report[layer]['reserved']['output'] == 0


@pytest.mark.parametrize('segmented', [False, True])
def test_retry_rebuilds_progress(segmented):
    from .test_batches import call

    assert not (BACKEND / '.env').exists()
    rounds = [(call('search_source', 'find', query='工程师'), 'tool_calls'),
              (call('submit_events', 'first', request='one', body=candidate()), 'tool_calls'),
              ('{}', 'stop'), ('{"done":true}', 'stop')]
    raw = inputs().raw_text
    if segmented:
        from .handover import passage

        def segment(letter, action):
            row = passage(letter * 6000 + '。', action)
            row['events'][0]['audience'] = letter
            return json.dumps(dict(classifications=[row]), ensure_ascii=False), 'stop'

        raw = '甲' * 6000 + '。' + '乙' * 6000 + '。'
        rounds = [segment('甲', '进场'), (None, 429), segment('乙', '退场'), ('{"links":[]}', 'stop')]
    with workload(iter(rounds), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider, candidate_requests=8) as (client, _, receipts, launch):
        version = client.get(CHAPTER).json()['data']['basis_version']
        client.patch(CHAPTER, json=dict(raw_text=raw, source_identities=[], source_explanations=[],
                                       expected_basis_version=version)).raise_for_status()
        worker = launch()

        def submit(**body):
            return execute(client, worker, client.post(CHAPTER + '/analysis/tasks',
                           json=dict(request_id=str(uuid4()), **body)))

        original = submit()
        assert original['status'] == 'failed' and len(receipts) == (2 if segmented else 3)
        child = submit(followup=dict(intent='retry', task_id=original['task_id']))
        assert len(receipts) == 4
        if segmented:
            assert child['status'] == 'succeeded'
            assert json.loads(receipts[2]['request']['messages'][-1]['content'])['segment_start'] == 6001
            events = client.get(CHAPTER).json()['data']['understanding']['events']
            assert [e['action'] for e in events] == ['进场', '退场']
            return

        def feedback(index):
            return {m['tool_call_id']: json.loads(m['content']) for m in receipts[index]['request']['messages']
                    if m['role'] == 'tool'}
        before, after = feedback(2), feedback(3)
        assert after.keys() == {'first', 'find'}
        assert after['first']['issues'] == before['first']['issues']
        assert after['first']['refs'].keys().isdisjoint(before['first']['refs'])
        assert after['find']['matches'][0]['reference'] != before['find']['matches'][0]['reference']
        assert child['status'] == 'succeeded' and child['result']['applied']
        assert client.get(CHAPTER).json()['data']['understanding']['events'] == child['result']['events']


def test_draft_retry_rechecks_bound_chapter():
    """另一窗口已保存正式章时，不能沿用旧稿名义继续外发。"""
    endpoint = CHAPTER.removesuffix('/chapter') + '/drafts/analysis/tasks'
    with workload(iter([(None, 429)]), provider_handler=provider) as (client, _, calls, launch):
        body = dict(project_id='project', chapter_id='chapter', draft_id=str(uuid4()),
                    raw_text='雨停了。', request_id='draft', suggestion='核对降雨')
        original = execute(client, launch(), client.post(endpoint, json=body))
        assert original['status'] == 'failed'
        retry = dict(body, request_id='retry', followup=dict(intent='retry', task_id=original['task_id']))
        for change in (dict(suggestion=''), dict(raw_text='晴。'), dict(draft_id=str(uuid4()))):
            assert client.post(endpoint, json=retry | change).status_code == 409
        version = client.get(CHAPTER).raise_for_status().json()['data']['basis_version']
        client.patch(CHAPTER, json=dict(raw_text='另一窗口。', expected_basis_version=version)).raise_for_status()
        assert client.post(endpoint, json=retry).status_code == 409
        assert len(calls) == 1
