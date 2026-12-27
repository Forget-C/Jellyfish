"""原稿镜号来自已采用的剧本。核对保护与重读，无需模型。"""
from uuid import uuid4

import pytest

from app.models.studio import Chapter
from tests.directing.test_api import client_for
from tests.directing.test_plan_video import CHAPTER
from tests.directing.test_store import database


@pytest.mark.asyncio
@pytest.mark.parametrize('mixed', [False, True])
async def test_original_shot_without_model(tmp_path, mixed):
    items = [dict(id=key, kind='action', text=text, attributes=dict(shot_number=number, duration='4秒', camera='近景'))
             for key, number, text in [('a', '07', '门开'), ('b', '08', '灯灭')]]
    if mixed:
        items.insert(1, dict(id='gap', kind='action', text='钟摆停下'))
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        async with sessions.begin() as db:
            chapter = await db.get(Chapter, 'ch1')
            chapter.structured_script = dict(origin='manual', source_text='旧稿',
                                             identity_basis=dict(status='confirmed', assignments=[]),
                                             scenes=[dict(id='room', location='暗室', items=items)])
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        version = (await client.get(CHAPTER)).raise_for_status().json()['data']['basis_version']
        base = dict(name='暗室', basis_version=version, edit_token=str(uuid4()))

        async def put(revision, status=200, **action):
            response = await client.put(path, json=dict(base, revision=revision, **action))
            assert response.status_code == status, response.text
            return response.json().get('data')

        await put(0)
        a = dict(id=str(uuid4()), item_ids=['a'], original_number='07', intent='交代开门',
                 duration=4, picture='门开', sound='', technique='近景', limit_seconds=None)
        b = dict(a, id=str(uuid4()), item_ids=['b'], original_number='08', picture='灯灭')
        await put(1, 422, add_shot=dict(a, original_number='08'))
        combined = dict(a, item_ids=['a', 'b'], picture='门开，灯灭',
                        source_ranges=dict(a=dict(scope='门开'), b=dict(scope='灯灭')))
        await put(1, 409, add_shot=combined)
        await put(1, add_shot=a)
        saved = await put(2, add_shot=b)
        assert saved['shots'] == [a, b]
        for change in [dict(edit_shot=dict(a, duration=3)), dict(move_shot=b['id'], shot_position=1),
                       dict(delete_shot=a['id']), dict(add_shot=dict(a, id=str(uuid4())))]:
            await put(3, 409, **change)
        assert (await client.get(path)).json()['data'] == saved
        changed = dict(a, duration=3, redesigned=True)
        await put(3, confirm_original=True, edit_shot=changed)
        assert (await client.get(path)).json()['data']['shots'] == [changed, b]
