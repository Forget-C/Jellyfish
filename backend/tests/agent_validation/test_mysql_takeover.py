"""Overlap real Workers at a saved response, using public chapter and task receipts."""
import json
import os
import signal
from threading import Event

import pytest

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import workload, wait_for

from .controlled import CHAPTER
from .handover import candidate
from .test_mysql_budget import measured, submit

pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')


@pytest.mark.parametrize('mode', ['normal', 'resume', 'edit', 'cancel', 'after'])
def test_takeover(mode):
    release = Event()

    def answer(_request):
        assert release.wait(30)
        return json.dumps(candidate(), ensure_ascii=False)

    call = dict(type='function', id='read', function=dict(name='search_source', arguments=json.dumps(dict(query='林渡'))))
    rounds = iter([([call], 'tool_calls'), (answer, 'stop')])
    with workload(rounds, worker_env={'JELLYFISH_SOURCE_AGENT': '1'}, provider_handler=measured,
                  mysql=True) as (client, _, receipts, launch):
        task, get = submit(client)
        old = None
        try:
            if mode != 'normal':
                old = launch(interrupt='takeover')
                wait_for(old, lambda: os.waitpid(old.pid, os.WNOHANG | os.WUNTRACED)[0])
                assert len(receipts) == 1
            worker = launch()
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
            before = get(CHAPTER)
            release.set()
            wait_for(worker, lambda: get(task + '/status')['status'] in {'failed', 'succeeded', 'cancelled'})
            result = get(task + '/result')
            chapter = get(CHAPTER)
            history = get(CHAPTER + '/history')
            print(mode, result, chapter['understanding'])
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
            if mode == 'edit':
                assert before == chapter and chapter['raw_text'] == '已替换正文。'
                assert result['result']['applied'] is False
                assert '依据已变化' in result['result']['not_applied_reason']
            elif mode == 'cancel':
                assert before == chapter and result['status'] == 'cancelled'
            else:
                assert result['status'] == 'succeeded' and result['result']['applied']
                assert [(e['start'], e['end'], e['action']) for e in chapter['understanding']['events']] == [
                    (0, 8, '工程师在车间外'), (22, 34, '阿旧误认所有者'), (34, 46, '林渡澄清眼镜属于工程师')]
                pending, = result['result']['pending_events']
                assert pending['index'] == 1 and '身份' in pending['reasons'][0]
                assert result['result']['budget']['search_results'] == ['完整']
        finally:
            release.set()
            if old and old.poll() is None:
                old.kill()


def test_late_unconfirmed_request():
    release = Event()

    def delayed(_request):
        assert release.wait(30)
        return json.dumps(candidate(), ensure_ascii=False)

    with workload(iter([(delayed, 'stop')]), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=measured, mysql=True) as (client, _, receipts, launch):
        task, get = submit(client)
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
        assert get(task + '/result') == result and get(CHAPTER) == before
        assert result['error_code'] == 'chapter_request_unknown'
        report = result['result']['budget']
        assert report['pending_output'] > 0 and report['task']['used']['requests'] == 1
