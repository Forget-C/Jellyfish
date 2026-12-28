"""直接选用演员档案照，使用处与方案修订同事务生效。"""
import os
from io import BytesIO
from uuid import uuid4

from PIL import Image

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import BACKEND
from .storyboard_receipts import storyboard_workload
from .controlled import CHAPTER
from .test_script_batches import setup_script
from .test_shooting_factory import TEXT, Replies, data, observe


def test_plan_actor_photo():
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    with storyboard_workload(replies, provider_handler=observe, isolated_images=True, mysql=bool(os.getenv(TARGET_ENV))) as (client, _, receipts, launch):
        worker = launch()
        read, _ = setup_script(client, worker, TEXT)
        people = [('left', '林渡', 'lin'), ('right', '林渡', 'lin'), ('old', '阿旧', 'jiu'), ('owner', '工程师', 'eng')]
        scene = dict(id='room', participants=[dict(id=k, name=n, object_id=o) for k, n, o in people], items=[
            dict(id='watch', kind='action', text='林渡递表，另一位林渡接住观看。', participant_ids=['left', 'right']),
            dict(id='glasses', kind='action', text='林渡将工程师的眼镜转交阿旧，阿旧误以为是林渡的。',
                 participant_ids=['left', 'old', 'owner'], participation=dict(owner=dict(modes=['mentioned']), old=dict(modes=['voice'])))])
        script = dict(scenes=[scene], objects=[dict(id=o, name=n, origin='manual') for _, n, o in people[1:]])
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                       structured_script=script)))
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        base = dict(edit_token=str(uuid4()), name='递接', basis_version=chapter['basis_version'])
        data(client.put(path, json=dict(base, revision=0)))
        actors = '/api/v1/studio/entities/actor'
        data(client.post(actors, json=dict(id='a', name='甲', project_id='project')))
        files = '/api/v1/studio/files/'

        def add(color):
            image = BytesIO()
            Image.new('RGB', (8, 8), color).save(image, format='PNG')
            file_id = data(client.post(files + 'upload', data=dict(project_id='project'),
                                       files={'file': ('actor.png', image.getvalue(), 'image/png')}))['id']
            return data(client.post(actors + '/a/images', json=dict(file_id=file_id)))

        first, second = add('red'), add('blue')
        photo = dict(actor_id='a', image_id=second['id'], file_id=second['file_id'], purpose='体态')
        target = dict(scene_id='room', participant_id='left', item_id='watch', photo=photo)
        path_file = files + photo['file_id']

        def change(revision, **kwargs):
            return client.put(path, json=dict(base, revision=revision, actor_photo=dict(target, **kwargs)))

        assert not data(client.get(path_file))['plan_locations']
        saved = data(change(1))
        assert saved == data(client.get(path))
        uses = [row for obj in saved['production_objects'] for row in obj['uses'] if row.get('actor_photo')]
        assert [(row['participant_id'], row['item_id'], row['actor_photo']) for row in uses] == [('left', 'watch', photo)]
        location, = data(client.get(path_file))['plan_locations']
        assert location == dict(location, participant_id='left', item_id='watch', scene_id='room', **photo)
        copy = dict(target_id=str(uuid4()), name='独立选图', revision=saved['revision'],
                    basis_version=saved['basis_version'], objects=True, object_ids=['script:lin'],
                    requirements=False, statement=False, designs=False)
        check = data(client.post(path + '/copies?preview=true', json=copy))
        assert check['production_objects'] == saved['production_objects']
        assert data(client.get(path_file))['plan_locations'] == [location]
        for ids in ([], ['script:lin', 'script:lin'], ['unknown']):
            assert client.post(path + '/copies', json=dict(copy, object_ids=ids)).status_code == 422
        assert client.post(path + '/copies', json=dict(copy, objects=False)).status_code == 422
        assert first['is_primary'] and not second['is_primary']
        assert len(receipts) == 1
        image_path = actors + '/a/images/' + str(second['id'])
        preview = data(client.get(image_path + '/removal'))
        assert preview['blockers']
        assert client.delete(image_path, params={'review': preview['review']}).status_code == 409
        assert data(client.get(path + '/discard-preview'))['plan']['references'] == [location]
        assert change(1, participant_id='right').status_code == 409
        for bad, code in [(dict(photo, file_id=first['file_id']), 409), (dict(photo, actor_id='absent'), 409),
                          (dict(photo, purpose='  '), 422), (dict(photo, image_id=True), 422)]:
            assert change(2, photo=bad).status_code == code
        assert change(2, participant_id='owner', item_id='glasses').status_code == 422
        assert change(2, participant_id='old', item_id='glasses').status_code == 422
        assert data(client.get(path)) == saved
        assert data(client.get(path_file))['plan_locations'] == [location]
        data(change(2, participant_id='right'))
        data(change(3, photo=None))
        assert data(client.get(path_file))['plan_locations'] == [dict(location, participant_id='right')]
        assert data(client.get(image_path + '/removal'))['blockers']
        voice = dict(scene_id='room', participant_id='right', item_id='watch', position='', state='',
                     separate=False, modes=['voice'])
        muted = data(client.put(path, json=dict(base, revision=4, arrangement=voice)))
        assert not any(row.get('actor_photo') for obj in muted['production_objects'] for row in obj['uses'])
        assert change(5, participant_id='right').status_code == 422
        assert data(client.get(image_path + '/removal'))['blockers']
        data(change(5, participant_id='right', photo=None))
        preview = data(client.get(image_path + '/removal'))
        data(client.delete(image_path, params={'review': preview['review']}))
        assert change(6).status_code == 409
        assert data(client.get(path))['revision'] == 6
        assert not data(client.get(path_file))['plan_locations']
        assert len(receipts) == 1
