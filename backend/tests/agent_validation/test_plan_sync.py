"""换稿按稳定位置重新核对受保护对白及参与者，全程无模型。"""
from uuid import uuid4

import pytest

from app.models.studio import Chapter
from tests.directing.test_api import client_for
from tests.directing.test_plan_video import CHAPTER, prepare
from tests.directing.test_store import database
from .test_shooting_factory import data


@pytest.mark.asyncio
async def test_dialogue_sync(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, base = await prepare(sessions, client)

        async def edition(speaker, words):
            people = [dict(id=key, name=name, object_id=key+'-obj') for key, name in [('a', '甲'), ('b', '乙')]]
            line = dict(id='line', kind='dialogue', text=words, participant_ids=['a', 'b'],
                        participation={speaker: dict(roles=['speaker'])})
            scene = dict(id='room', participants=people, items=[line])
            async with sessions.begin() as db:
                chapter = await db.get(Chapter, 'ch1')
                chapter.structured_script = dict(chapter.structured_script, scenes=[scene], objects=[
                    dict(id=p['object_id'], name=p['name'], origin='manual') for p in people])
            return data(await client.get(CHAPTER))

        base['basis_version'] = (await edition('a', '不要开门。'))['basis_version']
        data(await client.put(path, json=base))
        key = str(uuid4())
        shot = dict(id=key, item_ids=['line'], intent='警告', picture='甲回头', sound='不要开门。', technique='近景', duration=4)
        data(await client.put(path, json=dict(base, revision=1, add_shot=shot)))
        still = dict(shot_id=key, approach_id=key, position=dict(position_id='face', purpose='image', intent='甲的反应'))
        old = data(await client.put(path, json=dict(base, revision=2, plan_still=still)))
        new = await edition('b', '不要开门。')
        request = dict(edit_token=base['edit_token'], revision=3, basis_version=old['basis_version'],
                       chapter_version=new['basis_version'], confirm=False)
        preview = data(await client.post(path + '/sync', json=request))
        assert any('甲' in row and '乙' in row and 'face' in row for row in preview['review'])
        latest = await edition('b', '开门。')
        assert (await client.post(path + '/sync', json=dict(request, confirm=True))).status_code == 409
        assert data(await client.get(path)) == old
        request.update(chapter_version=latest['basis_version'])
        preview = data(await client.post(path + '/sync', json=request))
        assert data(await client.post(path + '/sync', json=dict(request, confirm=True))) == preview
        result = data(await client.get(path))
        assert result['structured_script'] == latest['structured_script']
        assert not result['shots'] and not result['still_positions']
        assert any('不要开门。' in row and '乙（b） 开门。' in row and 'face' in row for row in result['sync_reviews'])
