"""使用手工对象从公开接口进入全场及指定成员整理。"""
from hashlib import sha256
import json
from time import monotonic
from uuid import uuid4

import pytest

from .controlled import BACKEND, CHAPTER, provider, wait_for, workload
from .shooting_baseline import count_updates, rss, update_metrics


@pytest.mark.parametrize('scope', ['unknown', 'authorized', 'extend', 'backtrack', 'proof', 'partial', 'all', 'custom', 'replace', 'move', 'queries', 'limit', 'repeat', 'organization-read', 'followup', 'settled'])
def test_manual_organization(scope):
    assert not (BACKEND / '.env').exists()
    accepted_risk = scope == 'authorized'
    if accepted_risk:
        scope = 'unknown'
    with workload(answers(scope), provider_handler=provider) as (client, database, receipts, launch):
        if accepted_risk:
            client.patch('/api/v1/llm/models/model', json=dict(capability_profile=dict(max_output_tokens=4096))).raise_for_status()
        def data(response):
            assert response.is_success, response.text
            return response.json()['data']

        path = CHAPTER + '/storyboard-drafts/' + str(uuid4())
        query = dict(project_id='project')
        keys = {'proof': 'abc', 'backtrack': 'abc', 'queries': 'abc', 'limit': 'abcdefghijkl'}.get(scope, 'ab')
        raw = '红伞落地。蓝帽落地。' + '空场无人。' * (len(keys) - 2)
        if scope in ('proof', 'backtrack'):
            raw = '红伞落地。蓝帽落地。绿鞋落地。'
        data(client.patch(CHAPTER, json=dict(raw_text=raw,
                                            expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        scenes = [dict(id=key, title=key, span=dict(start=i * 5, end=i * 5 + 5)) for i, key in enumerate(keys)]
        draft = data(client.put(path, params=query, json=dict(revision=0, source_version=sha256(raw.encode()).hexdigest(),
                                                            stage='configure', scenes=scenes)))
        client.headers['X-Storyboard-Window'] = str(uuid4())
        data(client.post(path + '/editor', params=query, json=dict(action='open')))
        names = ['红伞', '蓝帽', '绿鞋'] if scope in ('proof', 'backtrack') else ['红伞', '蓝帽']
        for key, name in zip(keys[:len(names)], names, strict=True):
            body = dict(revision=draft['revision'], scene_id=key, scope='object', object_id='new',
                        choices={'new': None}, object_kind='prop', object_action='add', object_name=name,
                        object_span=dict(start=0, end=5))
            draft = data(client.put(path + '/context', params=query, json=body))

        def overview():
            return data(client.get(path + '/cross-scene-objects', params=query))

        before = overview()['items']
        visible = {row['candidate']['id']: row['task_id'] for row in before}
        members = visible if scope in ('all', 'partial', 'proof', 'backtrack') else {
            row['candidate']['id']: row['task_id'] for row in before if row['candidate']['name'] == '红伞'
        }
        body = dict(request_id=str(uuid4()), revision=draft['revision'],
                    scope='all' if scope in ('all', 'partial', 'proof', 'backtrack') else 'custom', members=members, visible=visible)
        if scope in ('extend', 'unknown', 'repeat'):
            body['request_limit'] = 2 if scope == 'extend' else 5
        if scope in ('replace', 'move'):
            mismatch = dict(body, request_id=str(uuid4()), members=dict.fromkeys(members, 'other-task'))
            assert client.post(path + '/object-organization', params=query, json=mismatch).status_code == 409
        with count_updates(database) as db:
            start = monotonic()
            accepted = data(client.post(path + '/object-organization', params=query, json=body))
            task, = accepted['organization_tasks']
            if scope == 'replace':
                old, = members
                remove = dict(scope='remove_object', scene_id='a', revision=draft['revision'], object_id=old)
                changed = data(client.put(path + '/context', params=query, json=remove))
                add = dict(revision=changed['revision'], scene_id='a', scope='object', object_id='new',
                           choices={'new': None}, object_kind='prop', object_action='add', object_name='红伞',
                           object_span=dict(start=0, end=5))
                data(client.put(path + '/context', params=query, json=add))
                before = overview()['items']
                assert all(row['candidate']['id'] != old for row in before)
            elif scope == 'move':
                old, = members
                target, = visible.keys() - members.keys()
                change = dict(revision=draft['revision'], decisions={}, expected_impact={},
                              group_changes={old: dict(task_id=None, story_id=target)})
                data(client.post(path + '/cross-scene-objects', params=query, json=change))
                before = overview()['items']
                assert all((row['story_id'] or row['candidate']['id']) == target for row in before)
            if scope in ('organization-read', 'followup', 'settled'):
                interrupted = launch(interrupt=scope)
                assert interrupted.wait(timeout=45) == 81
                assert len(receipts) == (4 if scope == 'settled' else 3)
            worker = launch()
            result = '/api/v1/film/tasks/' + task
            wait_for(worker, lambda: data(client.get(result + '/status'))['status'] in ('failed', 'succeeded'))
            opened = overview()
            elapsed = monotonic() - start
            outcome = data(client.get(result + '/result'))
            print('organization', task, elapsed, update_metrics(db, task), rss(worker.pid), rss(launch.api_pid),
                  [len(json.dumps(row['request'], ensure_ascii=False).encode()) for row in receipts], outcome['usage'])
            print('report', opened['report'], outcome['error'])
            print('scene repeats', [sum((msg.get('content') or '').count('蓝帽落地。')
                                        for msg in row['request']['messages']) for row in receipts])
            assert outcome['status'] == 'succeeded', outcome
            assert opened['items'] == before
            assert {row['id'] for row in opened['report']['entries']} == set(members)
            if scope in ('replace', 'move'):
                entry, = opened['report']['entries']
                assert entry['stale'] and entry['reason'] == 'expired'
                assert len(receipts) == 1
                return
            if scope in ('proof', 'backtrack'):
                assert outcome['usage']['plan']['requests'] == len(receipts) == 5
                assert outcome['usage']['plan']['corrections'] == 2
                assert outcome['usage']['plan']['tools'] == 1
                report = opened['report']
                first, second = report['corrections']
                if scope == 'backtrack':
                    assert outcome['result']['repair_stop'] == 'correction_limit'
                    assert first['accepted'] and not second['accepted']
                    assert report['links'][1]['left_quote'] == '蓝帽落地。'
                    assert len(report['links'][1]['missing']) == 1
                    return
                assert first['accepted'] and second['accepted']
                assert len(first['rejected'][0]['missing']) == 2
                assert len(second['rejected'][0]['missing']) == 1
                assert len(report['links']) == 2
                assert all(link['reason'] == 'suggestion' for link in report['links'])
                assert any(msg['role'] == 'tool' and '蓝帽落地。' in msg['content']
                           for msg in receipts[3]['request']['messages'])
                return
            if scope == 'partial':
                assert len(receipts) == 3
                assert outcome['usage']['plan']['corrections'] == 1
                assert sorted(item['reason'] for item in opened['report']['preview']) == ['independent', 'unfinished']
                assert outcome['result']['repair_stop'] == 'no_progress'
                return
            if scope == 'unknown':
                assert outcome['result']['pending_request']
                retry_path = path + '/object-organization/' + task + '/retry'
                assert client.post(retry_path, params=query).status_code == 409
                assert client.post(retry_path, params=dict(query, additional_requests=1)).status_code == 409
                replay = dict(body, request_id=str(uuid4()))
                assert client.post(path + '/object-organization', params=query, json=replay).status_code == 409
                assert len(receipts) == 3
                if not accepted_risk:
                    return
                approval = dict(query, accept_duplicate_for_task_id=task)
                assert client.post(retry_path, params=dict(approval, additional_requests=1)).status_code == 409
                assert client.post(retry_path, params=dict(query, accept_duplicate_for_task_id='other')).status_code == 409
                child, = data(client.post(retry_path, params=approval))['organization_tasks']
                assert child != task
                assert child in data(client.post(retry_path, params=approval))['organization_tasks']
                assert client.post(retry_path, params=query).status_code == 409
                child_path = '/api/v1/film/tasks/' + child
                wait_for(worker, lambda: data(client.get(child_path + '/status'))['status'] in ('succeeded', 'failed'))
                assert len(receipts) == 4, data(client.get(child_path + '/result'))
                assert data(client.get(child_path + '/result'))['usage']['plan']['requests'] == 4
                again = path + '/object-organization/' + child + '/retry'
                assert client.post(again, params=query).status_code == 409
                assert data(client.get(result + '/result'))['result'] == outcome['result']
                return
            if scope == 'extend':
                assert len(receipts) == 3
                retry_path = path + '/object-organization/' + task + '/retry'
                def retry(amount):
                    return client.post(retry_path, params=dict(query, additional_requests=amount))

                assert retry(-1).status_code == 422
                assert retry(11).status_code == 409
                assert client.post(retry_path, params=query).status_code == 409
                child, = data(retry(1))['organization_tasks']
                wait_for(worker, lambda: overview()['report']['id'] == child)
                data(retry(1))
                assert retry(2).status_code == 409
                receipt = data(client.get('/api/v1/film/tasks/' + child + '/result'))
                assert receipt['result']['organization_budget'] == dict(
                    original=2, added=1, limit=3, used=3, remaining=0, approved_by_task=task)
                assert receipt['usage']['plan']['corrections'] == 1
                assert len(receipts) == receipt['usage']['plan']['requests'] == 4
                assert '模型请求 2/3' in receipts[-1]['request']['messages'][0]['content']
                assert data(client.get(result + '/result'))['result'] == outcome['result']
                fresh = dict(body, request_id=str(uuid4()))
                redo, = data(client.post(path + '/object-organization', params=query, json=fresh))['organization_tasks']
                wait_for(worker, lambda: overview()['report']['id'] == redo)
                redo_result = data(client.get('/api/v1/film/tasks/' + redo + '/result'))
                assert redo_result['result']['organization_budget'] == dict(
                    original=2, added=0, limit=2, used=1, remaining=1, approved_by_task=None)
                assert len(receipts) == 5
                assert data(client.get('/api/v1/film/tasks/' + child + '/result'))['result'] == receipt['result']
                return
            if scope in ('limit', 'repeat'):
                assert outcome['usage']['plan']['tools'] == (10 if scope == 'limit' else 1)
                assert len(receipts) == (13 if scope == 'limit' else 4)
                assert opened['report']['entries'][0]['reason'] == 'failed'
                if scope == 'repeat':
                    retry_path = path + '/object-organization/' + task + '/retry'
                    assert client.post(retry_path, params=query).status_code == 409
                if scope == 'limit':
                    for _ in range(2):
                        retry_path = path + '/object-organization/' + task + '/retry'
                        assert client.post(retry_path, params=query).status_code == 409
                        assert len(receipts) == 13
                        assert data(client.get(result + '/result'))['usage']['plan']['corrections'] == 1
                return
            assert all(row['reason'] == 'independent' for row in opened['report']['entries'])
            assert outcome['usage']['plan']['requests'] == len(receipts) == 4
            for count, receipt in enumerate(receipts[1:]):
                system = receipt['request']['messages'][0]['content']
                assert f'模型请求 {count}/12' in system and '/300 秒' in system, system[-500:]
            # 存储补证只区分执行断点与交互事实，业务结果以上方重读为准。
            progress, interaction = db.execute(
                'SELECT execution_progress, storyboard_interaction FROM tasks WHERE id=?', (task,)).fetchone()
            assert interaction is None and update_metrics(db, task)[2] is None
            assert 'organization' not in json.loads(progress)['objects']
            if scope == 'queries':
                assert outcome['usage']['plan']['tools'] == 2
                tools = {msg['tool_call_id']: json.loads(msg['content']) for msg in receipts[-1]['request']['messages']
                         if msg['role'] == 'tool'}
                assert tools['query-0']['context']['text'] == '蓝帽落地。'
                assert tools['query-1'] == tools['query-0']
                assert tools['query-2']['members'] == [] and tools['query-2']['context']['text'] == '空场无人。'
                for index in range(3, 6):
                    assert set(tools[f'query-{index}']) == {'error'}
            else:
                assert outcome['usage']['plan']['tools'] == 1
            sent = {msg['tool_call_id']: msg['content'] for msg in receipts[-1]['request']['messages']
                    if msg['role'] == 'tool'}
            expected = [('b', 'query-0', 1), ('c', 'query-2', 0)] if scope == 'queries' else [('b', 'look', 1)]
            assert outcome['result']['scene_reads'] == [
                dict(scene=scene, members=n, sha256=sha256(sent[call].encode()).hexdigest()) for scene, call, n in expected
            ]
            assert opened['report']['entries'][0]['evidence'] in {'红伞落地。', '蓝帽落地。'}
            assert outcome['usage']['plan']['corrections'] == 1
            assert any(message['role'] == 'tool' and '蓝帽落地。' in message['content']
                       for row in receipts for message in row['request']['messages'])
            count = len(receipts)
            replay = data(client.post(path + '/object-organization', params=query, json=body))
            assert not replay['organization_tasks']
            assert opened['report']['id'] == task
            assert overview()['report'] == opened['report']
            assert len(receipts) == count


def answers(scope):
    """首次故意漏交，补读第二场后只对已送达的缺项作出判断。"""
    yield '{"clues":[]}', 'stop'
    if scope in ('proof', 'backtrack'):
        yield from proof_replies(scope)
        return
    yield '{"groups":[]}', 'stop'
    if scope == 'unknown':
        yield '', 'unknown'
        yield '', 400
        return
    if scope == 'partial':
        def partial(request):
            message = next(row for row in request['messages'] if row['role'] == 'user')
            item = json.loads(message['content'])['organization_repair']['members'][0]
            return json.dumps(dict(groups=[], decisions=[dict(member=item['id'], outcome='independent', evidence=item['excerpt'])]))

        yield partial, 'stop'
        yield '{"groups":[]}', 'stop'
        return
    call = dict(index=0, id='look', type='function',
                function=dict(name='read_organization_scene', arguments='{"scene":"b"}'))
    if scope in ('limit', 'repeat'):
        for i, key in enumerate('bcdefghijkl' if scope == 'limit' else 'bb'):
            yield [dict(call, id=f'read-{i}', function=dict(call['function'], arguments=json.dumps(dict(scene=key))))], 'tool_calls'
        yield '', 400
        return
    if scope == 'queries':
        queries = [dict(scene='b'), dict(scene='b'), dict(scene='c'), dict(scene='outside'),
                   dict(scene='a', extra=True), dict(scene=1)]
        yield [dict(call, index=i, id=f'query-{i}', function=dict(call['function'], arguments=json.dumps(args)))
               for i, args in enumerate(queries)], 'tool_calls'
    else:
        yield [call], 'tool_calls'

    if scope == 'extend':
        from .test_organization_capacity import independent
        yield independent, 'stop'
        yield independent, 'stop'
        return

    def respond(request):
        message = next(row for row in request['messages'] if row['role'] == 'user')
        repair = json.loads(message['content'])['organization_repair']
        decisions = [dict(member=item['id'], outcome='independent', evidence=item['excerpt'])
                     for item in repair['members']]
        return json.dumps(dict(groups=[], decisions=decisions))

    yield respond, 'stop'


def test_organization_reclaim_obeys_accepted_and_runtime_limits():
    from app.models.task import Task
    from app.services.directing.task_budget import BudgetExceeded, ChapterBudget

    task = Task(id='organize', kind='directing_object_organize', target_type='storyboard_organization',
                target_id='draft', input_snapshot={'organization_limits': dict(requests=16, seconds=600)},
                execution_progress={'objects_basis': 'accepted', 'objects': {'budget_usage': {'requests': 11}}})
    budget = ChapterBudget.for_task(task, 600)
    assert (budget.requests, budget.limit_seconds) == (12, 300)
    budget.start_request(['末批'])
    with pytest.raises(BudgetExceeded, match='请求次数已达上限'):
        budget.start_request(['查证后再次推理'])
    task.execution_state = {'used_seconds': 300}
    with pytest.raises(TimeoutError):
        ChapterBudget.for_task(task, 600).start_request(['超时'])
    task.input_snapshot['organization_limits'] = dict(requests=2, seconds=60)
    budget = ChapterBudget.for_task(task, 45)
    assert (budget.requests, budget.limit_seconds) == (2, 45)


def test_reextract_same_member_invalidates_original_organization_scope():
    from .test_shooting_batch import data, prepare

    assert not (BACKEND / '.env').exists()
    prop = dict(kind='prop', name='红伞', excerpt='红伞', description='旧物')
    reply = [({'content': json.dumps(dict(objects=[prop]))}, 'stop')], 'chunks'
    with workload(iter([('{"clues":[]}', 'stop'), reply, reply]), provider_handler=provider) as (client, _, receipts, launch):
        path, body = prepare(client)
        query = dict(project_id='project')

        def overview():
            return data(client.get(path + '/cross-scene-objects', params=query))

        def extract(previous):
            payload = dict(body, request_id=str(uuid4()), targets={'a': previous})
            task = data(client.post(path + '/object-batch', params=query, json=payload))['object_task_ids']['a']
            wait_for(worker, lambda: data(client.get('/api/v1/film/tasks/' + task + '/status'))['status'] == 'succeeded')
            item, = overview()['items']
            assert item['candidate']['name'] == '红伞' and item['task_id'] == task
            return task, item['candidate']['id']

        worker = launch()
        first, original = extract(None)
        second, current = extract(first)
        assert first != second and original == current
        before = overview()['items']
        visible = {current: second}

        def submit(members):
            payload = dict(request_id=str(uuid4()), revision=body['revision'], scope='custom', members=members, visible=visible)
            return client.post(path + '/object-organization', params=query, json=payload)

        assert submit({original: first}).status_code == 409
        task, = data(submit(visible))['organization_tasks']
        wait_for(worker, lambda: overview().get('report'))
        opened = overview()
        assert opened['items'] == before and opened['report']['id'] == task
        entry, = opened['report']['entries']
        assert (entry['id'], entry['task'], entry['stale']) == (current, second, False)
        assert len(receipts) == 3
        print('replacement', first, original, second, current, task, entry['reason'])


def proof_replies(scope):
    def initial(request):
        message = next(row for row in request['messages'] if row['role'] == 'user')
        items = json.loads(message['content'])['organization_members']
        a, b, c = sorted(items, key=lambda item: item['scene'])
        links = [dict(left=a['id'], right=b['id'], basis='identity', left_quote=a['excerpt'], right_quote=b['excerpt']),
                 dict(left=b['id'], right=c['id'], basis='identity', left_quote='蓝帽', right_quote='绿鞋')]
        return json.dumps(dict(groups=[dict(members=[a['id'], b['id'], c['id']], evidence='落地', links=links)]))

    def amend(request):
        message = next(row for row in request['messages'] if row['role'] == 'user')
        data = json.loads(message['content'])['organization_repair']
        link, = data['rejected_links']
        quote = '绿鞋' if len(link['missing']) == 2 else '绿鞋落地。'
        patch = dict(left=link['left'], right=link['right'], basis='identity', left_quote='蓝帽落地。', right_quote=quote)
        if scope == 'backtrack' and len(link['missing']) == 1:
            patch.update(left_quote='蓝帽', right_quote='绿鞋')
        return json.dumps(dict(groups=[dict(members=[link['left'], link['right']], evidence='落地', links=[patch])]))

    yield initial, 'stop'
    yield [dict(index=0, id='read-b', type='function',
                function=dict(name='read_organization_scene', arguments='{"scene":"b"}'))], 'tool_calls'
    yield amend, 'stop'
    yield amend, 'stop'
