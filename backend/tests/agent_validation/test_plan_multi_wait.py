"""第三场只读获准的前场状态，实收与持久化分别核对。"""
import json
import os
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER
from .test_admission import execute
from .test_script_batches import setup_script
from .test_shooting_factory import TEXT, Replies, observe, lookup, data


def test_multiple_required_boards():
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    with workload(replies, provider_handler=observe, mysql=bool(os.getenv(TARGET_ENV))) as (client, _, receipts, launch):
        worker = launch()
        read, _ = setup_script(client, worker, TEXT)
        scenes = [dict(id='s'+key, story_time=time, participants=[dict(id='p'+key, name='林渡', object_id='lin')],
                       items=[dict(id=key, text=text, kind='action', participant_ids=['p'+key])])
                  for key, time, text in [('key', '晨', '林渡左手持钥匙。'), ('hurt', '午', '林渡受伤。'), ('door', '晚', '林渡开门。')]]
        scenes[0]['items'].append(dict(id='wind', text='风吹树梢。', kind='action'))
        scenes.extend(dict(id=f's{i}', items=[dict(id=f'i{i}', kind='action', text=f'独立动作{i}。')]) for i in range(4, 21))
        script = dict(scenes=scenes, objects=[dict(id='lin', name='林渡', origin='manual')])
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'], structured_script=script)))
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        base = dict(edit_token=str(uuid4()), name='开门', basis_version=chapter['basis_version'])
        data(client.put(path, json=dict(base, revision=0)))
        key = dict(source='key', target='door', participant='pdoor', subject='钥匙', need='board', explanation='')
        rows = [key, dict(key, source='hurt', subject='伤势')]
        saved = data(client.put(path, json=dict(base, revision=1, direction=dict(statement='', carry=rows))))
        assert data(client.get(path))['direction']['carry'] == rows

        def submit(target='sdoor', wait=None):
            return client.post(path + '/direction-tasks', json=dict(
                edit_token=base['edit_token'], revision=saved['revision'], request_id=str(uuid4()),
                storyboard=True, target=target, wait_for_scene=wait))

        tasks = '/api/v1/film/tasks'
        before = data(client.get(tasks))
        blocked = submit()
        assert blocked.status_code == 409, blocked.text
        assert '钥匙' in blocked.text and '伤势' in blocked.text
        assert submit(wait='skey').status_code == 409
        assert data(client.get(tasks)) == before

        def generate(target, item):
            shot = dict(item_ids=[item], picture='抬手', intent='交代动作', technique='近景', sound='', duration=4)
            replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(shots=[shot])), 'stop'),
                                  (json.dumps(dict(findings=[])), 'stop')])
            result = execute(client, worker, submit(target))
            assert result['status'] == 'succeeded', result.get('error')
            print(result['task_id'], result['usage']['plan'])
            return result['task_id']

        independent = generate('s4', 'i4')
        assert len(receipts) == 4 and '开门' not in str(receipts[1:])
        wind = dict(id=str(uuid4()), item_ids=['wind'], picture='树梢摇动', intent='交代', technique='远景', duration=4)
        saved = data(client.put(path, json=dict(base, revision=saved['revision'], add_shot=wind)))
        sources = [dict(id=str(uuid4()), item_ids=[item], picture=picture, intent='交代', technique='近景', duration=4)
                   for item, picture in [('key', '钥匙在左手'), ('hurt', '右手有伤口')]]
        if os.getenv(TARGET_ENV):
            # 同一修订只接收一份写入。先核对仍缺哪一份，再用最新版本补齐。
            barrier = Barrier(2)

            def complete(row):
                barrier.wait(timeout=10)
                return client.put(path, json=dict(base, revision=saved['revision'], add_shot=row))

            with ThreadPoolExecutor(max_workers=2) as pool:
                results = list(pool.map(complete, sources))
            assert sorted(row.status_code for row in results) == [200, 409]
            saved = data(next(row for row in results if row.is_success))
            remaining = [row for row, response in zip(sources, results) if response.status_code == 409]
        else:
            saved = data(client.put(path, json=dict(base, revision=saved['revision'], add_shot=sources[0])))
            remaining = sources[1:]
        source, = remaining
        missing = source['item_ids'][0]
        blocked = submit(wait='s' + missing)
        needed, ready = ('伤势', '钥匙') if missing == 'hurt' else ('钥匙', '伤势')
        assert blocked.status_code == 409 and needed in blocked.text and ready not in blocked.text
        before = data(client.get(tasks))
        saved = data(client.put(path, json=dict(base, revision=saved['revision'], add_shot=source)))
        blocked = submit(wait='s' + missing)
        assert blocked.status_code == 409 and '手动继续' in blocked.text
        assert data(client.get(tasks)) == before
        assert data(client.get(path)) == saved and len(receipts) == 4
        source = sources[1]
        door = generate('sdoor', 'door')
        assert len(receipts) == 7
        feedback = receipts[-2]['request']['messages'][-1]['content']
        assert '钥匙在左手' in feedback and '右手有伤口' in feedback
        assert '独立动作' not in feedback and '独立动作20' not in str(receipts)
        assert data(client.get(tasks + '/' + independent + '/status'))['status'] == 'succeeded'
        assert data(client.get(path)) == saved

        assert '树梢摇动' not in str(receipts)

        def applicable():
            return data(client.get(tasks + '/' + door + '/result'))['metadata']['applicable_parts']

        saved = data(client.put(path, json=dict(base, revision=saved['revision'], edit_shot=dict(wind, picture='树叶飘落'))))
        assert applicable() == ['single']
        for change in [dict(picture='左手有伤口'), dict(technique='远景'), dict(duration=6)]:
            saved = data(client.put(path, json=dict(base, revision=saved['revision'], edit_shot=dict(source, **change))))
            assert applicable() == []
            saved = data(client.put(path, json=dict(base, revision=saved['revision'], edit_shot=source)))
            assert applicable() == ['single']
        assert data(client.get(tasks + '/' + independent + '/result'))['metadata']['applicable_parts'] == ['single']
        assert len(receipts) == 7

        # 刻意在领取之前改动同场的无关镜头，原授权仍然有效。
        worker.terminate()
        worker.wait(timeout=15)
        pending = submit()
        data(pending)
        saved = data(client.put(path, json=dict(base, revision=saved['revision'], edit_shot=wind)))
        shot = dict(item_ids=['door'], picture='开门', intent='交代', technique='近景', sound='', duration=4)
        replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(shots=[shot])), 'stop'),
                              (json.dumps(dict(findings=[])), 'stop')])
        worker = launch()
        result = execute(client, worker, pending)
        assert result['status'] == 'succeeded', result.get('error')
        assert len(receipts) == 10
        worker.terminate()
        worker.wait(timeout=15)
        pending = submit()
        data(pending)
        saved = data(client.put(path, json=dict(base, revision=saved['revision'], edit_shot=dict(source, duration=7))))
        assert execute(client, launch(), pending)['status'] == 'failed'
        assert len(receipts) == 10
