"""最后一次主请求的真实受理与结束。"""

from contextlib import closing
import json
import sqlite3

import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_background import _history, _submit
from tests.agent_validation.lab_compaction import profile
from tests.agent_validation.lab_reply import _chat, _events, _finished
from tests.simplification_baseline import TEXT, workload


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
