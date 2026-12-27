"""创作依据通过画布 API 按需比较，不产生新的生成任务。"""
from copy import deepcopy

import httpx
import pytest
from tests.test_generation_canvas_images import result_png

from tests.test_generation_canvas_checks import save_canvas
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from tests.test_generation_canvas_runs import runtime  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent', 'scene'], indirect=True)
async def test_prompt_basis_review_does_not_regenerate(runtime, monkeypatch):
    client, url, doc = runtime.client, runtime.url, runtime.document
    send = httpx.AsyncClient.send
    provider_calls = []

    async def count_calls(session, request, **kwargs):
        if request.url.host != 'test':
            provider_calls.append(str(request.url))
            raise AssertionError('Unexpected provider request')
        return await send(session, request, **kwargs)

    monkeypatch.setattr(httpx.AsyncClient, 'send', count_calls)
    a = doc['cards'][0]
    b = deepcopy(a)
    b['id'] = 'other'
    a['prompt_basis'] = [{'card_id': key, 'fingerprint': '0' * 64} for key in ('shot', 'note')]
    b['prompt_basis'] = [deepcopy(a['prompt_basis'][0])]
    shot = {'id': 'shot', 'type': 'direction.shot', 'visible_result': {'text': '入屋', 'state': 'fact'}}
    note = {'id': 'note', 'type': 'content.text', 'text': '雨中'}
    unused = {'id': 'unused', 'type': 'content.text', 'text': '无关'}
    doc['cards'].extend([b, shot, note, unused])
    revision = 1

    async def save():
        nonlocal revision
        await save_canvas(client, url, doc, revision)
        revision += 1

    async def status(card_id='m'):
        compiled = (await client.get(url + f'/cards/{card_id}/compile')).raise_for_status().json()['data']
        assert compiled['text'] == 'Frozen prompt' and compiled['can_run']
        precheck = (await client.post(url + '/precheck', json={'card_id': card_id})).raise_for_status().json()['data']
        assert precheck['can_run'] and precheck['input']['text'] == compiled['text']
        assert compiled['prompt_basis_status'] == precheck['input']['prompt_basis_status']
        return {item['card_id']: item for item in compiled['prompt_basis_status']}

    async def changes(card_id='m'):
        return {key for key, item in (await status(card_id)).items() if item['changed']}

    await save()
    initial = await status()
    for card in (a, b):
        for entry in card['prompt_basis']:
            entry['fingerprint'] = initial[entry['card_id']]['fingerprint']
    await save()
    assert not await changes()
    doc['display_titles'] = {'card:shot': '仅改显示标题'}
    unused['text'] = '已改'
    await save()
    assert not await changes()
    note['text'] = '黄昏'
    await save()
    assert await changes() == {'note'} and not await changes('other')
    shot['visible_result']['authorship'] = 'user'
    note['text'] = '雨中'
    await save()
    assert not await changes()
    shot['estimated_duration'] = {'state': 'fact', 'text': '五秒'}
    note['text'] = '清晨'
    await save()
    assert await changes() == {'shot', 'note'}
    a['prompt_basis'][0]['fingerprint'] = (await status())['shot']['fingerprint']
    await save()
    assert await changes() == {'note'} and await changes('other') == {'shot'}
    shot['visible_result']['text'] = '推门入屋'
    await save()
    assert await changes() == {'shot', 'note'}
    doc['cards'].remove(note)
    await save()
    assert (await status())['note']['missing']
    a['prompt_basis'].pop()
    await save()
    assert await changes() == {'shot'}
    assert not provider_calls
    assert not (await client.get(url + '/runtime')).json()['data']['runs']


@pytest.mark.asyncio
async def test_reference_uses_stable_file_and_role(runtime, image_storage):
    from app.api.v1.routes.studio.files import router

    client, url, doc = runtime.client, runtime.url, runtime.document
    runtime.app.include_router(router, prefix='/files')
    files = []
    for name in ('one', 'two'):
        response = await client.post('/files/upload', files={'file': (name + '.png', name.encode(), 'image/png')},
            data={'project_id': runtime.project_id, 'usage_kind': 'canvas_upload', 'source_ref': runtime.canvas_id})
        files.append(response.raise_for_status().json()['data']['id'])
    source = {'id': 'image', 'type': 'content.image', 'file_id': files[0]}
    binding = {'id': 'start', 'source': {'canvas_id': runtime.canvas_id, 'card_id': 'image',
        'port_id': 'image', 'position': 0}, 'input_port': 'first_frame'}
    card = {'id': 'video', 'type': 'model.video', 'prompt_basis': [{'card_id': 'image', 'fingerprint': '0' * 64}],
            'input_bindings': [binding]}
    edge = {'id': 'link', 'source_card': 'image', 'source_port': 'image', 'target_card': 'video', 'target_port': 'first_frame'}
    doc.update(cards=[card, source], edges=[edge], input_order={'video': {'first_frame': ['link']}})

    async def inspect(revision):
        await save_canvas(client, url, doc, revision)
        return (await client.get(url + '/cards/video/compile')).raise_for_status().json()['data']['prompt_basis_status'][0]

    card['prompt_basis'][0]['fingerprint'] = (await inspect(1))['fingerprint']
    binding['id'] = 'same-use'
    assert not (await inspect(2))['changed']
    source['file_id'] = files[1]
    assert (await inspect(3))['changed']
    source['file_id'] = files[0]
    assert not (await inspect(4))['changed']
    binding['input_port'] = 'key_frame'
    current = (await client.get(url)).json()['data']['document']
    doc.update(edges=current['edges'], input_order=current['input_order'])
    assert (await inspect(5))['changed']


@pytest.mark.asyncio
async def test_new_output_at_adopted_position_requires_prompt_review(runtime, image_storage):
    import asyncio
    import base64
    from app.task_worker import TaskWorker
    from tests.test_generation_canvas_images import accept, image_card

    client, url, doc = runtime.client, runtime.url, runtime.document
    await image_card(runtime, count=1)
    source = {'canvas_id': runtime.canvas_id, 'card_id': 'image', 'port_id': 'image', 'position': 0}
    video = {'id': 'video', 'type': 'model.video',
             'input_bindings': [{'id': 'first', 'input_port': 'first_frame', 'source': source}],
             'prompt_basis': [{'card_id': 'image', 'fingerprint': '0' * 64}]}
    doc['cards'].append(video)
    doc['edges'] = [{'id': 'edge', 'source_card': 'image', 'source_port': 'image', 'target_card': 'video', 'target_port': 'first_frame'}]
    doc['input_order'] = {'video': {'first_frame': ['edge']}}
    await save_canvas(client, url, doc, 2)

    async def inspect():
        data = (await client.get(url + '/cards/video/compile')).raise_for_status().json()['data']
        return data['prompt_basis_status'][0], data['media'][0]['file_id']

    images = iter([result_png(b'one'), result_png(b'two')])
    def provider(_request):
        return httpx.Response(200, json={'data': [{'b64_json': base64.b64encode(next(images)).decode()}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            await accept(runtime)
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            status, first = await inspect()
            video['prompt_basis'][0]['fingerprint'] = status['fingerprint']
            await save_canvas(client, url, doc, 3)
            assert not (await inspect())[0]['changed']
            await accept(runtime, 'replace')
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            status, second = await inspect()
            assert first != second
            assert status['changed']
        finally:
            worker.text_pool.shutdown(wait=False)
