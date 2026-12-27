"""V1 人工图片与外部制作，共用已确认的正式剧本，无模型。"""
from uuid import uuid4

import pytest

from tests.directing.test_api import client_for
from tests.directing.test_plan_video import prepare
from tests.directing.test_store import database
from .test_shooting_factory import data


@pytest.mark.asyncio
async def test_manual_positions_without_video(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, base = await prepare(sessions, client)
        data(await client.put(path, json=dict(base, video_selection=dict(model_id=None))))
        key = str(uuid4())
        shot = dict(id=key, item_ids=['gate-item'], intent='雨声先行', picture='', sound='雨声', technique='黑场',
                    duration=7, original_number=None, limit_seconds=None)
        design = data(await client.put(path, json=dict(base, revision=1, add_shot=shot)))
        assert design['shots'] == [shot] and not design['video_positions']
        rows = []
        for purpose in ['start_frame', 'end_frame', 'key_frame', 'image', 'external']:
            position = dict(position_id='p-' + purpose, purpose=purpose, intent='雨中厂门', start='雨起', end='', handoff='')
            row = dict(shot_id=key, approach_id=key, position=position, source='外拍组' if purpose == 'external' else '', file_id=None)
            request = dict(base, revision=len(rows)+2, plan_still=row)
            saved = data(await client.put(path, json=request))
            rows.append(row)
            assert saved['still_positions'] == rows
            assert saved == data(await client.put(path, json=request)) == data(await client.get(path))
            assert saved['shots'] == [shot] and not saved['video_positions']
        image = rows[3]
        for invalid in [dict(shot_id=str(uuid4())), dict(approach_id=str(uuid4())),
                        dict(position=dict(image['position'], purpose='video')),
                        dict(position=dict(image['position'], purpose='external')),
                        dict(position=dict(image['position'], intent=' '))]:
            response = await client.put(path, json=dict(base, revision=7, plan_still=dict(image, **invalid)))
            assert response.status_code == 422, response.text
        unavailable = dict(base, revision=7, plan_still=dict(image, file_id='image1'))
        assert (await client.put(path, json=unavailable)).status_code == 409
        assert saved == data(await client.get(path))

        prompt = dict(shot_id=key, approach_id=key, position_id='p-image', purpose='image', text='雨中厂门，冷光')
        write = dict(base, revision=7, write_prompt=prompt)
        result = data(await client.put(path, json=write))
        assert result == data(await client.put(path, json=write)) == data(await client.get(path))
        actual, = result['position_prompts']
        assert actual['text'] == prompt['text'] and actual['basis']['position'] == image
        for invalid in [dict(shot_id=str(uuid4())), dict(approach_id=str(uuid4())), dict(position_id='other'),
                        dict(purpose='key_frame'), dict(text='  '), dict(purpose='external')]:
            request = dict(base, revision=8, write_prompt=dict(prompt, **invalid))
            assert (await client.put(path, json=request)).status_code == 422
        assert result == data(await client.get(path))
