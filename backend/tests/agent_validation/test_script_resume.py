"""公开任务在分批转换断点的累计计量与恢复。"""
import json
from threading import Event
from uuid import uuid4

import pytest

from tests.simplification_baseline import stop, wait_for, workload
from .controlled import CHAPTER, provider
from .test_admission import MODEL, execute
from .test_script_batches import plan, roster, setup_script


@pytest.mark.parametrize('layer', ['task', 'operation'])
def test_script_limit_keeps_verified_scene(layer):
    raw = '场1 山顶\n雪停。\n场2 海边\n潮涨。'
    replies = [roster(raw), plan('雪停。'), plan('潮涨。')]
    options = {'JELLYFISH_SOURCE_AGENT': '1', 'JELLYFISH_SOURCE_LIMITS': json.dumps({layer: {'requests': 1}})}
    with workload(iter(replies), worker_env=options, provider_handler=provider) as (client, _, receipts, launch):
        worker = launch()
        read, body = setup_script(client, worker, raw)
        before = read()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=body)
        task = execute(client, worker, accepted)
        assert task['status'] == 'failed' and '上限' in task['error'], task
        report = task['result']['budget']
        assert report[layer]['remaining']['requests'] == 0
        assert execute(client, worker, client.post(CHAPTER + '/analysis/tasks', json=body))['result'] == task['result']
        assert report['unprocessed'] == [[raw.index('场2'), len(raw)]]
        assert report['verified']['script_batches'][0]['parts'][-1]['excerpt'] == '雪停。'
        assert len(receipts) == 2 and read() == before


@pytest.mark.parametrize('interrupt', [None, 'call-1', 'return-1', 'call-2', 'return-2', 'call-3', 'return-3', 'adopted',
                                       'changed', 'tools', 'withdrawn', 'unknown', 'cancel'])
def test_resume_script(interrupt):
    raw = '场1 庭院\n动作：花开。\n场2 独立情境 山顶\n雪停。\n场3 独立情境 海边\n动作：潮涨。\n◆码头\n番;内容;长度\nB01;钟响;3秒\nB02;雨停;2秒'
    start = raw.index('◆')
    rule = dict(start=start, end=len(raw), title='◆', separator='~', note='※', indent=2,
                columns={'番': 'shot_number', '内容': 'action', '长度': 'duration'})
    replies = [roster(raw), plan('雪停。'), *((json.dumps(dict(parts=[], tables=[r])), 'stop')
                                          for r in (rule, dict(rule, separator=';')))]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        first = launch()
        read, body = setup_script(client, first, raw)

        def submit(data):
            return client.post(CHAPTER + '/analysis/tasks', json=data)

        initial = execute(client, first, submit(dict(body, request_id=str(uuid4()),
                                                    spans=[dict(start=0, end=raw.index('\n场2'))])))
        old = initial['result']['script_candidate']
        old['scenes'][0]['items'][0]['text'] = '手改花开。'
        client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                        structured_script=old)).raise_for_status()
        stop(first)
        before = read()
        body.update(basis_version=before['basis_version'], followup=dict(task_id=initial['task_id'],
                                                                      intent='reanalyze_with_new_budget'))
        accepted = submit(body)
        task_id = accepted.raise_for_status().json()['data']['task_id']
        if interrupt in ('changed', 'tools', 'withdrawn'):
            assert launch(interrupt='call-3').wait(timeout=45) == 81
            if interrupt == 'changed':
                old['scenes'][0]['items'][0]['text'] = '手改花开两次。'
                client.patch(CHAPTER, json=dict(expected_basis_version=before['basis_version'],
                                                structured_script=old)).raise_for_status()
                before = read()
            if interrupt == 'tools':
                client.patch(MODEL, json=dict(capability_profile=dict(tool_results=False))).raise_for_status()
            worker = launch(interrupt='withdrawn') if interrupt == 'withdrawn' else launch()
            task = execute(client, worker, accepted)
            assert task['status'] == 'failed' and len(receipts) == 3 and read() == before, task
            return
        if interrupt in ('unknown', 'cancel'):
            release = Event()

            def hold(_request):
                release.wait(30)
                return '{}'

            replies[-1] = (hold, 'stop')
            path = '/api/v1/film/tasks/' + task_id
            worker = launch()
            try:
                wait_for(worker, lambda: len(receipts) == 4)
                if interrupt == 'unknown':
                    worker.kill()
                    worker.wait(timeout=10)
                    worker = launch()
                else:
                    client.post(path + '/cancel', json={}).raise_for_status()
            finally:
                release.set()
            wait_for(worker, lambda: client.get(path + '/status').json()['data']['status'] in {'failed', 'cancelled'})
            task = client.get(path + '/result').raise_for_status().json()['data']
            assert task['status'] == ('failed' if interrupt == 'unknown' else 'cancelled')
            report = task['result']['budget']
            assert report['task']['used']['requests'] == 3 and report['verified']['script_batches']
            assert report['script_correction'] == [start, len(raw)]
            if interrupt == 'unknown':
                assert report['operation']['unknown']['input'] > 0
            retry = submit(dict(body, request_id=str(uuid4()), followup=dict(task_id=task_id, intent='retry')))
            assert retry.status_code == 409 and len(receipts) == 4 and read() == before
            return
        if interrupt:
            assert launch(interrupt=interrupt).wait(timeout=45) == (82 if interrupt == 'adopted' else 81)
            assert read() == before
            assert submit(body).raise_for_status().json()['data']['task_id'] == task_id
        worker = launch()
        task = execute(client, worker, accepted)
        assert task['status'] == 'succeeded', task
        result = task['result']
        assert result['goal']['complete']
        assert execute(client, worker, submit(body))['result'] == result
        assert len(receipts) == 4 and read() == before
        assert read()['structured_script']['scenes'][0]['items'][0]['text'] == '手改花开。'
        sent = [json.loads(r['request']['messages'][1]['content'])['raw_text'] for r in receipts[1:]]
        assert sent == ['场2 独立情境 山顶\n雪停。', raw[raw.index('场3'):], raw[start:]]
        candidate = result['script_candidate']
        assert [item['text'] for scene in candidate['scenes'] for item in scene['items']] == [
            '花开。', '雪停。', '潮涨。', '钟响', '雨停']
        for link in candidate['conversion']['links']:
            assert raw[link['start']:link['end']] == link['excerpt']
        for layer in ('task', 'operation'):
            used = result['budget'][layer]['used']
            assert used['requests'] == 3 and used['corrections'] == 1
        print(task_id, interrupt, used, task['elapsed_ms'])


def test_retry_only_resends_failed_scene():
    raw = '场1 山顶\n雪停。\n场2 海边\n潮涨。'
    replies = [roster(raw), plan('雪停。'), ('', 400), plan('潮涨。')]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        worker = launch()
        read, body = setup_script(client, worker, raw)
        before = read()
        body.update(suggestion='保留天气')
        task = execute(client, worker, client.post(CHAPTER + '/analysis/tasks', json=body))
        assert task['status'] == 'failed' and len(receipts) == 3, task
        again = dict(body, request_id=str(uuid4()), followup=dict(task_id=task['task_id'], intent='retry'))
        second = execute(client, worker, client.post(CHAPTER + '/analysis/tasks', json=again))
        sent = [json.loads(r['request']['messages'][1]['content']) for r in receipts[1:]]
        assert [item['raw_text'] for item in sent] == ['场1 山顶\n雪停。', '场2 海边\n潮涨。', '场2 海边\n潮涨。']
        assert sent[1] == sent[2] and '保留天气' in json.dumps(sent[2], ensure_ascii=False)
        assert second['status'] == 'succeeded' and second['result']['goal']['complete'], second
        assert second['result']['budget']['task']['used']['requests'] == 3
        assert read() == before


def test_truncated_batch_preserves_independent_scene():
    from .test_script_batches import convert

    result, requests = convert('场1 山顶\n雪停。\n场2 海边\n潮涨。', [(plan('雪停。')[0], 'length'), plan('潮涨。')])
    assert len(requests) == 2 and not result['goal']['complete']
    assert '截断' in result['script_batches'][0]['remaining']
    assert result['script_waits'][0]['excerpt'] == '雪停。'
    assert result['script_candidate']['scenes'][0]['items'][0]['text'] == '潮涨。'


def test_resume_script_with_verified_lookup():
    """在原文补查完成后、发送模型续问前退出，接管不重复计量已查内容。"""
    from .test_owner_correction import call, feedback

    raw = '场1 山顶\n雪停。\n场2 海边\n潮涨。'
    replies = [roster(raw), plan('雪停。'), (call('search_source', query='潮涨'), 'tool_calls'), plan('潮涨。')]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        first = launch()
        read, body = setup_script(client, first, raw)
        stop(first)
        before = read()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=body)
        assert launch(interrupt='call-3').wait(timeout=45) == 81 and len(receipts) == 3
        task = execute(client, launch(), accepted)
        assert task['status'] == 'succeeded' and task['result']['goal']['complete'], task
        assert len(receipts) == 4 and read() == before
        hit, = feedback(receipts[-1]['request'], 'search_source')['matches']
        assert hit['excerpt'] == '潮涨' and hit['start'] == raw.index('潮涨')
        for layer in ('task', 'operation'):
            used = task['result']['budget'][layer]['used']
            assert (used['requests'], used['tools']) == (3, 1)
