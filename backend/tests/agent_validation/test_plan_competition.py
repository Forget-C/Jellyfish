"""I-07。前场采用后两个独立等待同时就绪，最后四次请求只能完成一场。"""
import json
import os
from uuid import uuid4

import pytest

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER
from .test_admission import execute
from .test_script_batches import setup_script
from .test_shooting_factory import TEXT, Replies, observe, lookup, data


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')
def test_waiting_scenes_share_review_capacity():
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    options = dict(tighten='{"operation":{"requests":4}}')
    with workload(replies, provider_handler=observe, mysql=True, worker_env=options) as (client, _, receipts, launch):
        worker = launch()
        read, _ = setup_script(client, worker, TEXT)
        scenes = [dict(id='s'+key, items=[dict(id=key, text=text, kind='action')])
                  for key, text in [('key', '拿起钥匙。'), ('door', '开门。'), ('hall', '走进大厅。')]]
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                       structured_script=dict(scenes=scenes))))
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        save = dict(edit_token=str(uuid4()), name='开门', basis_version=chapter['basis_version'])
        data(client.put(path, json=dict(save, revision=0)))
        endpoint = path + '/direction-tasks'
        operation = str(uuid4())
        bodies = [dict(edit_token=save['edit_token'], request_id=str(uuid4()), revision=1, storyboard=True,
                       storyboard_operation_id=operation, target=scene['id'], wait_for_scene='skey') for scene in scenes[1:]]
        assert client.post(endpoint, json=dict(bodies[0], storyboard_operation_id='')).status_code == 422
        assert client.post(endpoint, json=dict(bodies[0], storyboard=False, wait_for_scene=None)).status_code == 422
        waiting = [client.post(endpoint, json=body).raise_for_status() for body in bodies]
        launch()
        source = dict(id=str(uuid4()), item_ids=['key'], picture='拿起钥匙', intent='交代', technique='近景', duration=4)

        def propose(request):
            item = json.loads(request['messages'][-1]['content'])['scenes'][0]['items'][0]
            shot = dict(item_ids=[item['id']], picture=item['text'], intent='交代', technique='近景', sound='', duration=4)
            return json.dumps(dict(shots=[shot]))

        replies.queue.extend([(lookup, 'tool_calls'), (propose, 'stop'), ('{"findings":[]}', 'stop')] * 2)
        saved = data(client.put(path, json=dict(save, revision=1, add_shot=source)))
        results = [execute(client, worker, response) for response in waiting]
        assert len(receipts) == 4, [(r['status'], r.get('error'), r['usage']) for r in results]
        blocked, done = sorted(results, key=lambda row: row['status'])
        assert blocked['status'] == 'failed' and '预算' in blocked['error']
        assert done['status'] == 'succeeded' and done['result']['draft_review']['complete']
        for body, result in zip(bodies, results):
            task = data(client.post(endpoint, json=body))['task_id']
            assert task == result['task_id']
            current = data(client.get(f'/api/v1/film/tasks/{task}/result'))
            if result is done:
                assert current['usage']['plan']['requests'] == 3 and current['usage']['plan']['tools'] == 1
            else:
                assert current['usage'] is None and current['error'] == blocked['error']
            assert current['result'] == result['result']
        assert data(client.get(path)) == saved and len(receipts) == 4

        retry = dict(bodies[results.index(blocked)], request_id=str(uuid4()), wait_for_scene=None, revision=2)
        stopped = execute(client, worker, client.post(endpoint, json=retry))
        assert stopped['status'] == 'failed' and '预算' in stopped['error'] and len(receipts) == 4
        separate = dict(retry, request_id=str(uuid4()), storyboard_operation_id=str(uuid4()))
        authorized = execute(client, worker, client.post(endpoint, json=separate))
        assert authorized['status'] == 'succeeded' and len(receipts) == 7
        assert authorized['usage']['plan']['requests'] == 6 and data(client.get(path)) == saved
