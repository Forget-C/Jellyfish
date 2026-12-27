"""最后一次主请求的真实受理与结束。"""

from contextlib import closing
import json
import sqlite3

import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_background import _history, _submit
from tests.agent_validation.lab_compaction import profile
from tests.agent_validation.lab_reply import _chat, _events, _finished
from tests.agent_validation.lab_tool_calls import read
from tests.simplification_baseline import RESULT, TEXT, wait_for, workload


@pytest.mark.parametrize('mode, layer, question', [
    ('submit', 'operation', '只提交后台精简，取得任务号即可。'),
    ('stream', 'task', '只提交后台精简，取得任务号即可。'),
    ('read', 'task', '概括之前的工具结果。'),
    ('mixed', 'operation', '列出历史结果，另提交后台精简。'),
    ('reply', 'task', '回答天气。'),
])
def test_last_request(mode, layer, question):
    def last(_request):
        with closing(sqlite3.connect(database)) as db:
            db.execute("UPDATE experiment_messages SET payload=json_set(payload, ?, 1) WHERE role='user'",
                       (f'$._execution_progress.layers.{layer}.limits.requests',))
            db.commit()
        if mode == 'reply':
            return '雨停了。'
        calls = _submit(TEXT) if mode != 'read' else []
        if mode in ('read', 'mixed'):
            calls.insert(0, {'id': 'read', 'type': 'function',
                             'function': {'name': 'read_tool_result', 'arguments': '{}'}})
        if mode == 'stream':
            return [({'tool_calls': [dict(calls[0], index=0)]}, 'tool_calls')]
        return calls

    reason = {'stream': 'chunks', 'reply': 'stop'}.get(mode, 'tool_calls')
    with workload(iter([(last, reason)]), provider_handler=provider) as (client, database, receipts, _):
        profile(database, native_streaming=mode == 'stream')
        _, url = _chat(client)
        submit = mode in ('submit', 'mixed', 'stream')
        body = {'request_id': '0', 'text': question + ('\n' + TEXT if submit else '')}
        assert client.post(url + '/turns', json=body).status_code == 202
        events = _finished(client, url)
        history = _history(client, url)
        tasks = [m for m in history['messages'] if m['role'] == 'task']
        text = events[-1]['payload']['text']
        assert history['messages'][-1]['content'] == text
        if submit:
            task, = tasks
            assert task['status'] == 'queued' and task['task_id'] in text
            assert '任务已受理' in text and not task['payload'].get('result')
        else:
            assert not tasks
        if mode in ('read', 'mixed'):
            assert events[-1]['type'] == 'turn.failed'
            assert events[-1]['payload']['error_code'] == 'LAB_REQUEST_LIMIT'
            assert '额度已用尽' in text
        else:
            assert events[-1]['type'] == 'turn.completed'
        if mode == 'reply':
            assert text == '雨停了。'
        assert client.post(url + '/turns', json=body).status_code == 202
        assert _events(client, url) == events and len(receipts) == 1
        with closing(sqlite3.connect(database)) as db:
            raw, = db.execute("SELECT payload FROM experiment_messages WHERE role='user'").fetchone()
        for layer_state in json.loads(raw)['_execution_progress']['layers'].values():
            assert layer_state['settled']['requests'] == 1
            assert layer_state['settled'].get('tools', 0) == int(submit)


@pytest.mark.parametrize('limit', [None, 6, 5])
def test_recheck_and_independent_submission_share_last_request(limit):
    """同一诊断先查来源，再在最后一批核对原稿并独立提交后台任务。"""

    def saved_turn():
        with closing(sqlite3.connect(database)) as db:
            raw, = db.execute("SELECT payload FROM experiment_messages WHERE role='user' AND session_id=?",
                              (session,)).fetchone()
            return json.loads(raw)

    def first(_request):
        if limit:
            with closing(sqlite3.connect(database)) as db:
                db.execute("""UPDATE experiment_messages SET payload=json_set(payload,
                           '$._execution_progress.layers.operation.limits.requests', ?) WHERE role='user'""",
                           (limit,))
                db.commit()
        return [{'id': 'short', 'type': 'function', 'function': {
            'name': 'simplify_script', 'arguments': json.dumps({'script_text': TEXT}),
        }}]

    final = '核实后的精简稿为“雨停了。”，另行提交的后台精简请查看任务卡。'
    cases = [(first, 'tool_calls'), (json.dumps(RESULT), 'stop'),
             (read('wrong', turn_id='0', tool_call_id='missing'), 'tool_calls'),
             (read('index', turn_id='0'), 'tool_calls'),
             (read('check', turn_id='0', tool_call_id='short') + _submit(TEXT), 'tool_calls')]
    complete = limit != 5
    if complete:
        cases.append((final, 'stop'))
    cases.append((json.dumps(RESULT), 'stop'))
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, launch):
        profile(database, tool_calling={'declaration': 'supported'})
        session, url = _chat(client)
        body = {'request_id': '0', 'text': '即时精简并核对原稿，另提交一份后台精简只取任务号。\n' + TEXT}
        assert client.post(url + '/turns', json=body).status_code == 202
        events = _finished(client, url)
        assert 'unavailable' in receipts[3]['request']['messages'][-1]['content']
        assert 'short' in receipts[4]['request']['messages'][-1]['content']
        task, = [m for m in _history(client, url)['messages'] if m['role'] == 'task']
        assert task['status'] == 'queued'
        row = saved_turn()
        results = row['_chat_tool_results']
        assert results['index']['lookup']['correction'] == results['wrong']['lookup']['diagnosis']
        if complete:
            assert events[-1]['type'] == 'turn.completed' and events[-1]['payload']['text'] == final
            assert results['check']['lookup']['resolved']
            outputs = {m['tool_call_id']: m['content'] for m in receipts[5]['request']['messages']
                       if m['role'] == 'tool'}
            assert json.loads(outputs['submit'])['task_id'] == task['task_id']
            assert RESULT['simplified_script_text'] in outputs['check']
        else:
            assert events[-1]['type'] == 'turn.failed' and events[-1]['payload']['error_code'] == 'LAB_REQUEST_LIMIT'
            assert task['task_id'] in events[-1]['payload']['text'] and 'check' not in results
        assert client.post(url + '/turns', json=body).status_code == 202
        assert _events(client, url) == events
        assert len(receipts) == (6 if complete else 5)
        for layer in row['_execution_progress']['layers'].values():
            assert layer['settled']['requests'] == len(receipts)
            assert not layer['reserved'].get('requests')
            assert layer['settled']['tools'] == (5 if complete else 4)
            assert layer['settled']['corrections'] == 1
        worker = launch()
        path = '/api/v1/film/tasks/' + task['task_id'] + '/result'
        wait_for(worker, lambda: client.get(path).json()['data']['status'] == 'succeeded')
        delivered, = [m for m in _history(client, url)['messages'] if m['role'] == 'task']
        assert delivered['id'] == task['id'] and delivered['payload']['result'] == RESULT
        assert len(receipts) == (7 if complete else 6)
        assert saved_turn()['_execution_progress'] == row['_execution_progress']


def test_last_submission_does_not_hide_missing_lookup():
    def first(_request):
        with closing(sqlite3.connect(database)) as db:
            db.execute("""UPDATE experiment_messages SET payload=json_set(payload,
                       '$._execution_progress.layers.operation.limits.requests', 2) WHERE role='user'""")
            db.commit()
        return read('missing', turn_id='0', tool_call_id='unknown')

    with workload(iter([(first, 'tool_calls'), (_submit(TEXT), 'tool_calls')]),
                  provider_handler=provider) as (client, database, receipts, _):
        profile(database, tool_calling={'declaration': 'supported'})
        _, url = _chat(client)
        body = {'request_id': '0', 'text': '查证原结果，另提交后台精简。\n' + TEXT}
        assert client.post(url + '/turns', json=body).status_code == 202
        end = _finished(client, url)[-1]
        task, = [m for m in _history(client, url)['messages'] if m['role'] == 'task']
        assert len(receipts) == 2 and task['task_id'] in end['payload']['text']
        assert end['type'] == 'turn.failed' and end['payload']['error_code'] == 'LAB_REQUEST_LIMIT'
        assert '最后一次' in str(receipts[-1]['request']['messages'])


def test_last_submission_does_not_replace_unpublished_draft():
    def first(_request):
        with closing(sqlite3.connect(database)) as db:
            db.execute("""UPDATE experiment_messages SET payload=json_set(payload,
                       '$._execution_progress.layers.operation.limits.requests', 3) WHERE role='user'""")
            db.commit()
        return [{'id': 'draft', 'type': 'function', 'function': {
            'name': 'simplify_script', 'arguments': json.dumps({'script_text': TEXT}),
        }}]

    cases = [(first, 'tool_calls'), (json.dumps(RESULT), 'stop'), (_submit(TEXT), 'tool_calls')]
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        profile(database, tool_calling={'declaration': 'supported'})
        _, url = _chat(client)
        body = {'request_id': '0', 'text': '立即返回精简稿，另提交后台精简。\n' + TEXT}
        assert client.post(url + '/turns', json=body).status_code == 202
        end = _finished(client, url)[-1]
        task, = [m for m in _history(client, url)['messages'] if m['role'] == 'task']
        assert len(receipts) == 3 and task['task_id'] in end['payload']['text']
        assert end['type'] == 'turn.failed' and end['payload']['error_code'] == 'LAB_REQUEST_LIMIT'
