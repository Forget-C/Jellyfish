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

        copy = dict(target_id=str(uuid4()), name='雨景', revision=8, basis_version=base['basis_version'],
                    requirements=False, designs=False, statement=False, objects=False,
                    shot_ids=[key], still_shot_ids=[key])
        target = path.rsplit('/', 1)[0] + '/' + copy['target_id']
        preview = data(await client.post(path + '/copies?preview=true', json=copy))
        assert preview['shots'] == [shot] and preview['still_positions'] == rows
        assert not preview.get('position_prompts')
        assert (await client.get(target)).status_code == 404
        assert data(await client.post(path + '/copies', json=copy)) == preview == data(await client.get(target))
        assert result == data(await client.get(path))


@pytest.mark.asyncio
async def test_copy_selected_approaches(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, base = await prepare(sessions, client)
        data(await client.put(path, json=base))
        key, other = str(uuid4()), str(uuid4())
        shot = dict(id=key, item_ids=['mill-item'], intent='留白', picture='天亮', technique='固定全景', duration=5)
        data(await client.put(path, json=dict(base, revision=1, add_shot=shot)))
        video = dict(shot_id=key, approach_id=key, model_id='first',
                     position=dict(position_id='dawn', purpose='video', start='天暗', end='天亮', intent='留白', handoff=''),
                     start_seconds=0, end_seconds=5, seconds=5, mode='text_to_video',
                     ratio='16:9', resolution='720p', audio=None, references=[])
        data(await client.put(path, json=dict(base, revision=2, plan_video=[video])))
        alt = dict(source_ids=['dawn'], positions=[dict(video, approach_id=other)])
        original = data(await client.put(path, json=dict(base, revision=3, plan_alternative=alt)))
        copy = dict(target_id=str(uuid4()), name='天亮', revision=4, basis_version=base['basis_version'],
                    requirements=False, designs=False, statement=False, objects=False,
                    shot_ids=[key], approach_ids=[key])
        url = path + '/copies'
        main = data(await client.post(url, json=copy))
        assert main['video_positions'] == [video] and not main['alternatives']
        assert main['video_models'] == {'mill': 'first'}
        copy['target_id'] = str(uuid4())
        for change in [dict(approach_ids=[other]), dict(shot_ids=[]), dict(shot_ids=[key, key]),
                       dict(approach_ids=[str(uuid4())])]:
            assert (await client.post(url, json=dict(copy, **change))).status_code == 422
        both = data(await client.post(url, json=dict(copy, approach_ids=[key, other])))
        assert both['alternatives'] == original['alternatives']
