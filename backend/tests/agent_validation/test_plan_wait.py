"""通过公开任务、方案保存和受控外发验证单前场授权。"""
import json
import os
from threading import Event

from tests.isolated_mysql import TARGET_ENV
from uuid import uuid4

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER
from .test_admission import execute
from .test_script_batches import setup_script
from .test_shooting_factory import TEXT, Replies, observe, lookup, data


def test_wait_for_adopted_scene():
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    with workload(replies, provider_handler=observe, mysql=bool(os.getenv(TARGET_ENV))) as (client, _, receipts, launch):
        worker = launch()
        read, _ = setup_script(client, worker, TEXT)
        scenes = [dict(id='s'+key, items=[dict(id=key, text=text, kind='action')])
                  for key, text in [('key', '左手持钥匙。'), ('door', '开门。'), ('hall', '走进大厅。')]]
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                       structured_script=dict(scenes=scenes))))
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        save = dict(edit_token=str(uuid4()), name='开门', basis_version=chapter['basis_version'])
        data(client.put(path, json=dict(save, revision=0)))
        tasks = '/api/v1/film/tasks/'
        endpoint = path + '/direction-tasks'
        body = dict(edit_token=save['edit_token'], request_id=str(uuid4()), revision=1, storyboard=True,
                    target='sdoor', wait_for_scene='skey')
        for invalid in [dict(storyboard=False), dict(wait_for_scene='sdoor'), dict(wait_for_scene='shall')]:
            assert client.post(endpoint, json=dict(body, **invalid)).status_code == 422
        cancelled = data(client.post(endpoint, json=body))['task_id']
        assert data(client.get(tasks + cancelled + '/status'))['stage'] == 'waiting_plan_storyboard'
        client.post(tasks + cancelled + '/cancel', json={}).raise_for_status()
        body['request_id'] = str(uuid4())
        stopped = client.post(endpoint, json=body)
        replies.queue.extend([(lookup, 'tool_calls'), ('{}', 'stop')])
        first = execute(client, worker, client.post(endpoint, json=dict(
            body, target='skey', wait_for_scene=None, request_id=str(uuid4()))))
        assert first['status'] == 'failed'
        assert execute(client, worker, stopped)['error_code'] == 'previous_scene_stopped'
        assert len(receipts) == 3
        body['request_id'] = str(uuid4())
        stale = client.post(endpoint, json=body)
        data(client.put(path, json=dict(save, revision=1, direction=dict(statement='固定全景'))))
        assert execute(client, worker, stale)['error_code'] == 'plan_wait_invalid'
        assert len(receipts) == 3
        body.update(request_id=str(uuid4()), revision=2)
        waiting = client.post(endpoint, json=body)
        child = data(waiting)['task_id']
        assert data(client.post(endpoint, json=body))['task_id'] == child
        assert client.post(endpoint, json=dict(body, target='shall', wait_for_scene='sdoor',
                                              request_id=str(uuid4()))).status_code == 409
        cycle = client.post(endpoint, json=dict(body, target='skey', wait_for_scene='sdoor', request_id=str(uuid4())))
        assert cycle.status_code == 422
        assert '第 1 场' in cycle.text and '第 2 场' in cycle.text and '循环' in cycle.text
        assert data(client.get(tasks + child + '/status'))['stage'] == 'waiting_plan_storyboard'
        shot = dict(item_ids=['door'], picture='插入钥匙', intent='开门', technique='近景', sound='', duration=4)
        received, release = Event(), Event()

        def hold(request):
            received.set()
            assert release.wait(12)
            return lookup(request)

        replies.queue.extend([(hold, 'tool_calls'), (json.dumps(dict(shots=[shot])), 'stop'),
                              (json.dumps(dict(findings=[])), 'stop')])
        source = dict(shot, id=str(uuid4()), item_ids=['key'], picture='左手攥紧铜钥匙')
        saved = data(client.put(path, json=dict(save, revision=2, add_shot=source)))
        try:
            assert received.wait(20)
            late = client.post(tasks + child + '/cancel', json=dict(queued_only=True))
            assert late.status_code == 409, late.text
            assert not data(client.get(tasks + child + '/status'))['cancel_requested']
        finally:
            release.set()
        task = execute(client, worker, waiting)
        assert task['status'] == 'succeeded', task.get('error')
        assert '左手攥紧铜钥匙' in receipts[-2]['request']['messages'][-1]['content']
        assert '走进大厅' not in str(receipts)
        assert data(client.post(endpoint, json=body))['task_id'] == child
        assert data(client.get(tasks + cancelled + '/status'))['status'] == 'cancelled'
        assert data(client.get(path)) == saved and len(receipts) == 6
        print(child, task['usage']['plan'])
        sync_wait = data(client.post(endpoint, json=dict(body, target='shall', wait_for_scene='sdoor',
                                                         request_id=str(uuid4()), revision=saved['revision'])))
        scenes[2]['items'][0]['text'] = '大厅无人。'
        changed = data(client.patch(CHAPTER, json=dict(expected_basis_version=chapter['basis_version'],
                                                       structured_script=dict(scenes=scenes))))
        sync = dict(edit_token=save['edit_token'], basis_version=chapter['basis_version'], revision=saved['revision'],
                    chapter_version=changed['basis_version'])
        status = tasks + sync_wait['task_id'] + '/status'
        preview = data(client.post(path + '/sync', json=dict(sync, confirm=False)))
        assert any(sync_wait['task_id'][:8] in row and '等待第 2 场' in row and '授权失效' in row
                   for row in preview['task_impacts'])
        assert data(client.get(status))['stage'] == 'waiting_plan_storyboard'
        data(client.post(path + '/sync', json=dict(sync, confirm=True)))
        assert data(client.get(status))['status'] == 'failed'
        assert len(receipts) == 6
