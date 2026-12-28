"""L-03 真实聊天界面停止回复后，独立任务仍可交付。"""
from contextlib import closing
import json
import sqlite3
import subprocess
from time import monotonic, sleep

from tests.simplification_baseline import BACKEND, RESULT, TEXT, workload
from .controlled import provider
from .lab_background import _submit
from .lab_compaction import profile


def run(outcome):
    inline = [{'id': 'inline', 'type': 'function', 'function': {
        'name': 'simplify_script', 'arguments': json.dumps({'script_text': TEXT}),
    }}]

    def after_receipt(request):
        receipt = json.loads(request['messages'][-1]['content'])
        assert receipt['status'] == 'queued' and not receipt['reused']
        marker.write_text(receipt['task_id'])
        deadline = monotonic() + 18
        while not stopped.exists() and monotonic() < deadline:
            sleep(.05)
        assert stopped.exists()
        launch()
        return [{**inline[0], 'id': 'late'}]

    delivery = (json.dumps(RESULT), 'stop') if outcome == 'succeeded' else ('', 400)
    cases = [(inline, 'tool_calls'), (json.dumps(RESULT), 'stop'), ('即时精简完成', 'stop'),
             (_submit(TEXT), 'tool_calls'), (after_receipt, 'tool_calls'), delivery]
    with workload(iter(cases), provider_handler=provider) as (client, database, calls, launch):
        profile(database)
        marker = database.parent / 'accepted'
        stopped = database.parent / 'stopped'
        subprocess.run(['node', 'tests/labHandoff.mjs', str(client.base_url).rstrip('/'),
                        str(database.parent), TEXT, outcome], cwd=BACKEND.parent / 'front', check=True)
        assert len(calls) == 6
        assert TEXT in str(calls[1]['request']['messages'])
        assert json.loads(calls[2]['request']['messages'][-1]['content']) == RESULT
        assert TEXT in str(calls[-1]['request']['messages'])
        with closing(sqlite3.connect(database)) as db:
            task, = db.execute('SELECT id, execution_progress FROM tasks').fetchall()
            assert task[0] == marker.read_text()
            turns = [json.loads(row[0]) for row in db.execute(
                "SELECT payload FROM experiment_messages WHERE role='user' ORDER BY rowid")]
        first, second = turns
        assert json.loads(second['_chat_tool_results']['submit']['content'])['task_id'] == task[0]
        states = [first['_execution_progress'], second['_execution_progress'], json.loads(task[1])]
        settled = [state['layers']['operation']['settled'] for state in states]
        print(outcome, task[0], settled)
        assert [s.get('tools', 0) for s in settled] == [1, 1, 0]
        assert [s.get('requests', 0) for s in settled] == [3, 2, 1]


if __name__ == '__main__':
    for status in ('succeeded', 'failed'):
        run(status)
