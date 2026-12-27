"""L-05 同一实验室会话里压缩与任务完成、消息及重置交错。"""
from contextlib import closing
import json
import sqlite3
import subprocess
from time import monotonic, sleep

from tests.simplification_baseline import BACKEND, RESULT, TEXT, workload
from .controlled import provider
from .lab_background import _submit
from .lab_compaction import profile


def run():
    def hold(label, reply):
        def respond(_request):
            (root / label).touch()
            if label == 'worker':
                launch()
            deadline = monotonic() + 25
            while not (root / (label + '-done')).exists() and monotonic() < deadline:
                sleep(.05)
            return reply
        return respond

    cases = [
        (_submit(TEXT), 'tool_calls'), ('已受理精简', 'stop'),
        *[(f'答复{i}', 'stop') for i in range(3)],
        (hold('worker', '决定保留海岸'), 'stop'), (json.dumps(RESULT), 'stop'),
        ('等待选择', 'stop'), (hold('new', '过期草稿'), 'stop'), ('选定绿色', 'stop'),
        ('收到绿色', 'stop'), (hold('reset', '迟到草稿'), 'stop'), ('新的回答', 'stop'),
    ]
    with workload(iter(cases), provider_handler=provider) as (client, database, calls, launch):
        root = database.parent
        profile(database)
        subprocess.run(['node', 'tests/labCompaction.mjs', str(client.base_url).rstrip('/'),
                        str(root), TEXT], cwd=BACKEND.parent / 'front', check=True)
        assert len(calls) == len(cases)
        requests = [call['request'] for call in calls]
        task = json.loads(requests[1]['messages'][-1]['content'])['task_id']
        assert TEXT in str(requests[6]['messages'])
        for index in (5, 8, 11):
            assert not requests[index].get('tools')
            material = json.loads(requests[index]['messages'][-1]['content'])
            if index == 5:
                assert material['turns'][0]['tool_results'][0]['task_id'] == task
            else:
                assert material['previous_summary'] == '决定保留海岸'
        history = str(requests[7]['messages'])
        assert all(item in history for item in ['决定保留海岸', '海景0', '海景1', '海景2', '答复0', '答复1', '答复2'])
        latest = str(requests[10]['messages'])
        assert all(item in latest for item in ['决定保留海岸', '改用绿色', '选定绿色'])
        assert '过期草稿' not in latest
        fresh = str(requests[-1]['messages'])
        assert '全新提问' in fresh
        assert not any(item in fresh for item in [task, TEXT, '海景', '绿色', '草稿', '决定保留海岸', '已受理精简'])
        with closing(sqlite3.connect(database)) as db:
            assert db.execute('SELECT id FROM tasks').fetchall() == [(task,)]
            raw, = db.execute('SELECT compaction FROM experiment_sessions').fetchone()
            state, = json.loads(raw)['retired'].values()
            statuses = [call['status'] for call in state['calls'].values()]
            print(task, len(calls), state['scope'], statuses, state['layers']['operation'])
            assert statuses[-1] == 'late'
            assert state['layers']['operation']['settled']['requests'] == len(statuses)


if __name__ == '__main__':
    run()
