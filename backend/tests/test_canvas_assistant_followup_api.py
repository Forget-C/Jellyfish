"""Assistant follow-up and stop at the canvas HTTP and Worker boundaries."""

import asyncio
import json

import httpx
import pytest

from app.models.llm import Model, ModelSettings, Provider
from app.task_worker import TaskWorker
from tests.test_generation_canvas_checks import connect_check
from tests.test_generation_canvas_runs import runtime  # pylint: disable=unused-import
from tests.chat_events import canvas_chat_url, observe_canvas_turn, read_canvas_chat_snapshot
from tests.test_generation_canvas_images import image_storage  # pylint: disable=unused-import
from tests.isolated_mysql import isolated_storage_environment
from tests.test_canvas_assistant_edit_api import _live_mysql_app


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent', pytest.param('mysql', marks=pytest.mark.integration)], indirect=True)
@pytest.mark.parametrize('action', ['stop', 'cancel', 'revoke'])
async def test_stop_keeps_accepted_run_across_worker_restart(runtime, monkeypatch, request, tmp_path, action):
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.capability_profile = {'tool_calling': {'declaration': 'supported'}}
        settings = await db.get(ModelSettings, 1)
        if settings is None:
            settings = ModelSettings(id=1, tenant_id='default')
            db.add(settings)
        settings.default_text_model_id = model.id
    original = httpx.AsyncClient.send
    started, release = asyncio.Event(), asyncio.Event()

    async def respond(client, request, **kwargs):
        if request.url.host != 'frozen.test':
            return await original(client, request, **kwargs)
        body = json.loads(request.content)
        if body.get('stream'):
            started.set()
            await release.wait()
            chunk = {'choices': [{'index': 0, 'delta': {'role': 'assistant', 'content': 'Result'}}]}
            return httpx.Response(200, request=request, text=f'data: {json.dumps(chunk)}\n\ndata: [DONE]\n\n')
        message = {'role': 'assistant', 'content': '已收到指令'}
        if not any(item['role'] == 'tool' for item in body['messages']):
            message = {'role': 'assistant', 'tool_calls': [{'id': 'scope', 'type': 'function',
                'function': {'name': 'read_canvas', 'arguments': '{}'}}]}
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'tool_calls' if 'tool_calls' in message else 'stop',
                         'message': message}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    current = (await runtime.client.get(runtime.url)).json()['data']
    endpoint, _, query = runtime.url.partition('?')
    suffix = '?' + query if query else ''
    assistant = endpoint + '/assistant' + suffix
    stop = canvas_chat_url(assistant) + '/turns/review-one/stop/snapshot' + suffix
    runs = endpoint + '/runtime' + suffix
    sent = await observe_canvas_turn(runtime.client, assistant, json={
        'request_id': 'review-one', 'text': '生成一版，完成后看看动作是否连贯',
        'context': {'draft': current['document'], 'revision': current['revision'],
                    'scope': 'selection', 'card_ids': ['m']},
    })
    assert sent.receipt.status_code == 202, sent.receipt.text
    async with httpx.AsyncClient() as transport:
        first = TaskWorker(runtime.sessions, client=transport)
        try:
            await first.tick()
            await asyncio.wait_for(started.wait(), timeout=10)
            if action == 'cancel':
                run_id = (await runtime.client.get(runs)).json()['data']['runs'][0]['id']
                cancelled = await runtime.client.post(endpoint + f'/runs/{run_id}/cancel' + suffix)
                assert cancelled.status_code == 200, cancelled.text
                assert cancelled.json()['data']['nodes'][0]['run_id'] == run_id
            elif action == 'stop':
                stopped = await runtime.client.post(stop)
                assert stopped.status_code == 200, stopped.text
                status = stopped.json()['data']['turns'][-1]
                assert status['generation']['review']['state'] == 'stopped'
                assert status['generation']['versions'][0]['state'] == 'running'
        finally:
            release.set()
            await asyncio.gather(*first.jobs.values())
            first.text_pool.shutdown(wait=False)

        if action != 'stop' or request.node.callspec.params['runtime'] != 'mysql':
            from app.core.identity import InvalidMembership, SingleUserIdentityProvider

            class ReviewMembership(SingleUserIdentityProvider):
                async def resolve(self, **binding):
                    if action == 'revoke':
                        raise InvalidMembership
                    return await super().resolve(**binding)

            resumed = TaskWorker(runtime.sessions, client=transport, identity_provider=ReviewMembership())
            task = asyncio.create_task(resumed.run())
            try:
                await asyncio.sleep(1.1)
            finally:
                resumed.stopping.set()
                await task

    if action == 'stop' and request.node.callspec.params['runtime'] == 'mysql':
        async with _live_mysql_app(tmp_path, isolated_storage_environment()) as restarted:
            await asyncio.sleep(1.1)
            path = canvas_chat_url(assistant) + '/snapshot'
            live_history = (await restarted.get(path)).json()['data']['history']['turns']
            assert live_history[0]['generation']['review'] == {'state': 'stopped', 'results': []}
    history = (await read_canvas_chat_snapshot(runtime.client, assistant)).json()['data']['history']['turns']
    assert len(history) == 1
    generation = history[0]['generation']
    published = (await runtime.client.get(runs)).json()['data']['runs']
    assert len(published) == 1
    if action != 'cancel':
        assert generation['state'] == 'completed'
        assert generation['review'] == {'state': 'stopped', 'results': []}
        assert published[0]['nodes'][0]['status'] == 'succeeded'
    else:
        assert generation['state'] == 'failed'
        assert generation['review']['state'] == 'completed'
        result, = generation['review']['results']
        assert result['run_id'] == published[0]['id']
        assert result['evidence'] == [] and '生成已取消' in result['reply']


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
@pytest.mark.parametrize('followup', [
    '审看构图', '看看成片', '点评动作', '复看', '检查', pytest.param('正式验收', id='formal'),
    pytest.param('验收', id='limited'), None,
])
async def test_worker_reviews_only_the_authorized_immutable_generation(runtime, image_storage, monkeypatch, followup):
    import base64
    from io import BytesIO

    from PIL import Image

    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.capability_profile = {'tool_calling': {'declaration': 'supported'},
                                    'image_inputs': {'declaration': 'supported'}}
        db.add(Model(id='followup-image', name='image-model', category='image', provider_id=runtime.provider_id))
        db.add(ModelSettings(id=1, tenant_id='default', default_text_model_id=model.id))

    current = (await runtime.client.get(runtime.url)).json()['data']
    document = current['document']
    document['cards'][0].update(
        id='review-image', type='model.image', model_id='followup-image',
        config={'count': 1, 'target_ratio': '1:1', 'resolution_profile': 'standard'},
    )
    formal = followup == '正式验收'
    if formal:
        async with runtime.sessions.begin() as db:
            db.add(Provider(tenant_id='default', id='visual-provider', provider_key='aliyun_bailian',
                            name='aliyun_bailian', api_key='test', base_url='https://frozen.test/compatible-mode/v1'))
            await db.flush()
            db.add(Model(id='visual', name='qwen3-vl-plus', provider_id='visual-provider', category='text'))
    if formal or followup == '验收':
        document['cards'].append({'id': 'check', 'type': 'review.check',
                                  'check_model_id': 'visual' if formal else runtime.model_id,
                                  'acceptance_requirements': [{'id': 'red', 'content': '红色背景', 'stage': 'post'}]})
        connect_check(document, source='review-image')
    saved = await runtime.client.put(runtime.url, json={'request_id': 'image', 'expected_revision': current['revision'],
                                                        'document': document})
    assert saved.status_code == 200, saved.text
    current = (await runtime.client.get(runtime.url)).json()['data']
    assistant = runtime.url + '/assistant'
    runs = runtime.url + '/runtime'
    reviews = []
    provider_runs = []
    png = BytesIO()
    Image.new('RGB', (16, 16), 'red').save(png, 'PNG')
    original = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'frozen.test':
            return await original(client, request, **kwargs)
        body = json.loads(request.content)
        if request.url.path.endswith('/images/generations'):
            provider_runs.append(body)
            return httpx.Response(200, request=request, json={'data': [
                {'b64_json': base64.b64encode(png.getvalue()).decode()},
            ]})
        is_review = any(isinstance(item.get('content'), list)
                        and any(part['type'] == 'image_url' for part in item['content'])
                        for item in body['messages'])
        used_tools = [item for item in body['messages'] if item['role'] == 'tool']
        if is_review and not used_tools:
            reviews.append(body)
            if formal:
                content = body['messages'][1]['content']
                requirements = json.loads(content[0]['text'])['requirements']
                return httpx.Response(200, request=request, json={'choices': [{
                    'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': json.dumps({
                        'results': [{'item_id': item['item_id'], 'outcome': 'conforming', 'message': '可见红色',
                                     'visible_evidence': '画面中红色区域清晰'} for item in requirements],
                    })},
                }]})
            name, args = 'load_canvas_skill', '{"skill_id":"footage-review"}'
        elif not is_review and not used_tools:
            name, args = 'read_canvas', '{}'
        else:
            name = None
        message = {'role': 'assistant', 'content': '成片中的主色是红色。' if is_review else '已收到指令'}
        if name:
            message = {'role': 'assistant', 'tool_calls': [{'id': name, 'type': 'function',
                'function': {'name': name, 'arguments': args}}]}
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'tool_calls' if name else 'stop', 'message': message}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    sent = await observe_canvas_turn(runtime.client, assistant, json={
        'request_id': 'review-one', 'text': f'生成一版，完成后{followup}' if followup else '生成一版',
        'context': {'draft': current['document'], 'revision': current['revision'],
                    'scope': 'selection', 'card_ids': ['review-image']},
    })
    assert sent.receipt.status_code == 202, sent.receipt.text
    assert bool(sent.detail['generation']['review']) is bool(followup)
    if followup:
        assert sent.detail['generation']['review'] == {'state': 'waiting', 'results': []}
    # Generation can only prepare a plan before the user confirms the actual product.
    async with httpx.AsyncClient() as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        task = asyncio.create_task(worker.run())
        try:
            async with asyncio.timeout(12):
                while True:
                    history = (await read_canvas_chat_snapshot(runtime.client, assistant)).json()['data']['history']['turns']
                    generation = history[0]['generation']
                    if generation['state'] == 'completed' and (
                        not followup or generation['review']['state'] == 'completed'
                    ):
                        break
                    await asyncio.sleep(0.1)
        finally:
            worker.stopping.set()
            await task
    assert len(provider_runs) == 1
    assert not reviews
    published = (await runtime.client.get(runs)).json()['data']['runs']
    assert len(published) == 1
    if followup:
        result, = generation['review']['results']
        assert result['run_id'] == published[0]['id']
        assert result['version'] == 1
        if formal:
            await _confirm_product(runtime, result, reviews, png.getvalue())
        elif followup == '验收':
            assert '无法判断画面' in result['reply']
            assert (await runtime.client.get(runtime.url + '/checks/check/reports')).json()['data'] == []
        else:
            assert '准备验收卡' in result['reply']
        assert not result.get('evidence') and not result.get('skills')
    else:
        assert generation['review'] is None


async def _confirm_product(runtime, result, reviews, original):
    import base64

    client = runtime.client
    check = runtime.url + '/checks/check'
    product, = (await client.get(check + '/products')).raise_for_status().json()['data']
    assert product['run_id'] == result['run_id']
    assert all(value in result['reply'] for value in (product['file_id'], '红色背景', '确认后')), result
    path = check + f"/products/{product['run_id']}/{product['node_id']}/{product['position']}"
    plan = (await client.get(path)).raise_for_status().json()['data']
    assert plan['estimated_calls'] == 1 and not reviews
    assert (await client.get(check + '/reports')).json()['data'] == []
    (await client.post(path + '/runs', json={
        'request_id': 'confirmed-red', 'expected_revision': plan['revision'],
        'basis_hash': plan['basis']['basis_hash'], 'expected_calls': 1,
    })).raise_for_status()
    async with httpx.AsyncClient() as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
    request, = reviews
    content = request['messages'][1]['content']
    assert '红色背景' in content[0]['text']
    assert base64.b64decode(content[1]['image_url']['url'].split(',')[1]) == original
    report, = (await client.get(check + '/reports')).json()['data']
    assert report['product']['result_set_id'] == product['result_set_id']
    assert report['results'][0]['observed_media'][0]['file_id'] == product['file_id']
    assert report['results'][0]['outcome'] == 'conforming'
