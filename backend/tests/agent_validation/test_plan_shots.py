"""空镜以已确认的正式条目为依据，手写不调用模型。"""
from uuid import uuid4

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER
from .test_script_batches import setup_script
from .test_shooting_factory import TEXT, Replies, data, observe


def test_manual_factory_shot():
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    with workload(replies, provider_handler=observe) as (client, _, receipts, launch):
        read, _ = setup_script(client, launch(), TEXT)
        scene = dict(id='mill', location='工厂', items=[dict(id='dawn', kind='action', text=TEXT)])
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                       structured_script=dict(scenes=[scene]))))
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        base = dict(edit_token=str(uuid4()), name='清晨', basis_version=chapter['basis_version'])
        direction = dict(camera=dict(mill=dict(video_ratio='', text='固定全景')))
        data(client.put(path, json=dict(base, revision=0, direction=direction)))
        original = data(client.get(path))
        shot = dict(id=str(uuid4()), item_ids=['dawn'], intent='以远声衬出寂静', picture='清晨空厂',
                    sound='远处一声汽笛', technique='固定机位留白', duration=4.5)
        request = dict(base, revision=1, add_shot=shot)
        saved = data(client.put(path, json=request))
        assert saved == data(client.get(path)) == dict(original, revision=2, shots=[shot])
        assert [obj['source'] for obj in saved['production_objects']] == ['location']
        assert replies.paths == ['/v1/chat/completions'] and len(receipts) == 1
        assert data(client.put(path, json=request)) == saved
        for invalid in [dict(item_ids=['missing']), dict(item_ids=['dawn', 'dawn']),
                        dict(picture=' ', sound=''), dict(duration=0), dict(intent='  ')]:
            response = client.put(path, json=dict(base, revision=2, add_shot=dict(shot, id=str(uuid4()), **invalid)))
            assert response.status_code == 422, response.text
        for other in [dict(shot, sound='两声'), dict(shot, id=str(uuid4()))]:
            assert client.put(path, json=dict(request, add_shot=other)).status_code == 409
        assert data(client.get(path)) == saved
        changed = dict(statement='晨雾留白')
        assert data(client.put(path, json=dict(base, revision=2, direction=changed)))['shots'] == [shot]
        refreshed = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                         structured_script=dict(scenes=[scene], notes='校订版'))))
        sync = dict(edit_token=base['edit_token'], revision=3, basis_version=base['basis_version'],
                    chapter_version=refreshed['basis_version'], confirm=True)
        data(client.post(path + '/sync', json=sync))
        assert data(client.get(path))['shots'] == [shot]
        replacement = dict(scene, items=[dict(id='other', kind='action', text=TEXT)])
        latest = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                      structured_script=dict(scenes=[replacement]))))
        sync.update(revision=4, basis_version=refreshed['basis_version'], chapter_version=latest['basis_version'])
        data(client.post(path + '/sync', json=sync))
        after = data(client.get(path))
        assert not after['shots']
        assert any(shot['id'] in row and shot['intent'] in row for row in after['sync_reviews'])
