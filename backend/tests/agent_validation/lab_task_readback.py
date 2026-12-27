"""I-06 独立轮次回读历史受理回执与实时任务。"""

from contextlib import closing
import json
import sqlite3

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_background import _history, _submit
from tests.agent_validation.lab_compaction import ask, profile
from tests.agent_validation.lab_reply import _chat, _events
from tests.agent_validation.lab_tool_calls import read
from tests.simplification_baseline import RESULT, TEXT, wait_for, workload


def _received(receipts):
    return json.loads(receipts[-1]['request']['messages'][-1]['content'])


def test_background_task_original_and_live():
    ref = {'turn_id': '1', 'tool_call_id': 'submit'}
    cases = [(_submit(TEXT), 'tool_calls'), ('后台已受理。', 'stop'),
             (json.dumps(RESULT), 'stop'), (read('index', turn_id='1'), 'tool_calls'),
             (read('old', **ref), 'tool_calls'), (read('now', **ref, view='current'), 'tool_calls'),
             ('已完成。', 'stop')]
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, launch):
        profile(database)
        session, url = _chat(client)
        ask(client, url, 1, '只提交后台精简。' + TEXT)
        original = _received(receipts)
        task_id = original['task_id']
        assert original['status'] == 'queued'
        worker = launch()
        task = '/api/v1/film/tasks/' + task_id + '/result'
        wait_for(worker, lambda: client.get(task).json()['data']['status'] == 'succeeded')
        question = '核对原回执与现在的任务进度。'
        ask(client, url, 2, question)
        assert json.loads(_received(receipts[:-1])['content']) == original
        latest = json.loads(_received(receipts)['content'])
        assert latest['status'] == 'succeeded' and latest['result'] == RESULT
        assert latest['task_id'] == task_id
        assert _received(receipts[:-2])['results'] == [
            {**ref, 'tool': 'submit_analysis_task', 'task_id': task_id}]
        ask(client, url, 2, question)
        assert len(receipts) == 7
        card, = [m for m in _history(client, url)['messages'] if m['role'] == 'task']
        assert card['task_id'] == task_id and card['payload']['result'] == RESULT
        assert len([e for e in _events(client, url) if e['type'] == 'tool.completed']) == 4
        with closing(sqlite3.connect(database)) as db:
            states = [json.loads(row[0])['_execution_progress'] for row in db.execute(
                "SELECT payload FROM experiment_messages WHERE session_id=? AND role='user' ORDER BY sequence",
                (session,))]
            assert [s['layers']['operation']['settled']['tools'] for s in states] == [1, 3]
            task_state, = db.execute('SELECT execution_progress FROM tasks').fetchall()
            assert json.loads(task_state[0])['layers']['operation']['settled']['requests'] == 1
        print(session, task_id, latest['status'], len(receipts))


def test_other_session_and_unrelated_file_cannot_read_receipt():
    ref = {'turn_id': '1', 'tool_call_id': 'submit'}
    cases = [(_submit(TEXT), 'tool_calls'), ('受理', 'stop'),
             (read('wrong-file', **ref, file_id='absent'), 'tool_calls'), ('没有结果', 'stop'),
             (read('other', **ref, view='current'), 'tool_calls'), ('没有结果', 'stop')]
    with workload(iter(cases), provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        _, url = _chat(client)
        ask(client, url, 1, '只提交后台精简。' + TEXT)
        task_id = _received(receipts)['task_id']
        ask(client, url, 2, '按另一个文件查')
        assert _received(receipts)['status'] == 'unavailable'
        _, other = _chat(client)
        ask(client, other, 2, '查另一会话的精简进度')
        assert _received(receipts)['status'] == 'unavailable'
        assert task_id not in str(receipts[-2:])
        assert len(receipts) == 6
