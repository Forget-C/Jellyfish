"""F-08、I-08。从公开方案和文件接口交叉核对原件。"""
import os
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from io import BytesIO
from uuid import uuid4

import httpx
from PIL import Image

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import workload
from .controlled import CHAPTER
from .test_script_batches import setup_script
from .test_shooting_factory import TEXT, Replies, data, observe


def test_plan_file_race():
    mysql = bool(os.getenv(TARGET_ENV))
    with workload(Replies(), provider_handler=observe, isolated_images=True, mysql=mysql) as (client, _, _, launch):
        read, _ = setup_script(client, launch(), TEXT)
        scene = dict(id='room', participants=[], items=[dict(id='watch', kind='action', text='表停了。', participant_ids=[])])
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                       structured_script=dict(scenes=[scene], objects=[]))))
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        base = dict(edit_token=str(uuid4()), name='停表', basis_version=chapter['basis_version'])
        data(client.put(path, json=dict(base, revision=0)))
        key = str(uuid4())
        shot = dict(id=key, item_ids=['watch'], intent='停表', original_number=None, limit_seconds=None,
                    picture='表盘', sound='', duration=4, technique='近景')
        data(client.put(path, json=dict(base, revision=1, add_shot=shot)))
        files = '/api/v1/studio/files/'

        def upload(color):
            image = BytesIO()
            Image.new('RGB', (2, 2), color).save(image, format='PNG')
            return data(client.post(files + 'upload', data=dict(project_id='project'),
                                    files={'file': ('watch.png', image.getvalue(), 'image/png')}))['id']

        file = upload('black')
        position = dict(position_id='dial', purpose='image', intent='表盘')
        row = dict(shot_id=key, approach_id=key, position=position, source='', file_id=file)
        data(client.put(path, json=dict(base, revision=2, plan_still=row)))
        location, = data(client.get(files + file))['plan_locations']
        assert (location['scene_id'], location['shot_id'], location['position_id'], location['purpose']) == (
            'room', key, 'dial', '图片安排')
        assert client.delete(files + file).status_code == 409
        assert data(client.get(path + '/discard-preview'))['plan']['references'] == [location]

        second = str(uuid4())
        data(client.put(path, json=dict(base, revision=3, add_shot=dict(shot, id=second))))
        shared = dict(row, shot_id=second, approach_id=second)
        data(client.put(path, json=dict(base, revision=4, plan_still=shared)))
        data(client.put(path, json=dict(base, revision=5, move_shot=second, shot_position=1)))
        assert {r['shot_id'] for r in data(client.get(files + file))['plan_locations']} == {key, second}
        data(client.put(path, json=dict(base, revision=6, plan_still=dict(shared, file_id=None))))

        def remove(original):
            return client.delete(files + original + '/projects/project', params=dict(request_id=str(uuid4())))

        def replace(original):
            return client.put(path, json=dict(base, revision=7, plan_still=dict(row, file_id=original)))

        assert remove(file).status_code == 409
        gone = upload('white')
        remove(gone).raise_for_status()
        assert replace(gone).status_code == 409
        assert data(client.get(path))['still_positions'][0]['file_id'] == file
        assert data(client.get(files + file))['plan_locations'] == [location]

        if mysql:
            other = upload('green')
            barrier = Barrier(2)

            def race(action):
                barrier.wait(timeout=5)
                return action(other).status_code

            with ThreadPoolExecutor(2) as pool:
                result = list(pool.map(race, [replace, remove]))
            assert result in ([200, 409], [409, 200]), result
            winner = other if result[0] == 200 else file
            assert data(client.get(path))['still_positions'][0]['file_id'] == winner
            assert data(client.get(files + winner))['plan_locations'] == [dict(location, file_id=winner)]
            assert remove(winner).status_code == 409
            print('save/remove', result, 'protected', winner)
        else:
            winner = file

        # 另一镜保留同图。拆镜后历史位置不能使迟到的选图被当作成功重放。
        with httpx.Client(base_url=client.base_url, trust_env=False) as reader:
            current = data(reader.get(path))
            saved = data(client.put(path, json=dict(base, revision=current['revision'],
                                                    plan_still=dict(shared, file_id=winner))))
            parts = [dict(shot, id=str(uuid4()), duration=2) for _ in range(2)]
            split = dict(shot_id=key, kind='time', note='镜面反光', parts=parts)
            payload = dict(base, revision=saved['revision'], split_shot=split)
            assert client.put(path, json=dict(payload, revision=current['revision'])).status_code == 409
            assert data(reader.get(path)) == saved
            assert remove(winner).status_code == 409
            divided = data(client.put(path, json=payload))
            assert data(client.put(path, json=payload)) == divided
            stale = dict(base, revision=saved['revision'], plan_still=dict(row, file_id=winner))
            assert client.put(path, json=stale).status_code == 409
            assert data(reader.get(path)) == divided
            remaining, = data(reader.get(files + winner))['plan_locations']
            assert remaining['shot_id'] == second
            assert remove(winner).status_code == 409

            left, right = [part['id'] for part in parts]
            merge = dict(first=left, second=right, id=str(uuid4()), technique='推近')
            join = dict(base, revision=divided['revision'], merge_shots=merge)
            still = dict(row, shot_id=left, approach_id=left, file_id=winner)
            selected = data(client.put(path, json=dict(base, revision=divided['revision'], plan_still=still)))
            assert client.put(path, json=join).status_code == 409
            assert data(reader.get(path)) == selected
            assert {r['shot_id'] for r in data(reader.get(files + winner))['plan_locations']} == {second, left}
            join.update(revision=selected['revision'])
            joined = data(client.put(path, json=join))
            assert data(client.put(path, json=join)) == joined
            assert client.put(path, json=dict(base, revision=selected['revision'], plan_still=still)).status_code == 409
            assert data(reader.get(files + winner))['plan_locations'] == [remaining]
            assert remove(winner).status_code == 409

            extra = dict(id='door', items=[dict(id='open', kind='action', text='门开了。')])
            updated = data(client.patch(CHAPTER, json=dict(expected_basis_version=chapter['basis_version'],
                                structured_script=dict(scenes=[scene, extra], objects=[]))))
            sync = dict(edit_token=base['edit_token'], revision=joined['revision'], confirm=True,
                        basis_version=base['basis_version'], chapter_version=updated['basis_version'])
            url = path + '/sync'
            data(client.post(url, json=dict(sync, confirm=False)))
            new_id = merge['id']
            new_row = dict(row, shot_id=new_id, approach_id=new_id, file_id=winner)
            before = data(client.put(path, json=dict(base, revision=joined['revision'], plan_still=new_row)))
            assert client.post(url, json=sync).status_code == 409
            assert data(reader.get(path)) == before
            assert {r['shot_id'] for r in data(reader.get(files + winner))['plan_locations']} == {second, new_id}
            sync.update(revision=before['revision'])
            preview = data(client.post(url, json=dict(sync, confirm=False)))
            assert data(client.post(url, json=sync)) == preview
            release = dict(base, revision=before['revision'], plan_still=dict(shared, file_id=None))
            assert client.put(path, json=release).status_code == 409
            after = data(reader.get(path))
            assert after['structured_script'] == updated['structured_script']
            assert after['shots'] == before['shots']
            assert after['still_positions'] == before['still_positions']
            release.update(revision=after['revision'], basis_version=updated['basis_version'])
            assert data(client.put(path, json=release)) == data(reader.get(path))
            only, = data(reader.get(files + winner))['plan_locations']
            assert only['shot_id'] == new_id
            assert client.delete(files + winner).status_code == 409
            assert remove(winner).status_code == 409
