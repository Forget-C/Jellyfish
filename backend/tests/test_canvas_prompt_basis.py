"""创作依据通过画布 API 按需比较，不产生新的生成任务。"""
from copy import deepcopy

import httpx
import pytest

from tests.test_generation_canvas_checks import save_canvas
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
