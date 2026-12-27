"""镜头制作关系通过真实画布接口保存，生成与复用另行授权。"""
import pytest
from tests.test_generation_canvas_runs import runtime  # noqa: F401


async def save(runtime, document, revision, request_id):
    return await runtime.client.put(runtime.url, json={'request_id': request_id,
        'expected_revision': revision, 'document': document})


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent', 'scene'], indirect=True)
async def test_shot_productions_roundtrip_without_changing_generation(runtime):
    document = runtime.document
    document['cards'].extend([
        {'id': 'shot', 'type': 'direction.shot', 'visible_result': {'text': '未写入正文', 'state': 'fact'},
         'production_positions': [{'position_id': 'p1', 'purpose': 'segment'}],
         'productions': [{'model_card_id': 'm', 'role': 'text'}, {'model_card_id': 'still', 'role': 'start_frame'},
                         {'model_card_id': 'b', 'role': 'segment', 'position_id': 'p1'}, {'model_card_id': 'alt', 'role': 'alternative'},
                         {'model_card_id': 'a', 'role': 'segment', 'position_id': 'p1'}]},
        {'id': 'still', 'type': 'model.image'},
        *[{'id': key, 'type': 'model.video'} for key in ('a', 'b', 'alt')],
    ])
    response = await save(runtime, document, 1, 'assign')
    assert response.is_success, response.text
    loaded = (await runtime.client.get(runtime.url)).json()['data']['document']
    assert loaded['cards'][1]['productions'] == document['cards'][1]['productions']
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'm'})).json()['data']
    assert preview['input']['text'] == 'Frozen prompt'
    assert not preview['input']['used']


@pytest.mark.asyncio
@pytest.mark.parametrize('model_id,role,code', [
    ('m', 'text', 'DUPLICATE_SHOT_PRODUCTION'),
    ('missing', 'segment', 'INVALID_SHOT_PRODUCTION'),
    ('one', 'image', 'INVALID_SHOT_PRODUCTION'),
    ('video', 'start_frame', 'INVALID_SHOT_PRODUCTION'),
])
async def test_shot_requires_available_model_with_matching_role(runtime, model_id, role, code):
    document = runtime.document
    document['cards'].extend([
        {'id': 'one', 'type': 'direction.shot', 'productions': [{'model_card_id': 'm', 'role': 'text'}]},
        {'id': 'two', 'type': 'direction.shot', 'productions': [{'model_card_id': model_id, 'role': role}]},
        {'id': 'video', 'type': 'model.video'},
    ])
    response = await save(runtime, document, 1, 'invalid')
    assert response.status_code == 422
    assert response.json()['detail']['code'] == code
    assert response.json()['detail']['target']['card_id'] == 'two'
    assert (await runtime.client.get(runtime.url)).json()['data']['revision'] == 1


@pytest.mark.asyncio
async def test_other_shot_reuses_result_after_original_shot_removed(runtime):
    import asyncio
    import json
    import httpx
    from app.task_worker import TaskWorker
    from tests.test_generation_canvas_runs import accept
    document = runtime.document
    owner = {'id': 'origin', 'type': 'direction.shot', 'productions': [{'model_card_id': 'm', 'role': 'text'}]}
    requests = []

    def reply(request):
        requests.append(json.loads(request.content))
        chunk = {'choices': [{'index': 0, 'delta': {'content': '独立结果'}, 'finish_reason': 'stop'}]}
        return httpx.Response(200, text=f'data: {json.dumps(chunk)}\n\ndata: [DONE]\n\n',
                              headers={'Content-Type': 'text/event-stream'})

    async with httpx.AsyncClient(transport=httpx.MockTransport(reply)) as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            for request_id in ('before', 'after'):
                if request_id == 'after':
                    history = (await runtime.client.get(runtime.url + '/runtime')).json()['data']['runs']
                    assert len(history) == 1
                    document['cards'].append(owner)
                    assert (await save(runtime, document, 1, 'owner')).is_success
                    assert (await runtime.client.get(runtime.url + '/runtime')).json()['data']['runs'] == history
                run, preview = await accept(runtime, request_id)
                assert len(run['task_ids']) == 1
                assert preview['input']['text'] == 'Frozen prompt' and not preview['input']['used']
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
            assert len(requests) == 2 and requests[0] == requests[1]
        finally:
            worker.text_pool.shutdown(wait=False)
    document['cards'].extend([
        {'id': 'next', 'type': 'direction.shot', 'productions': [{'model_card_id': 'reuse', 'role': 'text'}]},
        {'id': 'reuse', 'type': 'model.text', 'input_bindings': [{'id': 'source', 'input_port': 'text',
          'source': {'canvas_id': runtime.canvas_id, 'card_id': 'm', 'port_id': 'text', 'position': 0}}],
         'prompt': {'segments': [{'kind': 'reference', 'id': 'ref', 'binding_id': 'source'}]}},
    ])
    document['edges'] = [{'id': 'edge', 'source_card': 'm', 'source_port': 'text', 'target_card': 'reuse', 'target_port': 'text'}]
    document['input_order'] = {'reuse': {'text': ['edge']}}
    response = await save(runtime, document, 2, 'reuse')
    assert response.is_success, response.text
    loaded = (await runtime.client.get(runtime.url)).json()['data']['document']
    assert loaded['cards'][1]['productions'] == owner['productions']
    document['cards'].remove(owner)
    assert (await save(runtime, document, 3, 'detach')).is_success
    compiled = (await runtime.client.get(runtime.url + '/cards/reuse/compile')).json()['data']
    assert '独立结果' in compiled['text']
    snapshot = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    assert snapshot['runs'][0]['nodes'][0]['text'] == '独立结果'
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'm'})).json()['data']
    assert preview['can_run'] and preview['input']['text'] == 'Frozen prompt'


@pytest.mark.asyncio
@pytest.mark.parametrize('position_id', ['missing', 'video'])
async def test_attempt_requires_matching_position_in_same_shot(runtime, position_id):
    document = runtime.document
    document['cards'].extend([
        {'id': 'shot', 'type': 'direction.shot',
         'production_positions': [{'position_id': 'video', 'purpose': 'segment'}],
         'productions': [{'model_card_id': 'still', 'role': 'start_frame', 'position_id': position_id}]},
        {'id': 'still', 'type': 'model.image'},
    ])
    response = await save(runtime, document, 1, 'invalid-position')
    assert response.status_code == 422
    assert (await runtime.client.get(runtime.url)).json()['data']['revision'] == 1


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent', 'mysql-first-run'], indirect=True)
@pytest.mark.parametrize('alternative', [False, True])
async def test_admission_keeps_original_shot_and_position_after_card_transfer(runtime, alternative):
    from tests.test_generation_canvas_images import image_card, accept

    await image_card(runtime, 1)
    document = runtime.document
    first, second = [
        {'id': key, 'type': 'direction.shot', 'shot_id': 'shot-' + key,
         'production_positions': [{'position_id': key + '-start', 'purpose': 'start_frame'}],
         'productions': []}
        for key in ('one', 'two')
    ]
    if alternative:
        first['alternatives'] = [{'alternative_id': 'night', 'replaces': 'whole',
                                  'production_positions': first.pop('production_positions')}]
    first['productions'].append({'model_card_id': 'image', 'role': 'start_frame', 'position_id': 'one-start'})
    document['cards'].extend([first, second])
    response = await save(runtime, document, 2, 'assign')
    assert response.is_success, response.text
    accepted, preview = await accept(runtime)
    first['productions'].clear()
    second['productions'].append({'model_card_id': 'image', 'role': 'start_frame', 'position_id': 'two-start'})
    response = await save(runtime, document, 3, 'transfer')
    assert response.is_success, response.text

    command = {'request_id': 'run', 'preview_token': preview['preview_token']}
    receipt = (await runtime.client.post(runtime.url + '/run-receipt', json=command)).json()['data']
    assert accepted == receipt
    assert receipt['card_id'] == 'image'
    assert receipt['production'] == {
        'shot_card_id': 'one', 'shot_id': 'shot-one', 'role': 'start_frame',
        'position_id': 'one-start', 'purpose': 'start_frame',
        **({'alternative_id': 'night'} if alternative else {})}
    history = (await runtime.client.get(runtime.url + '/runtime')).json()['data']['runs']
    assert len(history) == 1 and history[0]['id'] == receipt['run_id']
    assert history[0]['production'] == receipt['production']

    released = {**document, 'cards': [*document['cards'][:-1], {**second, 'productions': []}]}
    response = await save(runtime, released, 4, 'release')
    assert response.is_success, response.text
    replay = await save(runtime, document, 3, 'transfer')
    assert replay.is_success, replay.text
    reopened = (await runtime.client.get(runtime.url)).json()['data']
    assert reopened['revision'] == 5
    assert all(not card.get('productions') for card in reopened['document']['cards'])
    assert (await runtime.client.get(runtime.url + '/runtime')).json()['data']['runs'] == history


@pytest.mark.asyncio
@pytest.mark.parametrize('other', ['whole', [], ['b'], ['b', 'c'], ['a', 'c'], ['b', 'a'], ['x']])
async def test_ambiguous_substitution_preserves_original_order(runtime, other):
    document = runtime.document
    document['cards'].append({'id': 'door', 'type': 'direction.shot',
        'production_positions': [{'position_id': key, 'purpose': 'segment'} for key in 'abc'],
        'alternatives': [{'alternative_id': 'first', 'replaces': ['a', 'b']}]})
    assert (await save(runtime, document, 1, 'arrange')).is_success
    before = (await runtime.client.get(runtime.url)).json()['data']
    document['cards'][-1]['alternatives'].append({'alternative_id': 'other', 'replaces': other})
    assert (await save(runtime, document, 2, 'ambiguous')).status_code == 422
    after = (await runtime.client.get(runtime.url)).json()['data']
    assert after['revision'] == before['revision'] and after['document'] == before['document']


@pytest.mark.asyncio
@pytest.mark.parametrize('scope', ['whole', ['a', 'b']])
async def test_one_official_alternative_per_range(runtime, scope):
    document = runtime.document
    plans = [{'alternative_id': key, 'replaces': scope,
              'production_positions': [{'position_id': key, 'purpose': 'video'}]}
             for key in ('day', 'night')]
    document['cards'].append({'id': 'door', 'type': 'direction.shot',
        'production_positions': [{'position_id': key, 'purpose': 'segment'} for key in 'abc'],
        'alternatives': plans})
    plans[0]['is_official'] = True
    assert (await save(runtime, document, 1, 'day')).is_success
    plans[1]['is_official'] = True
    assert (await save(runtime, document, 2, 'both')).status_code == 422
    reopened = (await runtime.client.get(runtime.url)).json()['data']
    assert reopened['revision'] == 2
    assert [p.get('is_official', False) for p in reopened['document']['cards'][-1]['alternatives']] == [True, False]


@pytest.mark.asyncio
@pytest.mark.parametrize('arrangement', ['legacy', 'original', 'alternative'])
async def test_batch_admission_and_history_agree_on_stable_position(runtime, arrangement):
    """改名可沿用令牌，转移制作归属不能沿用，历史归属也不跟随转移。"""
    from tests.test_generation_canvas_images import image_card
    await image_card(runtime, 1)
    document = runtime.document
    link = {'model_card_id': 'image', 'role': 'start_frame'}
    shot = {'id': 'owner', 'type': 'direction.shot', 'productions': [link]}
    if arrangement != 'legacy':
        link['position_id'] = 'start'
        slots = [{'position_id': 'start', 'purpose': 'start_frame'}]
        if arrangement == 'alternative':
            shot['alternatives'] = [{'alternative_id': 'b', 'replaces': 'whole', 'production_positions': slots}]
        else:
            shot['production_positions'] = slots
    document['cards'].append(shot)
    assert (await save(runtime, document, 2, 'owner')).is_success
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'image'})).json()['data']
    command = {'card_id': 'image', 'preview_token': preview['preview_token']}
    shot['name'] = '新标题'
    assert (await save(runtime, document, 3, 'title')).is_success
    response = await runtime.client.post(runtime.url + '/run-selection', json=[dict(command, request_id='ok')])
    item = response.json()['data'][0]
    assert item['status'] == 'accepted', item
    place = item['receipt']['production']
    assert place['shot_card_id'] == 'owner'
    assert place.get('position_id') == link.get('position_id')
    assert place.get('alternative_id') == ('b' if arrangement == 'alternative' else None)
    shot['productions'] = []
    assert (await save(runtime, document, 4, 'detach')).is_success
    response = await runtime.client.post(runtime.url + '/run-selection', json=[dict(command, request_id='stale')])
    assert response.json()['data'][0]['status'] == 'stale'
    history = (await runtime.client.get(runtime.url + '/runtime')).json()['data']['runs']
    assert history[0]['production'] == place
