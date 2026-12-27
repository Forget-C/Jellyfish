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
        assert saved == data(client.get(path)) == dict(original, revision=2, shots=[shot], shot_designs=saved["shot_designs"])
        assert saved["shot_designs"][shot["id"]][0]["content"]["text"] == "固定全景"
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


def test_night_factory_design():
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    with workload(replies, provider_handler=observe) as (client, _, receipts, launch):
        read, _ = setup_script(client, launch(), TEXT)
        scene = dict(id='mill', location='工厂', items=[dict(id='knock', kind='action', text='夜入工厂，敲击三声')])
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                       structured_script=dict(scenes=[scene]))))
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        base = dict(edit_token=str(uuid4()), name='夜入工厂', basis_version=chapter['basis_version'])

        def put(revision, **action):
            return data(client.put(path, json=dict(base, revision=revision, **action)))

        direction = dict(statement='暂不露脸', camera=dict(mill=dict(video_ratio='', text='低机位跟移，冷光逆光遮挡')),
                         art=dict(mill=dict(text='铁门，黑衣袖口')),
                         sound=dict(knock=dict(layers='三声敲击')), editing=dict(mill=dict(coverage='保留停顿')),
                         cues=dict(knock=dict(count=3, after='', placements=[
                             dict(ordinal=n, start=n, duration=.5, replay=False, position='铁门')
                             for n in (1, 2, 3)])))
        put(0, direction=direction)
        direction.update(spaces=[dict(targets=['mill'], layout='长廊', visibility='暗角遮挡')])
        put(1, direction=direction)
        shot = dict(id=str(uuid4()), item_ids=['knock'], intent='悬念', picture='黑衣', sound='敲击',
                    technique='跟拍', duration=5)
        first = put(2, add_shot=shot)
        rows = first['shot_designs'][shot['id']]
        assert {row['part'] for row in rows} == {'statement', 'camera', 'art', 'sound', 'editing', 'cues', 'spaces'}
        assert len([row for row in rows if row['part'] == 'cues']) == 3
        other = dict(shot, id=str(uuid4()), technique='固定')
        put(3, add_shot=other)
        camera = next(row['source'] for row in rows if row['part'] == 'camera')
        cue = next(row['source'] for row in rows if row['part'] == 'cues' and row['content']['ordinal'] == 3)
        local = dict(shot_id=shot['id'], source=camera, status='exception', note='门框遮挡', technique='平视跟拍')
        adopted = put(4, apply_design=local)
        assert adopted['shots'] == [dict(shot, technique='平视跟拍'), other]
        assert adopted['direction'] == first['direction']
        put(5, apply_design=dict(shot_id=other['id'], source=cue, status='here', note='第三声落在左手'))
        put(6, apply_design=dict(shot_id=shot['id'], source=cue, status='elsewhere', note='切回手部',
                                 other_id=other['id']))

        def current(source):
            return next(r for r in data(client.get(path))['shot_designs'][shot['id']] if r['source'] == source)

        assert current(cue)['other_id'] == other['id']
        modified = dict(direction, camera=dict(mill=dict(video_ratio='', text='切到正面')))
        put(7, direction=modified)
        assert current(camera)['changed'] and not current(cue)['changed']
        put(8, direction=dict(direction, camera={}))
        assert current(camera)['changed'] and not current(camera)['content']
        put(9, direction=direction)
        assert not current(camera)['changed'] and current(camera)['status'] == 'exception'
        for invalid in [dict(source='fake'), dict(shot_id=str(uuid4())), dict(status='elsewhere'),
                        dict(other_id=other['id']), dict(note=' '), dict(status='elsewhere', other_id=shot['id'])]:
            response = client.put(path, json=dict(base, revision=10, apply_design=dict(local, **invalid)))
            assert response.status_code == 422, response.text
        assert len(receipts) == 1 and replies.paths == ['/v1/chat/completions']
