"""S02a 默认实验室与旧实验选择下的独立受理、格式备用和拒绝。"""

from contextlib import closing
import json
import sqlite3

import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_background import _history, _submit
from tests.agent_validation.lab_compaction import ask, profile
from tests.agent_validation.lab_reply import _chat, _finished
from tests.simplification_baseline import RESULT, TEXT, wait_for, workload


@pytest.mark.parametrize('legacy', [False, True])
@pytest.mark.parametrize('change,expected', [('none', 4), ('missing_policy', 2), ('wrong_basis', 3), ('wrong_retry', 3), ('retry', 4)])
def test_background_fallback_requires_original_authority(legacy, change, expected):
    """只扰动隔离库内已受理任务，检查真实 Worker 是否另发备用请求。"""
    def invalid_structure(_body):
        if change in ('wrong_basis', 'wrong_retry'):
            with closing(sqlite3.connect(database)) as db:
                state = json.loads(db.execute('SELECT execution_progress FROM tasks').fetchone()[0])
                first, = state['requests'].values()
                first['basis'] = 'other'
                db.execute('UPDATE tasks SET execution_progress=?', (json.dumps(state),))
                db.commit()
        return '[]'

    technical = change in ('wrong_retry', 'retry')
    cases = [(_submit(TEXT), 'tool_calls'), ('已受理。', 'stop'),
             (invalid_structure, 503 if technical else 'stop'), (json.dumps(RESULT), 'stop')]
    options = {'JELLYFISH_SOURCE_AGENT': '1'} if legacy else {}
    with workload(iter(cases), worker_env=options, provider_handler=provider) as (client, database, receipts, launch):
        profile(database)
        _, url = _chat(client)
        ask(client, url, 1, '只提交后台精简，取得任务号即可。\n' + TEXT)

        def card():
            task, = [m for m in _history(client, url)['messages'] if m['role'] == 'task']
            return task

        queued = card()
        assert queued['status'] == 'queued' and len(receipts) == 2
        if change == 'missing_policy':
            with closing(sqlite3.connect(database)) as db:
                db.execute("UPDATE tasks SET input_snapshot=json_remove(input_snapshot, '$.execution_policy')")
                db.commit()
        worker = launch()
        wait_for(worker, lambda: card()['status'] in ('succeeded', 'failed'))
        task_id = queued['task_id']
        result = client.get(f'/api/v1/film/tasks/{task_id}/result').raise_for_status().json()['data']
        assert result['status'] == card()['status']
        print(legacy, change, task_id, result['status'], len(receipts))
        assert len(receipts) == expected
        if change in ('none', 'retry'):
            assert result['status'] == 'succeeded' and result['result'] == RESULT
            assert 'response_format' in receipts[2]['request']
            assert ('response_format' in receipts[3]['request']) == technical
        else:
            assert result['status'] == 'failed'


def test_inline_retry_must_match_the_first_request():
    """内层首次调用收到明确技术失败，错误归属的旧回执不能授权重试。"""
    def invalidate(_request):
        with closing(sqlite3.connect(database)) as db:
            row = db.execute("SELECT payload FROM experiment_messages WHERE role='user'").fetchone()
            data = json.loads(row[0])
            _, inner = data['_execution_progress']['requests'].values()
            inner['basis'] = 'other'
            db.execute("UPDATE experiment_messages SET payload=? WHERE role='user'", (json.dumps(data),))
            db.commit()
        return ''

    call = [{'id': 'immediate', 'type': 'function', 'function': {
        'name': 'simplify_script', 'arguments': json.dumps({'script_text': TEXT}),
    }}]
    cases = [(call, 'tool_calls'), (invalidate, 503), (json.dumps(RESULT), 'stop'), ('不应继续', 'stop')]
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        _, url = _chat(client)
        body = {'request_id': '1', 'text': '立即精简以下原文。\n' + TEXT}
        assert client.post(url + '/turns', json=body).status_code == 202
        assert _finished(client, url)[-1]['type'] == 'turn.failed'
        assert len(receipts) == 2
        assert not any(m['role'] == 'task' for m in _history(client, url)['messages'])
