"""B-05。三个镜头各承担一句对白的一部分。"""
from uuid import uuid4

import pytest

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER
from .test_script_batches import setup_script
from .test_shooting_factory import TEXT, Replies, data, observe


def test_continuous_dialogue():
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    with workload(replies, provider_handler=observe) as (client, _, receipts, launch):
        read, _ = setup_script(client, launch(), TEXT)
        line = dict(id='line', kind='dialogue', text='等我，别走。', participant_ids=['a', 'b'],
                    participation=dict(a=dict(roles=['speaker']), b=dict(roles=['listener'])))
        people = [dict(id=k, name=n, object_id=k+'o') for k, n in [('a', '林渡'), ('b', '阿旧')]]
        scene = dict(id='room', participants=people, items=[line])
        script = dict(scenes=[scene], objects=[dict(id=p['object_id'], name=p['name'], origin='manual') for p in people])
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                       structured_script=script)))
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        base = dict(edit_token=str(uuid4()), name='等我', basis_version=chapter['basis_version'])

        def put(revision, **action):
            saved = data(client.put(path, json=dict(base, revision=revision, **action)))
            assert saved == data(client.get(path))
            return saved

        put(0)
        shots = []
        for i, picture in enumerate(['林渡开口', '阿旧回头', '空厂']):
            beat = dict(kind='dialogue', start=0, seconds=2, item_id='line', first=i*2+1, last=i*2+2)
            shot = dict(id=str(uuid4()), item_ids=['line'], intent='挽留', picture=picture, sound='', technique='切',
                        duration=2, beats=[beat], original_number=None, limit_seconds=None)
            saved = put(i+1, add_shot=shot)
            shots.append(shot)
        assert saved['shots'] == shots
        times = [saved['shot_timing'][s['id']] for s in shots]
        assert [t['lines'] for t in times] == [['林渡 · 等我'], ['林渡 · ，别'], ['林渡 · 走。']]
        assert all(not t['issues'] for t in times)
        for invalid in [dict(first=0), dict(first=3), dict(last=7), dict(item_id='unknown'),
                        dict(start=-1), dict(seconds=0)]:
            changed = dict(shots[0], beats=[dict(shots[0]['beats'][0], **invalid)])
            assert client.put(path, json=dict(base, revision=4, edit_shot=changed)).status_code == 422
        moved = put(4, move_shot=shots[2]['id'], shot_position=2)
        assert moved['shots'] == [shots[0], shots[2], shots[1]]
        assert '对白断句' in moved['shot_timing'][shots[2]['id']]['issues']
        assert '对白重复或错序' in moved['shot_timing'][shots[1]['id']]['issues']
        put(5, move_shot=shots[2]['id'], shot_position=3)
        changed = put(6, edit_shot=dict(shots[0], duration=3))
        assert '对白时间不连续' in changed['shot_timing'][shots[1]['id']]['issues']
        assert changed['shots'][1:] == shots[1:]
        assert replies.paths == ['/v1/chat/completions'] and len(receipts) == 1


@pytest.mark.asyncio
async def test_sound_lead_and_overlap(tmp_path):
    """无模型。声音先行，画面一秒后出现，三秒停顿与动作并行。"""
    from tests.directing.test_api import client_for
    from tests.directing.test_plan_video import prepare
    from tests.directing.test_store import database

    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, base = await prepare(sessions, client)
        data(await client.put(path, json=base))
        beats = [dict(kind=k, start=s, seconds=d) for k, s, d in [
            ('black', 0, 1), ('voiceover', 0, 4), ('offscreen', 0, 1), ('picture', 1, 2), ('pause', 2, 3)]]
        shot = dict(id=str(uuid4()), item_ids=['gate-item'], intent='留白', picture='黑场', sound='雨声中传来旁白',
                    technique='渐入', duration=4, limit_seconds=4.5, beats=beats,
                    staging=dict(phase='听雨', continuity='窗边'))
        data(await client.put(path, json=dict(base, revision=1, add_shot=shot)))
        saved = data(await client.get(path))
        timing = saved['shot_timing'][shot['id']]
        assert timing['estimated'] == 5 and '无法满足时限' in timing['issues']
        only = dict(shot, picture='', duration=5, limit_seconds=6)
        del only['beats'], only['staging']
        data(await client.put(path, json=dict(base, revision=2, edit_shot=only)))
        after = data(await client.get(path))
        assert after['shots'][0]['beats'] == beats
        assert after['shots'][0]['staging'] == shot['staging']
        assert not after['shot_timing'][shot['id']]['issues']
        sound = dict(only, id=str(uuid4()), beats=[dict(kind='sound', start=0, seconds=5)])
        data(await client.put(path, json=dict(base, revision=3, add_shot=sound)))
        assert data(await client.get(path))['shots'][1]['beats'] == sound['beats']
