"""Compare direct and assistant text dispatch at the same canvas card."""

import json

import httpx
import pytest

from app.models.llm import Model, ModelSettings
from app.task_worker import TaskWorker
from tests.chat_events import canvas_chat_url, observe_canvas_turn, read_canvas_chat_snapshot
from tests.test_generation_canvas_runs import accept, runtime  # pylint: disable=unused-import
from tests.test_task_worker_access import drain


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
@pytest.mark.parametrize(('outcome', 'error'), [
    ('stop', None),
    ('length', 'response_truncated'),
    ('malformed', 'invalid_response'),
    ('unavailable', 'provider_failed'),
])
async def test_same_text_target_has_one_dispatch_per_authorized_entry(runtime, monkeypatch, outcome, error):
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.capability_profile = {'tool_calling': {'declaration': 'supported'}, 'native_streaming': False}
        if outcome == 'stop':
            model.capability_profile = {**model.capability_profile, 'json_object': False}
            model.params = {'response_format': {'type': 'json_object'}, 'temperature': 0.1}
        db.add(ModelSettings(id=1, tenant_id='default', default_text_model_id=model.id))

    received = []
    original_send = httpx.AsyncClient.send

    async def provider(client, request, **kwargs):
        if request.url.host == 'test':
            return await original_send(client, request, **kwargs)
        assert str(request.url) == 'https://frozen.test/v1/chat/completions'
        body = json.loads(request.content)
        received.append(body)
        card = body['messages'] == [{'role': 'user', 'content': 'Frozen prompt'}]
        if card and outcome == 'unavailable':
            return httpx.Response(503, request=request)
        choice = {'index': 0, 'finish_reason': outcome if card else 'stop',
                  'message': {'role': 'assistant', 'content': '正文' if card else '提示词建议'}}
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{} if card and outcome == 'malformed' else choice],
            'usage': {'prompt_tokens': 37, 'completion_tokens': 2, 'total_tokens': 39},
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', provider)
    assistant = runtime.url + '/assistant'
    current = (await runtime.client.get(runtime.url)).json()['data']
    context = {'draft': current['document'], 'revision': current['revision'], 'scope': 'selection', 'card_ids': ['m']}
    advice = await observe_canvas_turn(runtime.client, assistant, json={
        'request_id': 'advice', 'text': '只给我一句提示词建议', 'context': context,
    })
    assert advice.detail['generation'] is None
    assert (await runtime.client.get(runtime.url + '/runtime')).json()['data']['runs'] == []
    assert len(received) == 1
    async with httpx.AsyncClient() as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            direct, preview = await accept(runtime)
            await drain(worker)
            assert len(received) == 2
            command = {
                'request_id': 'submit', 'text': '请按当前配置生成一版', 'context': context,
            }
            submit = await observe_canvas_turn(runtime.client, assistant, json=command)
            assert submit.receipt.status_code == 202
            await drain(worker)
            replay = await runtime.client.post(runtime.url + '/runs', json={
                'request_id': 'run', 'preview_token': preview['preview_token'],
            })
            assert replay.json()['data'] == direct
            turn = await runtime.client.post(canvas_chat_url(assistant) + '/turns', json=command)
            assert turn.json() == submit.receipt.json()
            await drain(worker)
        finally:
            worker.text_pool.shutdown()
    runs = (await runtime.client.get(runtime.url + '/runtime')).json()['data']['runs']
    assert len(runs) == 2, runs
    assert len(received) == 4
    assert '只给我一句提示词建议' in json.dumps(received[0]['messages'], ensure_ascii=False)
    assert '请按当前配置生成一版' in json.dumps(received[2]['messages'], ensure_ascii=False)
    assert received[1] == received[3]
    assert received[1]['messages'] == [{'role': 'user', 'content': 'Frozen prompt'}]
    assert received[1]['model'] == 'frozen-model'
    if outcome == 'stop':
        assert 'response_format' not in received[1] and received[1]['temperature'] == 0.1
    history = (await read_canvas_chat_snapshot(runtime.client, assistant)).json()['data']['history']['turns']
    version, = history[-1]['generation']['versions']
    assert version['run_id'] == runs[1]['id']
    assert direct['task_ids'] == [runs[0]['nodes'][0]['task_id']]
    assert runs[0]['nodes'][0]['task_id'] != runs[1]['nodes'][0]['task_id']
    for source, run in zip(('user', 'assistant'), runs, strict=True):
        node, = run['nodes']
        result = (await runtime.client.get(f"/api/v1/film/tasks/{node['task_id']}/result")).json()['data']
        assert result['operation_source'] == source
        assert result['error_code'] == error
        assert node['status'] == ('failed' if error else 'succeeded')
        assert node['text'] == ('' if error else '正文')
        assert node['error_code'] == error
    assert version['state'] == ('failed' if error else 'succeeded')
    assert bool(version['error']) == bool(error)
