"""使用手工对象从公开接口进入全场及指定成员整理。"""
from hashlib import sha256
import json
from time import monotonic
from uuid import uuid4

import pytest

from .controlled import BACKEND, CHAPTER, provider, wait_for, workload
from .shooting_baseline import count_updates, rss, update_metrics


@pytest.mark.parametrize('scope', ['all', 'custom'])
def test_manual_organization(scope):
    assert not (BACKEND / '.env').exists()
    with workload(answers(), provider_handler=provider) as (client, database, receipts, launch):
        def data(response):
            assert response.is_success, response.text
            return response.json()['data']

        path = CHAPTER + '/storyboard-drafts/' + str(uuid4())
        query = dict(project_id='project')
        raw = '红伞落地。蓝帽落地。'
        data(client.patch(CHAPTER, json=dict(raw_text=raw,
                                            expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        scenes = [dict(id=key, title=key, span=dict(start=i * 5, end=i * 5 + 5)) for i, key in enumerate('ab')]
        draft = data(client.put(path, params=query, json=dict(revision=0, source_version=sha256(raw.encode()).hexdigest(),
                                                            stage='configure', scenes=scenes)))
        client.headers['X-Storyboard-Window'] = str(uuid4())
        data(client.post(path + '/editor', params=query, json=dict(action='open')))
        for key, name in zip('ab', ['红伞', '蓝帽'], strict=True):
            body = dict(revision=draft['revision'], scene_id=key, scope='object', object_id='new',
                        choices={'new': None}, object_kind='prop', object_action='add', object_name=name,
                        object_span=dict(start=0, end=5))
            draft = data(client.put(path + '/context', params=query, json=body))

        def overview():
            return data(client.get(path + '/cross-scene-objects', params=query))

        before = overview()['items']
        visible = {row['candidate']['id']: row['task_id'] for row in before}
        members = visible if scope == 'all' else {
            row['candidate']['id']: row['task_id'] for row in before if row['candidate']['name'] == '红伞'
        }
        body = dict(request_id=str(uuid4()), revision=draft['revision'], scope=scope, members=members, visible=visible)
        with count_updates(database) as db:
            start = monotonic()
            accepted = data(client.post(path + '/object-organization', params=query, json=body))
            task, = accepted['organization_tasks']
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
            assert all(row['reason'] == 'independent' for row in opened['report']['entries'])
            assert outcome['usage']['plan']['tools'] == 1
            assert outcome['usage']['plan']['corrections'] == 1
            assert any(message['role'] == 'tool' and '蓝帽落地。' in message['content']
                       for row in receipts for message in row['request']['messages'])
            count = len(receipts)
            replay = data(client.post(path + '/object-organization', params=query, json=body))
            assert not replay['organization_tasks']
            assert opened['report']['id'] == task
            assert overview()['report'] == opened['report']
            assert len(receipts) == count


def answers():
    """首次故意漏交，补读第二场后只对已送达的缺项作出判断。"""
    yield '{"clues":[]}', 'stop'
    yield '{"groups":[]}', 'stop'
    call = dict(index=0, id='look', type='function',
                function=dict(name='read_organization_scene', arguments='{"scene":"b"}'))
    yield [call], 'tool_calls'

    def respond(request):
        message = next(row for row in request['messages'] if row['role'] == 'user')
        repair = json.loads(message['content'])['organization_repair']
        decisions = [dict(member=item['id'], outcome='independent', evidence=item['excerpt'])
                     for item in repair['members']]
        return json.dumps(dict(groups=[], decisions=decisions))

    yield respond, 'stop'
