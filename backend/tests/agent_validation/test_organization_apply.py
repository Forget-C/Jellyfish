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
    with workload(replies, provider_handler=provider, mysql=bool(os.getenv(TARGET_ENV))) as (client, _, receipts, launch):
        path, body = prepare(client, '红伞落地。红伞举起。红伞收起。蓝帽落地。蓝帽飞走。')
        body['targets'] = dict.fromkeys('abcde')
        query = dict(project_id='project')
        data(client.post(path + '/object-batch', params=query, json=body))
        objects = path + '/cross-scene-objects'

        def read():
            return data(client.get(objects, params=query))

        worker = launch()
        try:
            wait_for(worker, entered.is_set)
            task, = data(client.get(path, params=query))["organization_tasks"]
            url = "/api/v1/film/tasks/" + task
            before = read()
            c = next(item for item in before['items'] if item['scene_id'] == 'c')
            key = c['candidate']['id']
            choice = dict(task_id=c['task_id'], story_id=key)
            change = dict(revision=before['revision'], decisions={key: choice}, expected_impact={})
            data(client.post(objects, params=query, json=change))
            saved = read()
            if cancel:
                client.post(url + '/cancel', json={}).raise_for_status()
        finally:
            release.set()
        wait_for(worker, lambda: data(client.get(url + '/status'))['status'] in ('failed', 'succeeded', 'cancelled'))
        outcome = data(client.get(url + '/result'))
        print(task, outcome['status'], outcome['error'], len(receipts))
        assert outcome['status'] == ('cancelled' if cancel else 'succeeded')
        opened = read()
        rows = {item['scene_id']: item for item in opened['items']}
        assert set(rows) == set('abcde')
        assert rows['c']['adopted'] and rows['c']['candidate']['description'] == '旧物'
        assert len(receipts) == 7
        if cancel:
            assert opened['items'] == saved['items']
        else:
            assert rows['d']['story_id'] and rows['d']['story_id'] == rows['e']['story_id']
            assert all(rows[s]['story_id'] is None for s in 'ab')
