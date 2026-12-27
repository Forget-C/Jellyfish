"""空镜以已确认的正式条目为依据，手写不调用模型。"""
import json
from uuid import uuid4

import pytest

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER
from .test_script_batches import setup_script
from .test_shooting_night import initial_plan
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
                    sound='远处一声汽笛', technique='固定机位留白', duration=4.5, original_number=None, limit_seconds=None)
        request = dict(base, revision=1, add_shot=shot)
        saved = data(client.put(path, json=request))
        assert original.pop("shot_issues")[0]["target"] == "dawn"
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


def test_insert_move_edit_and_delete_by_identity():
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    with workload(replies, provider_handler=observe) as (client, _, receipts, launch):
        read, _ = setup_script(client, launch(), TEXT)
        scenes = [dict(id=k, location='工厂', items=[dict(id=k+'1', kind='action', text=t)])
                  for k, t in [('a', '清晨，工厂空无一人'), ('b', '远处一声汽笛')]]
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                       structured_script=dict(scenes=scenes))))
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        base = dict(edit_token=str(uuid4()), name='倒拍', basis_version=chapter['basis_version'])
        data(client.put(path, json=dict(base, revision=0, shooting_order=['b', 'a'])))
        a = dict(id=str(uuid4()), item_ids=['a1'], intent='建立', picture='空厂', sound='', technique='固定',
                 duration=4, original_number='A-7', limit_seconds=3)
        b = dict(a, id=str(uuid4()), item_ids=['b1'], original_number='B-3', sound='汽笛')
        data(client.put(path, json=dict(base, revision=1, add_shot=a)))
        data(client.put(path, json=dict(base, revision=2, add_shot=b, shot_position=1)))
        assert data(client.get(path))['shots'] == [b, a]
        for rev, pos in [(3, 2), (4, 1)]:
            data(client.put(path, json=dict(base, revision=rev, move_shot=b['id'], shot_position=pos)))
            assert data(client.get(path))['shots'][pos-1] == b
        edited = dict(a, intent='留白', duration=5)
        estimate = {key: value for key, value in edited.items() if key != 'limit_seconds'}
        data(client.put(path, json=dict(base, revision=5, edit_shot=estimate)))
        actual = data(client.get(path))
        assert actual['shots'] == [b, edited] and actual['shooting_order'] == ['b', 'a']
        for invalid in [dict(edit_shot=dict(a, original_number='2')), dict(edit_shot=dict(a, limit_seconds=0)),
                        dict(move_shot=b['id'], shot_position=3), dict(shot_position=1),
                        dict(delete_shot=b['id'], edit_shot=a), dict(move_shot=b['id'])]:
            assert client.put(path, json=dict(base, revision=6, **invalid)).status_code == 422
        data(client.put(path, json=dict(base, revision=6, delete_shot=b['id'])))
        assert client.put(path, json=dict(base, revision=7, add_shot=b)).status_code == 409
        assert data(client.get(path))['shots'] == [edited]
        assert replies.paths == ['/v1/chat/completions'] and len(receipts) == 1


@pytest.mark.asyncio
async def test_manual_limit_without_model(tmp_path):
    """人工限定与模型档位独立。预置已确认剧本，不运行分析。"""
    from tests.directing.test_api import client_for
    from tests.directing.test_plan_video import prepare
    from tests.directing.test_store import database

    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, base = await prepare(sessions, client)
        data(await client.put(path, json=base))
        shot = dict(id=str(uuid4()), item_ids=['gate-item'], intent='留白', picture='雨', sound='', technique='固定',
                    duration=7, original_number=None, limit_seconds=5)
        data(await client.put(path, json=dict(base, revision=1, add_shot=shot)))
        for revision, limit in [(2, 8), (3, None)]:
            request = dict(base, revision=revision, edit_shot=dict(shot, limit_seconds=limit))
            data(await client.put(path, json=request))
            assert (await client.put(path, json=dict(request, edit_shot=shot))).status_code == 409
            assert data(await client.get(path))['shots'] == [dict(shot, limit_seconds=limit)]


@pytest.mark.asyncio
async def test_cross_scene_without_model(tmp_path):
    """剧本按厂内、门口，呈现先反应再长镜，拍摄从门口开始。"""
    from tests.directing.test_api import client_for
    from tests.directing.test_plan_video import prepare
    from tests.directing.test_store import database

    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, base = await prepare(sessions, client)
        first = data(await client.put(path, json=base))
        ranges = {'mill-item': dict(scope='天亮至出门，雨声先入', handoff='门框遮满画面'),
                  'gate-item': dict(scope='越过门框到雨中，雨声渐强')}
        long = dict(id=str(uuid4()), item_ids=list(ranges), intent='一镜出厂', picture='厂内跟到门外',
                    technique='跟移', duration=7, source_ranges=ranges, staging=dict(phase='穿门', continuity='雨声'))
        data(await client.put(path, json=dict(base, revision=1, add_shot=long)))
        reaction = dict(id=str(uuid4()), item_ids=['gate-item'], intent='反应', picture='抬头', technique='近景', duration=2)
        data(await client.put(path, json=dict(base, revision=2, add_shot=reaction)))
        data(await client.put(path, json=dict(base, revision=3, move_shot=reaction['id'], shot_position=1)))
        data(await client.put(path, json=dict(base, revision=4, shooting_order=['gate', 'mill'])))
        reread = data(await client.get(path))
        assert reread['structured_script'] == first['structured_script']
        assert reread['shooting_order'] == ['gate', 'mill']
        assert [row['id'] for row in reread['shots']] == [reaction['id'], long['id']]
        assert reread['shots'][1]['source_ranges']['mill-item'] == ranges['mill-item']
        assert reread['shots'][1]['source_ranges']['gate-item']['scope'] == '越过门框到雨中，雨声渐强'
        for invalid in [dict(ranges, missing=dict(scope='空镜')), {'mill-item': ranges['mill-item']},
                        dict(ranges, **{'gate-item': dict(scope=' ')})]:
            request = dict(base, revision=5, edit_shot=dict(long, source_ranges=invalid))
            assert (await client.put(path, json=request)).status_code == 422
        assert data(await client.get(path)) == reread
        edit = {key: value for key, value in long.items() if key not in ('source_ranges', 'staging')}
        data(await client.put(path, json=dict(base, revision=5, edit_shot=dict(edit, duration=8))))
        assert data(await client.get(path))['shots'][1] == dict(reread['shots'][1], duration=8)


def test_night_factory_design():
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    person = dict(unit=1, name='林渡', excerpt='林渡夜入工厂', reason='直接出现', attributes=dict(kind='person'))
    replies.queue = [(json.dumps(dict(identities=[person])), 'stop')]
    with workload(replies, provider_handler=observe) as (client, _, receipts, launch):
        initial = initial_plan(client, launch())
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        base = dict(edit_token=str(uuid4()), name=initial['name'], basis_version=initial['basis_version'])

        def put(revision, **action):
            return data(client.put(path, json=dict(base, revision=revision, **action)))

        direction = initial['direction']
        direction.update(camera=dict(mill=dict(video_ratio='', text='低机位跟移，冷光逆光遮挡')),
                         art=dict(mill=dict(text='铁门，黑衣袖口')), performance=dict(lin='不回头，侧耳倾听'),
                         sound=dict(knock=dict(layers='三声敲击')), editing=dict(mill=dict(coverage='保留停顿')))
        put(0, direction=direction)
        direction.update(spaces=[dict(targets=['mill'], layout='长廊', visibility='暗角遮挡')])
        put(1, direction=direction)
        shot = dict(id=str(uuid4()), item_ids=['knock'], intent='悬念', picture='黑衣', sound='敲击',
                    technique='跟拍', duration=5, original_number=None, limit_seconds=None)
        first = put(2, add_shot=shot)
        rows = first['shot_designs'][shot['id']]
        assert {row['part'] for row in rows} == {
            'statement', 'decisions', 'camera', 'art', 'sound', 'editing', 'cues', 'spaces', 'performance'}
        assert all(row['target'] != 'sea' for row in rows)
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
        added = put(10, add_object=dict(id=str(uuid4()), name='铁锤', scene_id='mill', mode='present'))
        objects = {row['name']: row['id'] for row in added['production_objects']}
        put(11, object_design=dict(object_id=objects['林渡'], scene_id='mill', purposes=['costume'],
                                  members=[], relations=[], variation='黑衣袖口卷起'))
        props = put(12, object_design=dict(object_id=objects['铁锤'], scene_id='mill', purposes=['prop'],
                                          members=[], relations=[], variation='握柄朝下'))
        assert {row['content']['variation'] for row in props['shot_designs'][shot['id']]
                if row['part'] == 'objects'} == {'黑衣袖口卷起', '握柄朝下'}
        assert props == data(client.get(path))
        put(13, apply_design=dict(local, status='production', note='遮挡留待制作'))
        assert current(camera)['status'] == 'production'
        put(14, apply_design=dict(local, status='conflict', note='方向冲突回摄影核对'))
        assert current(camera)['status'] == 'conflict'
        put(15, apply_design=dict(shot_id=other['id'], source=cue, status='production', note='敲击交给后期'))
        assert current(cue)['changed']
        put(16, apply_design=dict(shot_id=other['id'], source=cue, status='here', note='第三声'))
        assert not current(cue)['changed']
        moved = put(17, move_shot=other['id'], shot_position=1)
        assert moved['shots'][0]['id'] == current(cue)['other_id']
        removed = put(18, delete_shot=other['id'])
        assert other['id'] not in removed['shot_designs'] and current(cue)['changed']
        put(19, apply_design=local)
        put(20, apply_design=dict(shot_id=shot['id'], source=cue, status='here', note='第三声', cue_start=3.5))
        children = [dict(shot, id=str(uuid4()), duration=d) for d in (2, 3)]
        split = put(21, split_shot=dict(shot_id=shot['id'], kind='sound', note='第二声后切',
                                        parts=children, second_designs=[camera]))
        for i, child in enumerate(children):
            designs = {row['source']: row for row in split['shot_designs'][child['id']]}
            assert designs[camera]['status'] == ('exception' if i else None)
            assert designs[cue].get('cue_start') == (1.5 if i else None)
            assert {row['content']['variation'] for row in designs.values()
                    if row['part'] == 'objects'} == {'黑衣袖口卷起', '握柄朝下'}
        assert split == data(client.get(path))
        assert len(receipts) == 1 and replies.paths == ['/v1/chat/completions']
