"""空镜以已确认的正式条目为依据，手写不调用模型。"""
from uuid import uuid4

import pytest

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
                    sound='远处一声汽笛', technique='固定机位留白', duration=4.5, source_ranges={}, original_number=None, limit_seconds=None)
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
                 duration=4, source_ranges={}, original_number='A-7', limit_seconds=3)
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
                    duration=7, source_ranges={}, original_number=None, limit_seconds=5)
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
                    technique='跟移', duration=7, source_ranges=ranges)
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
        edit = {key: value for key, value in long.items() if key != 'source_ranges'}
        data(await client.put(path, json=dict(base, revision=5, edit_shot=dict(edit, duration=8))))
        assert data(await client.get(path))['shots'][1] == dict(reread['shots'][1], duration=8)
