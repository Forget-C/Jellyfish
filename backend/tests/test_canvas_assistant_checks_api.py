"""通过对话中断、真实检查任务和独立报告验证单次验收。"""
import asyncio
import json
from types import SimpleNamespace

import httpx
import pytest

from app.models.llm import Model, ModelSettings
from app.task_worker import TaskWorker
from tests.chat_events import canvas_chat_url, observe_canvas_turn, wait_for_chat_event
from tests.test_generation_canvas_checks import connect_check, save_canvas
from tests.test_generation_canvas_runs import accept, runtime  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
@pytest.mark.parametrize('mode', ['input', 'product', 'quality', 'decline', 'stale', 'outside', 'incomplete'])
async def test_one_time_assistant_check(runtime, monkeypatch, mode):
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.capability_profile = {'tool_calling': {'declaration': 'supported'}}
        db.add(ModelSettings(id=1, default_text_model_id=model.id, default_check_model_id=model.id))

    client, url, doc = runtime.client, runtime.url, runtime.document
    doc['cards'][0]['acceptance_requirements'] = [] if mode == 'quality' else [{'id': 'saved', 'content': '长期要求'}]
    doc['cards'].append({'id': 'check', 'type': 'review.check'})
    connect_check(doc, source='m')
    await save_canvas(client, url, doc, 1)
    current = (await client.get(url)).json()['data']
    session = canvas_chat_url(url)
    args = {'card_id': 'm', 'focus': '核对换手'}
    if mode == 'outside':
        args['card_id'] = 'check'
    if mode == 'incomplete':
        args['run_id'] = 'not-enough'
    sent, calls = [], []
    original = httpx.AsyncClient.send

    async def respond(transport, request, **kwargs):
        if request.url.host != 'frozen.test':
            return await original(transport, request, **kwargs)
        body = json.loads(request.content)
        tools = [item['function']['name'] for item in body['tools']]
        sent.append(tools)
        seen = [item for item in body['messages'] if item['role'] == 'tool']
        if seen and mode in ('product', 'quality'):
            observed = json.loads(seen[0]['content'])['cards'][0]['recent_runs'][0]
            assert observed['node_id'] == args['node_id'] and observed['outputs'][0]['position'] == args['position']
        if len(seen) < 2:
            name, params = ('request_canvas_check', args) if seen else ('read_canvas', {'view': 'detail', 'include_history': True})
            reply = {'role': 'assistant', 'tool_calls': [{'id': name, 'type': 'function',
                'function': {'name': name, 'arguments': json.dumps(params)}}]}
        else:
            reply = {'role': 'assistant', 'content': '已核对请求。'}
        return httpx.Response(200, request=request, json={'id': 'answer', 'object': 'chat.completion',
            'created': 1, 'model': body['model'], 'choices': [{'index': 0, 'message': reply,
            'finish_reason': 'tool_calls' if 'tool_calls' in reply else 'stop'}]})

    class ModelResponse:
        def __init__(self, **_params):
            pass

        async def astream(self, messages):
            yield SimpleNamespace(content='固定文字产物')

        async def ainvoke(self, messages):
            data = json.loads(messages[1].content)
            calls.append(data)
            results = [{'item_id': row['item_id'], 'outcome': 'nonconforming', 'message': '有换手风险',
                        'submitted_excerpt': data.get('text', data.get('output_text')), 'suggestion': '核查动作'} for row in data['requirements']]
            return SimpleNamespace(content=json.dumps({'results': results}))

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    monkeypatch.setattr('app.task_worker.build_langchain_chat', ModelResponse)
    worker = TaskWorker(runtime.sessions)
    if mode in ('product', 'quality'):
        await accept(runtime)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        product, = (await client.get(url + '/checks/m/products')).json()['data']
        args.update({field: product[field] for field in ('run_id', 'node_id', 'position')})
        if mode == 'quality':
            args.pop('focus')
            args['quality'] = True
    text = {'product': '只验收这次结果是否换手', 'quality': '请专业审看这次结果'}.get(mode, '只验收这次输入是否换手')
    paused = await observe_canvas_turn(client, url, json={'request_id': 'once', 'text': text,
        'context': {'draft': current['document'], 'revision': current['revision'], 'scope': 'selection', 'card_ids': ['m']}})
    assert 'request_canvas_check' in sent[-1]
    if mode in ('outside', 'incomplete'):
        assert paused.event['type'] == 'turn.completed' and paused.detail['reply'].startswith('请')
        assert not (await client.get(url + '/checks/m/reports')).json()['data']
        worker.text_pool.shutdown(wait=False)
        return
    assert paused.event['type'] == 'question.asked', paused.detail
    question = paused.detail['question']
    assert all(text in question['text'] for text in ['m', '专业审看' if mode == 'quality' else '核对换手', 'frozen-model', '预计调用 1 次'])
    assert (await client.get(url + '/checks/m/reports')).json()['data'] == []
    if mode == 'stale':
        async with runtime.sessions.begin() as db:
            model = await db.get(Model, runtime.model_id)
            model.name = 'changed-after-confirmation-preview'
    response = await client.post(session + '/turns/once/answer', json={
        'question_id': question['id'], 'answer': question['options'][int(mode == 'decline')]})
    assert response.status_code == 202, response.text
    done = await wait_for_chat_event(client, session, 'once', 'turn.completed', 'turn.interrupted')
    assert done['type'] == 'turn.completed', done
    assert len(sent) == 2  # 核对范围后只提交验收，不再请求创作模型续写。
    if mode in ('decline', 'stale'):
        assert not (await client.get(url + '/checks/m/reports')).json()['data']
        worker.text_pool.shutdown(wait=False)
        return
    queued, = (await client.get(url + '/checks/m/reports')).json()['data']
    assert queued['scope'] == 'item' and queued['executions'][0]['status'] == 'queued'
    assert queued['id'] in done['detail']['reply']
    assert (await client.post(session + '/reset', json={'conversation_generation': 0})).is_success
    try:
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
    finally:
        worker.text_pool.shutdown(wait=False)
    report, = (await client.get(url + '/checks/check/reports')).json()['data']
    assert report['id'] == queued['id'] and len(calls) == 1
    if mode in ('product', 'quality'):
        assert report['product']['run_id'] == product['run_id'] and calls[0]['output_text'] == '固定文字产物'
    if mode == 'quality':
        assert all(item['label'] == '专业审看' and not item.get('standard') for item in report['items'])
        assert report['results'] and all(item['outcome'] == 'risk' and item['suggestion'] for item in report['results'])
    else:
        assert report['items'][0]['label'] == '本次专项' and report['results'][0]['outcome'] == 'nonconforming'
        assert [row['text'] for row in calls[0]['requirements']] == ['核对换手']
    assert (await client.get(url)).json()['data']['document'] == current['document']
    preview = (await client.get(url + '/checks/m')).json()['data']
    assert [item['requirement'] for item in preview['items'] if item.get('standard')] == ([] if mode == 'quality' else ['长期要求'])
    if mode in ('product', 'quality'):
        path = url + f"/checks/m/products/{product['run_id']}/{product['node_id']}/{product['position']}"
        later = (await client.get(path)).json()['data']
        assert not any(item['label'] in ('本次专项', '专业审看') for item in later['items'])
