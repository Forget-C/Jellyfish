"""受控手动整理后重放撤销，保留后续人工决定。"""
import json
import os
from uuid import uuid4

from tests.isolated_mysql import TARGET_ENV

from .controlled import BACKEND, provider, wait_for, workload
from .test_shooting_batch import data, prepare


def test_manual_undo_replay():
    def organize(request):
        msg = next(msg for msg in request['messages'] if msg['role'] == 'user')
        items = {item['scene']: item for item in json.loads(msg['content'])['organization_members']}
        groups = []
        for a, b in ('ab', 'cd'):
            left, right = items[a], items[b]
            link = dict(left=left['id'], right=right['id'], basis='identity',
                        left_quote=left['excerpt'], right_quote=right['excerpt'])
            groups.append(dict(members=[left['id'], right['id']], evidence=left['excerpt'], links=[link]))
        return json.dumps(dict(groups=groups))

    assert not (BACKEND / '.env').exists()
    replies = iter([('{"clues":[]}', 'stop'), (organize, 'stop')])
    with workload(replies, provider_handler=provider, mysql=bool(os.getenv(TARGET_ENV))) as (client, _, receipts, launch):
        path, draft = prepare(client, '红伞落地。红伞举起。蓝帽落地。蓝帽飞走。')
        query = dict(project_id='project')
        objects = path + '/cross-scene-objects'

        def read():
            return data(client.get(objects, params=query))

        for scene, name in zip('abcd', ['红伞', '红伞', '蓝帽', '蓝帽'], strict=True):
            body = dict(revision=draft['revision'], scene_id=scene, scope='object', object_id='new',
                        choices={'new': None}, object_kind='prop', object_action='add', object_name=name,
                        object_span=dict(start=0, end=5))
            draft = data(client.put(path + '/context', params=query, json=body))
        before = read()
        members = {item['candidate']['id']: item['task_id'] for item in before['items']}
        run = dict(revision=before['revision'], request_id=str(uuid4()), members=members, visible=members, scope='all')
        task, = data(client.post(path + '/object-organization', params=query, json=run))['organization_tasks']
        url = '/api/v1/film/tasks/' + task
        worker = launch()
        wait_for(worker, lambda: data(client.get(url + '/status'))['status'] in ('failed', 'succeeded'))
        result = data(client.get(url + '/result'))
        assert result['status'] == 'succeeded', result
        report = read()['report']
        changes = {item['id']: dict(task_id=item['task'], story_id=item['target'], appearance_id=item['look'])
                   for item in report['entries'] if item['reason'] == 'suggestion'}
        assert len(changes) == 2, report
        apply = dict(revision=before['revision'], report_id=task, expected_impact={}, decisions={}, group_changes=changes)
        saved = data(client.post(objects, params=query, json=apply))
        assert data(client.post(objects, params=query, json=apply))['revision'] == saved['revision']
        initial = read()['undo']
        assert initial['count'] == 2 and not initial['skipped']
        assert len(receipts) == 2
        key = next(item['candidate']['id'] for item in before['items']
                   if item['scene_id'] in 'ab' and item['candidate']['id'] in changes)
        scene = next(item['scene_id'] for item in before['items'] if item['candidate']['id'] == key)
        edit = dict(revision=saved['revision'], scene_id=scene, scope='object', object_id=key,
                    choices={key: None}, object_action='refresh', object_description='人工保留')
        data(client.put(path + '/context', params=query, json=edit))
        current = read()
        plan = current['undo']
        assert (plan['count'], plan['skipped']) == (1, 1), plan
        body = dict(id=plan['id'], revision=current['revision'], expected_impact={})
        undo = path + '/undo-organization'
        assert client.post(undo, params=query, json=dict(body, id=initial['id'])).status_code == 409
        client.post(undo, params=query, json=body).raise_for_status()
        assert client.post(undo, params=query, json=body).status_code == 409
        opened = read()
        assert not opened['undo'] and opened['revision'] == current['revision'] + 1
        assert {item['candidate']['id'] for item in opened['items']} == set(members)
        print(task, before['revision'], saved['revision'], current['revision'], opened['revision'], plan['reasons'])
        for item in opened['items']:
            orig = next(old for old in before['items'] if old['scene_id'] == item['scene_id'])
            if item['candidate']['id'] == key:
                assert item['candidate']['description'] == '人工保留'
                assert item['story_id'] == changes[key]['story_id']
            else:
                assert item['story_id'] == orig['story_id']
        assert data(client.get(url + '/result')) == result
        assert len(receipts) == 2
