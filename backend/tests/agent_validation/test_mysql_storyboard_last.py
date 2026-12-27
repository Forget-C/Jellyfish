"""真实双场分镜在同一画布争用最后一轮局部修正。"""
from functools import partial
from hashlib import sha256
import json
import os
from threading import Event
from uuid import uuid4

import pymysql
import pytest

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from .controlled import CHAPTER, wait_for, workload
from .shooting_baseline import stream_provider
from .test_shooting_batch import data


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')
@pytest.mark.parametrize('resource', ['requests', 'tools', 'corrections', 'review', 'input', 'output'])
@pytest.mark.parametrize('winner', ['a', 'b'])
def test_last_repair(resource, winner):
    lines = {k: (f'镜1：右手举{v}伞。', '镜2：特写伞柄。') for k, v in zip('ab', '红蓝')}
    raw = ''.join(''.join(pair) for pair in lines.values())
    half = len(raw) // 2
    decisions = {key: Event() for key in lines}
    editing = Event()
    release = Event()
    target = dict(shot_id='close', field_id='beat')
    repairs = []
    rechecks = []
    tokens = resource in ('input', 'output')
    direct = resource in ('requests', 'input', 'output')

    def reply(request):
        inputs = json.loads(next(m['content'] for m in reversed(request['messages']) if m['role'] == 'user'))
        key = 'a' if '红伞' in json.dumps(inputs, ensure_ascii=False) else 'b'
        if request.get('tools'):
            if request['messages'][-1]['role'] == 'tool':
                return '保留原稿'
            decisions[key].set()
            assert decisions['a'].wait(25) and decisions['b'].wait(25)
            if key != winner:
                assert editing.wait(25)
                if resource == 'review':
                    return [dict(id='read', type='function', function=dict(name='read_storyboard_issue',
                                 arguments=json.dumps(dict(issue=0))))]
            return [dict(id='hand', type='function', function=dict(name='repair_storyboard_issue',
                         arguments=json.dumps(dict(issue=0, approach='保持右手握伞'))))]
        if 'repair_targets' in inputs:
            repairs.append(key)
            editing.set()
            assert release.wait(30)
            return json.dumps(dict(edits=[dict(**target, text='右手握伞')]))
        if 'recheck_shot_ids' in inputs:
            rechecks.append(key)
            converted, remaining = locked_usage()
            assert not remaining and converted['requests'] == 8 and converted['pending_requests'] == 1
            return json.dumps(dict(issues=[]))
        if direct and 'storyboard_draft' in inputs:
            if tokens:
                (launch.root / 'received').touch()
            repairs.append(key)
            editing.set()
            assert release.wait(30)
            return json.dumps(dict(issues=[]))
        if 'storyboard_draft' in inputs:
            return json.dumps(dict(issues=[dict(kind='conflict', shot_ids=['hold', 'close'],
                requirements='右手举伞与左手握伞间没有换手动作', suggestion='保持右手握伞', repair_targets=[target])]))
        if direct and not tokens:
            decisions[key].set()
            assert all(event.wait(25) for event in decisions.values())
            if key != winner:
                assert editing.wait(25)
        first, second = lines[key]
        return json.dumps(dict(shots=[
            dict(id='hold', excerpt=first, object_ids=[], beat=dict(state='proposal', text='右手举伞')),
            dict(id='close', excerpt=second, object_ids=[], beat=dict(state='proposal', text='左手握伞'))]))

    measured = dict(prompt_tokens=200, completion_tokens=100, total_tokens=300)
    draft_usage = dict(prompt_tokens=17000, completion_tokens=100, total_tokens=17100)
    handler = partial(stream_provider, usage=[draft_usage] * 2 + [measured] * 2) if tokens else stream_provider
    with workload(reply, provider_handler=handler, mysql=True) as (client, _, receipts, launch):
        data(client.patch(CHAPTER, json=dict(raw_text=raw,
            expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        path = CHAPTER + '/storyboard-drafts/' + str(uuid4())
        query = dict(project_id='project')
        scenes = [dict(id=k, title=k, selected=True, span=dict(start=i * half, end=(i + 1) * half),
                       shooting_strategy='original') for i, k in enumerate(lines)]
        draft = data(client.put(path, params=query, json=dict(revision=0, source_version=sha256(raw.encode()).hexdigest(),
                                                             stage='configure', scenes=scenes)))
        client.headers['X-Storyboard-Window'] = str(uuid4())
        data(client.post(path + '/editor', params=query, json=dict(action='open')))
        data(client.post(path + '/generate', params=query, json=dict(revision=draft['revision'], request_id=str(uuid4()))))

        def runs():
            return {r['scene_id']: r for r in data(client.get(path, params=query))['runs']}

        def locked_usage():
            url = isolated_mysql_url(os.environ[TARGET_ENV])
            ids = tuple(row['task_id'] for row in runs().values())
            with pymysql.connect(**url.translate_connect_args(username='user')) as db, db.cursor() as cursor:
                cursor.execute('SELECT execution_progress FROM tasks WHERE id IN %s FOR UPDATE NOWAIT', (ids,))
                states = [json.loads(row[0]) for row in cursor.fetchall()]
            root, = [state for state in states if 'operation_usage' in state['storyboard']]
            return root['storyboard']['operation_usage'], root.get('reviews', {})

        loser = 'b' if winner == 'a' else 'a'
        order = runs()[loser]['task_id'] + '-' if tokens else ''
        worker = launch(interrupt='storyboard-last-' + order + resource)
        try:
            wait_for(worker, lambda: editing.is_set() or any(r['status'] == 'failed' for r in runs().values()))
            wait_for(worker, lambda: len(repairs) > 1 or runs()[loser]['status'] in ('failed', 'succeeded'))
            # 赢家仍在等待外部答复，失败方已终结，双方行锁都应可用。
            pending, protected = locked_usage()
            print('pending', pending, runs()[loser]['error'], flush=True)
            if tokens:
                assert pending['input'] - pending['pending_input'] == 34000
            assert pending['pending_requests'] == 1
            assert pending['requests'] == (3 if direct else 7)
            assert set(protected) == (set() if direct else {runs()[winner]['task_id']})
        finally:
            release.set()
        wait_for(worker, lambda: all(r['status'] in ('failed', 'succeeded') for r in runs().values()))
        rows = runs()
        results = {k: data(client.get('/api/v1/film/tasks/' + r['task_id'] + '/result')) for k, r in rows.items()}
        expected = 3 if direct else 8
        print(resource, winner, repairs, len(receipts), rows[loser]['error'],
              {k: (r['task_id'], results[k]['usage']['plan']) for k, r in rows.items()})
        assert repairs == [winner]
        assert rechecks == ([] if direct else [winner])
        assert rows[winner]['review_status'] == 'passed'
        assert rows[loser]['status'] == 'failed' and not rows[loser]['candidate_revision']
        reason = dict(input='在途', output='在途', requests='模型请求', review='预留必要复核', tools='工具', corrections='修正')
        assert reason[resource] in rows[loser]['error']
        if not direct:
            draft = results[loser]['result']['review_draft']
            assert [shot['beat']['text'] for shot in draft['shots']] == ['右手举伞', '左手握伞']
            assert rows[winner]['shot_supplements'] == [['右手举伞'], ['右手握伞']]
        settled, protected = locked_usage()
        assert not protected and not settled['pending_requests']
        assert settled['requests'] == expected
        assert not settled['pending_input'] and not settled['pending_output']
        if tokens:
            assert (settled['input'], settled['output']) == (34200, 300)
            for side, used in [('input', 200), ('output', 100)]:
                assert settled['released_' + side] - pending['released_' + side] == pending['pending_' + side] - used
        assert settled['tools'] == settled['corrections'] == int(not direct)
        for key, result in results.items():
            usage = result['usage']
            plan = usage['plan']
            assert plan['requests'] == len(receipts) == expected
            assert plan['corrections'] == plan['tools'] == int(not direct)
            assert not plan['unavailable']
            if tokens:
                assert (plan['input_tokens'], plan['output_tokens']) == (34200, 300)
            else:
                assert plan['estimated_input'] == settled['input']
            count = (2 if direct else 5) if key == winner else (1 if direct else 3)
            assert sum(stage['requests'] for stage in usage['stages'].values()) == count
