"""在实际整理请求发出后提交人工决定，核对交付时的依赖范围。"""
import json
import os
from threading import Event

import pytest

from tests.isolated_mysql import TARGET_ENV

from .controlled import BACKEND, provider, wait_for, workload
from .test_shooting_batch import data, prepare


@pytest.mark.parametrize('cancel', [False, True])
def test_adoption_during_organization(cancel):
    run_organization(cancel=cancel)


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='需要独立 MySQL')
def test_split_images():
    run_organization(cancel=False, split=True)


def run_organization(*, cancel, split=False, timing=None, edit=True, endpoint=None):
    entered, release = Event(), Event()

    def extract(request):
        line = json.loads(request['messages'][-1]['content'])['script_text']
        prop = dict(kind='prop', name=line[:2], excerpt=line, description='旧物')
        return [(dict(content=json.dumps(dict(objects=[prop]))), 'stop')]

    def organize(request):
        msg = next(msg for msg in request['messages'] if msg['role'] == 'user')
        items = {item['scene']: item for item in json.loads(msg['content'])['organization_members']}
        groups = []
        for scenes in ['abc', 'de']:
            members = [items[s]['id'] for s in scenes]
            links = [dict(left=items[a]['id'], right=items[b]['id'], basis='identity',
                          left_quote=items[a]['excerpt'], right_quote=items[b]['excerpt'])
                     for a, b in zip(scenes, scenes[1:])]
            groups.append(dict(members=members, evidence=items[scenes[0]]['excerpt'], links=links))
        entered.set()
        assert release.wait(30)
        return json.dumps(dict(groups=groups))

    assert not (BACKEND / '.env').exists()
    replies = iter([('{"clues":[]}', 'stop')] + [(extract, 'chunks')] * 5 + [(organize, 'stop')])
    with workload(replies, endpoint, endpoint, provider_handler=provider, isolated_images=split, mysql=bool(os.getenv(TARGET_ENV))) as (client, _, receipts, launch):
        path, body = prepare(client, '红伞落地。红伞举起。红伞收起。蓝帽落地。蓝帽飞走。')
        body['targets'] = dict.fromkeys('abcde')
        query = dict(project_id='project')
        accepted = data(client.post(path + '/object-batch', params=query, json=body))
        objects = path + '/cross-scene-objects'

        def read():
            return data(client.get(objects, params=query))

        if split:
            from io import BytesIO
            from PIL import Image
            images = {}
            for color in ('red', 'blue'):
                image = BytesIO()
                Image.new('RGB', (2, 2), color).save(image, format='PNG')
                file_id = data(client.post('/api/v1/studio/files/upload', data=query,
                                           files={'file': (color + '.png', image.getvalue(), 'image/png')}))['id']
                props = '/api/v1/studio/entities/prop'
                data(client.post(props, json=dict(id=color, name=color, **query)))
                data(client.post(props + '/' + color + '/images', json=dict(
                    file_id=file_id, view_angle='FRONT', is_primary=True)))
                images[color] = file_id

        worker = launch(interrupt='formal-organization-' + timing if timing else None)
        try:
            wait_for(worker, entered.is_set)
            task, = data(client.get(path, params=query))["organization_tasks"]
            url = "/api/v1/film/tasks/" + task
            before = read()
            c = next(item for item in before['items'] if item['scene_id'] == 'c')
            key = c['candidate']['id']
            if split:
                def move(target, color):
                    movement = dict(task_id=c['task_id'], story_id=target, reference_changed=True,
                                    asset_id=color, image_file_id=images[color])
                    return dict(revision=read()['revision'], decisions={}, expected_impact={},
                                group_changes={key: movement},
                                group_names={target: '备用伞'} if target.startswith('new:') else {})

                a = next(item for item in before['items'] if item['scene_id'] == 'a')
                original = move(a['candidate']['id'], 'red')
                data(client.post(objects, params=query, json=original))
                joined = next(item for item in read()['items'] if item['scene_id'] == 'c')
                assert joined['image_file_id'] == images['red']
                data(client.post(objects, params=query, json=move('new:solo', 'blue')))
                assert client.post(objects, params=query, json=original).status_code == 409
            elif edit:
                choice = dict(task_id=c['task_id'], story_id=key)
                change = dict(revision=before['revision'], decisions={key: choice}, expected_impact={})
                data(client.post(objects, params=query, json=change))
            saved = read()
            if cancel:
                client.post(url + '/cancel', json={}).raise_for_status()
        finally:
            release.set()
        if timing:
            assert worker.wait(timeout=40) == (81 if timing == 'before' else 82)
            committed = read()
            assert len(receipts) == 7
            if timing == 'before':
                assert committed['items'] == saved['items']
                assert data(client.get(url + '/status'))['status'] != 'succeeded'
            replay = client.post(path + '/object-batch', params=query, json=body)
            if edit or timing == "after":
                assert replay.status_code == 409 and '划分已变化' in replay.text
            else:
                assert data(replay)['object_task_ids'] == accepted['object_task_ids']
            assert data(client.get(path, params=query))['object_task_ids'] == accepted['object_task_ids']
            worker = launch()
        wait_for(worker, lambda: data(client.get(url + '/status'))['status'] in ('failed', 'succeeded', 'cancelled'))
        outcome = data(client.get(url + '/result'))
        print(task, outcome['status'], outcome['error'], len(receipts))
        if timing == 'before' and edit:
            assert outcome['status'] == 'failed' and '整理依据已变化' in outcome['error']
            assert read()['items'] == saved['items'] and len(receipts) == 7
            return
        assert outcome['status'] == ('cancelled' if cancel else 'succeeded')
        opened = read()
        if timing == 'after':
            assert opened == committed
        rows = {item['scene_id']: item for item in opened['items']}
        assert set(rows) == set('abcde')
        if not edit:
            assert rows['a']['story_id'] and rows['a']['story_id'] == rows['b']['story_id'] == rows['c']['story_id']
            assert rows['d']['story_id'] and rows['d']['story_id'] == rows['e']['story_id']
            assert len(receipts) == 7
            return
        if split:
            chosen = next(item for item in saved['items'] if item['scene_id'] == 'c')
            assert rows['c']['story_id'] == chosen['story_id'] != joined['story_id']
            assert rows['c']['image_file_id'] == images['blue']
            assert rows['d']['story_id'] and rows['d']['story_id'] == rows['e']['story_id']
            assert len(receipts) == 7
            return
        assert rows['c']['adopted'] and rows['c']['candidate']['description'] == '旧物'
        assert len(receipts) == 7
        if cancel:
            assert opened['items'] == saved['items']
        else:
            assert rows['d']['story_id'] and rows['d']['story_id'] == rows['e']['story_id']
            assert all(rows[s]['story_id'] is None for s in 'ab')
            return task, outcome['result']['report']
