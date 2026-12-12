"""从原问题经画布助手审批追踪到用户另行生成的产物。"""
import asyncio
import json
from types import SimpleNamespace

import httpx
import pytest

from app.models.llm import Model, ModelSettings
from app.task_worker import TaskWorker
from tests.chat_events import canvas_chat_action_url, observe_canvas_turn
from tests.test_generation_canvas_checks import save_canvas
from tests.test_generation_canvas_runs import accept, runtime  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
@pytest.mark.parametrize('action', ['reject', 'conflict', 'approve'])
async def test_rework_requires_actual_edit_and_manual_regeneration(runtime, monkeypatch, action):
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.capability_profile = {'tool_calling': {'declaration': 'supported'}}
        db.add(ModelSettings(id=1, default_text_model_id=model.id, default_check_model_id=model.id))
    client, url, doc = runtime.client, runtime.url, runtime.document
    doc['cards'][0]['acceptance_requirements'] = [{'id': 'hand', 'content': '右手持伞', 'stage': 'post'}]
    await save_canvas(client, url, doc, 1)
    checks = url + '/checks/m'
    calls, generated, seen = [], [], []
    original = httpx.AsyncClient.send

    async def respond(http, request, **kwargs):
        if request.url.host != 'frozen.test':
            return await original(http, request, **kwargs)
        body = json.loads(request.content)
        seen.append(json.dumps(body['messages'], ensure_ascii=False))
        count = sum(row['role'] == 'tool' for row in body['messages'])
        message = {'role': 'assistant', 'content': '请核对差异'}
        if count < 2:
            name = 'preview_canvas_changes' if count else 'read_canvas'
            change = {'card_id': 'm', 'target': {'kind': 'model_prompt_segment', 'segment_id': 'body'}, 'text': '保持右手持伞'}
            args = {'groups': [{'title': '固定右手', 'changes': [{'kind': 'edit_field', 'change': change}]}]} if count else {}
            message['tool_calls'] = [{'id': name, 'type': 'function', 'function': {'name': name, 'arguments': json.dumps(args)}}]
        return httpx.Response(200, request=request, json={'id': 'answer', 'object': 'chat.completion',
            'created': 1, 'model': body['model'], 'choices': [{'index': 0, 'message': message,
            'finish_reason': 'tool_calls' if count < 2 else 'stop'}]})

    class Response:
        def __init__(self, **_params):
            pass

        async def astream(self, messages):
            generated.append(messages[0].content)
            yield SimpleNamespace(content='换到左手' if len(generated) == 1 else '仍然换到左手')

        async def ainvoke(self, messages):
            data = json.loads(messages[1].content)
            calls.append(data)
            results = [{'item_id': row['item_id'], 'outcome': 'nonconforming', 'message': '中途换手',
                        'submitted_excerpt': data['output_text'], 'suggestion': '保持右手'} for row in data['requirements']]
            return SimpleNamespace(content=json.dumps({'results': results}))

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    monkeypatch.setattr('app.task_worker.build_langchain_chat', Response)
    worker = TaskWorker(runtime.sessions)

    async def tick():
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())

    async def get(path):
        res = await client.get(path)
        assert res.is_success, res.text
        return res.json()['data']

    try:
        await accept(runtime)
        await tick()
        old, = await get(checks + '/products')
        path = checks + f"/products/{old['run_id']}/{old['node_id']}/0"
        plan = await get(path)
        response = await client.post(path + '/runs', json={'expected_revision': plan['revision'],
            'basis_hash': plan['basis']['basis_hash'], 'expected_calls': 1})
        assert response.is_success, response.text
        await tick()
        report, = await get(checks + '/reports')
        finding, = report['results']
        assert finding['outcome'] == 'nonconforming'
        issue = {'report_id': report['id'], 'item_id': finding['item_id']}
        current = await get(url)
        turn = await observe_canvas_turn(client, url, json={'request_id': 'repair', 'text': '修改所选生成卡以处理验收问题，核对原证据并提交可预览的修改建议。',
            'context': {'draft': current['document'], 'revision': current['revision'], 'scope': 'selection',
                        'card_ids': ['m'], 'check_issue': issue}})
        assert turn.detail.get('proposal'), turn.detail
        assert '中途换手' in seen[-1] and '换到左手' in seen[-1]
        pending, = (await get(checks + '/reports'))[0]['repairs']
        assert pending['state'] == 'pending' and pending['turn_id'] == 'repair'
        assert '保持右手持伞' in str(pending)
        if action == 'conflict':
            doc['cards'][0]['prompt']['segments'][0]['text'] = '手动调整'
            await save_canvas(client, url, doc, current['revision'])
        decision = await client.post(canvas_chat_action_url(url, '/proposals/repair'), json={
            'action': 'reject' if action == 'reject' else 'approve', 'expected_revision': current['revision']})
        assert decision.is_success or action == 'conflict' and decision.status_code == 409, decision.text
        await tick()
        assert len(generated) == len(calls) == 1
        updated, = await get(checks + '/reports')
        link, = updated['repairs']
        assert link['state'] == {'reject': 'rejected', 'approve': 'applied', 'conflict': 'conflict'}[action]
        assert not link.get('review_ids')
        endpoint = checks + '/reports/' + report['id'] + '/repairs/' + link['id'] + '/review'
        def selected(product):
            return {**{key: product[key] for key in ('run_id', 'node_id', 'position')},
                    'expected_calls': 1, 'check_model_id': runtime.model_id}
        assert (await client.post(endpoint, json=selected(old))).status_code == 422
        if action != 'approve':
            return
        await accept(runtime, 'second')
        await tick()
        new = next(row for row in await get(checks + '/products') if row['run_id'] != old['run_id'])
        assert len(generated) == 2 and '保持右手持伞' in generated[-1]
        assert not (await get(checks + '/reports'))[0]['repairs'][0]['review_ids']
        response = await client.post(endpoint, json=selected(new))
        assert response.is_success, response.text
        await tick()
        latest, original_report = await get(checks + '/reports')
        assert latest['repair_id'] == link['id'] and latest['product']['run_id'] == new['run_id']
        assert original_report['repairs'][0]['review_ids'] == [latest['id']]
        assert latest['results'][0]['outcome'] == 'nonconforming'
        assert latest['results'][0]['submitted_excerpt'] == '仍然换到左手'
        assert original_report['results'][0]['submitted_excerpt'] == '换到左手'
        assert len(calls) == 2 and '右手持伞' in str(calls[-1]['requirements'])
        assert len(generated) == 2
    finally:
        worker.text_pool.shutdown(wait=False)
