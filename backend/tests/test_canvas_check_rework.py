"""从原问题经画布助手审批追踪到用户另行生成的产物。"""
import asyncio
import json
import shutil
import subprocess
from datetime import timedelta
from types import SimpleNamespace

import httpx
import pytest

from app.models.llm import Model, ModelSettings, Provider
from app.services.task_service import utcnow
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from app.task_worker import TaskWorker
from tests.chat_events import canvas_chat_action_url, observe_canvas_turn
from tests.test_generation_canvas_checks import connect_check, save_canvas
from tests.test_generation_canvas_runs import accept, runtime  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
@pytest.mark.parametrize('action', ['reject', 'conflict', 'stop', 'approve', 'quality', 'materials', 'joint'])
async def test_rework_requires_actual_edit_and_manual_regeneration(runtime, monkeypatch, action, image_storage, tmp_path):
    joint = action == 'joint'
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.capability_profile = {'tool_calling': {'declaration': 'supported'}}
        db.add(ModelSettings(tenant_id="default", id=1, default_text_model_id=model.id, default_check_model_id=model.id))
    client, url, doc = runtime.client, runtime.url, runtime.document
    target_id = 'v' if joint else 'm'
    check_id = runtime.model_id
    if joint:
        if not shutil.which('ffmpeg') or not shutil.which('ffprobe'):
            pytest.skip('ffmpeg and ffprobe required')
        check_id = 'vision'
        async with runtime.sessions.begin() as db:
            for key, provider in [('video', 'volcengine'), ('vision', 'aliyun_bailian')]:
                db.add(Provider(tenant_id="default", id=key, provider_key=provider, name=key, api_key='test', base_url=f'https://{key}.test/v1'))
            await db.flush()
            db.add(Model(id='video', name='doubao-seedance', provider_id='video', category='video'))
            db.add(Model(id='vision', name='qwen3-vl-plus', provider_id='vision', category='text'))
        doc['cards'][0] = {'id': target_id, 'type': 'model.video', 'model_id': 'video', 'config': {'ratio': '16:9', 'seconds': 5},
            'prompt': {'segments': [{'id': 'body', 'kind': 'text', 'text': '右手持伞'}]}}
        file = tmp_path / 'output.mp4'
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x64:r=10:d=3',
                        '-c:v', 'libx264', str(file)], check=True)
        clock = [utcnow()]
        monkeypatch.setattr('app.task_worker.utcnow', lambda: clock[0])
        monkeypatch.setattr('app.services.task_service.utcnow', lambda: clock[0])
    standard = {'id': 'hand', 'content': '右手持伞', 'stage': 'post'}
    doc['cards'].append({'id': 'check', 'type': 'review.check', 'check_model_id': check_id, 'acceptance_requirements': [standard]})
    connect_check(doc, target_id)
    pair = action in ('materials', 'joint')
    if pair:
        doc['cards'].append({**doc['cards'][0], 'id': 'other',
            'prompt': {'segments': [{'id': 'other', 'kind': 'text', 'text': '前段'}]}})
        connect_check(doc, 'other', edge_id='other')
    if action == 'materials':
        standard['document'] = {'segments': [
            *[{'kind': 'reference', 'id': key, 'source': {'canvas_id': runtime.canvas_id, 'card_id': key,
                'position': 0, 'port_id': 'text'}} for key in ['other', target_id]],
            {'id': 'question', 'kind': 'text', 'text': standard['content']}]}
    await save_canvas(client, url, doc, 1)
    checks = url + '/checks/check'
    calls, generated, seen = [], [], []
    original = httpx.AsyncClient.send

    quality = action == 'quality'

    async def respond(http, request, **kwargs):
        if joint and request.url.host == 'video.test':
            if request.method == 'POST':
                prompt = request.content.decode()
                if '前段' not in prompt:
                    generated.append(prompt)
                return httpx.Response(200, request=request, json={'id': 'remote'})
            return httpx.Response(200, request=request, json={'status': 'succeeded', 'content': {'video_url': 'https://media.test/out.mp4'}})
        if joint and request.url.host == 'media.test':
            return httpx.Response(200, request=request, content=file.read_bytes(), headers={'Content-Type': 'video/mp4'})
        if joint and request.url.host == 'vision.test':
            calls.append(json.loads(request.content)['messages'])
            result = {'outcome': 'nonconforming', 'message': '中途换手', 'suggestion': '保持右手',
                      'left': {'description': '前段右手', 'start_ms': 2000, 'end_ms': 3000},
                      'right': {'description': '换到左手', 'start_ms': 0, 'end_ms': 600}}
            return httpx.Response(200, request=request, json={'choices': [{'index': 0, 'finish_reason': 'stop',
                'message': {'role': 'assistant', 'content': json.dumps(result)}}]})
        if request.url.host != 'frozen.test':
            return await original(http, request, **kwargs)
        body = json.loads(request.content)
        seen.append(json.dumps(body['messages'], ensure_ascii=False))
        count = sum(row['role'] == 'tool' for row in body['messages'])
        message = {'role': 'assistant', 'content': '请核对差异'}
        if count < 2:
            name = 'preview_canvas_changes' if count else 'read_canvas'
            change = {'card_id': target_id, 'target': {'kind': 'model_prompt_segment', 'segment_id': 'body'}, 'text': '保持右手持伞'}
            args = {'groups': [{'title': '固定右手', 'changes': [{'kind': 'edit_field', 'change': change}]}]} if count else {}
            message['tool_calls'] = [{'id': name, 'type': 'function', 'function': {'name': name, 'arguments': json.dumps(args)}}]
        return httpx.Response(200, request=request, json={'id': 'answer', 'object': 'chat.completion',
            'created': 1, 'model': body['model'], 'choices': [{'index': 0, 'message': message,
            'finish_reason': 'tool_calls' if count < 2 else 'stop'}]})

    class Response:
        def __init__(self, **_params):
            pass

        async def astream(self, messages):
            if messages[0].content == '前段':
                yield SimpleNamespace(content='前段右手')
                return
            generated.append(messages[0].content)
            yield SimpleNamespace(content='换到左手' if len(generated) == 1 else '仍然换到左手')

        async def ainvoke(self, messages):
            data = json.loads(messages[1].content)
            calls.append(data)
            evidence = {'evidence': [{'token': row['token'], 'description': row['text']} for row in data['materials']]} if 'materials' in data else {
                'submitted_excerpt': data['output_text']}
            results = [{'item_id': row['item_id'], 'outcome': 'nonconforming', 'message': '中途换手',
                        **evidence, 'suggestion': '保持右手'} for row in data['requirements']]
            return SimpleNamespace(content=json.dumps({'results': results}))

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    if not joint:
        monkeypatch.setattr('app.task_worker.build_langchain_chat', Response)
    transport = httpx.AsyncClient()
    worker = TaskWorker(runtime.sessions, client=transport)

    async def tick():
        for _ in range(2 if joint else 1):
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            if joint:
                clock[0] += timedelta(seconds=10)

    async def get(path):
        res = await client.get(path)
        assert res.is_success, res.text
        return res.json()['data']

    async def produce(request_id):
        if not joint:
            return await accept(runtime, request_id)
        plan = (await client.post(url + '/precheck', json={'card_id': target_id})).raise_for_status().json()['data']
        (await client.post(url + '/runs', json={'request_id': request_id, 'preview_token': plan['preview_token']})).raise_for_status()

    try:
        await produce('first')
        await tick()
        old, = await get(checks + '/products')
        path = checks + f"/products/{old['run_id']}/{old['node_id']}/0"
        if pair:
            plan = (await client.post(url + '/precheck', json={'card_id': 'other'})).raise_for_status().json()['data']
            (await client.post(url + '/runs', json={'request_id': 'other', 'preview_token': plan['preview_token']})).raise_for_status()
            await tick()
            other = next(row for row in await get(checks + '/products') if row['source']['card_id'] == 'other')
        if action == 'joint':
            request = {'products': [{k: row[k] for k in ('run_id', 'node_id', 'position')} for row in (other, old)]}
            plan = (await client.post(checks + '/joint/preview', json=request)).raise_for_status().json()['data']
            response = await client.post(checks + '/joint/runs', json={'request_id': 'joint', **request, 'basis_hash': plan['basis_hash'], 'expected_calls': 1})
        elif action == 'materials':
            row, = [row for row in await get(checks + '/batch?stage=post') if row.get('materials')]
            response = await client.post(checks + '/batch/runs', json={'request_id': 'batch', 'stage': 'post', 'keys': [row['key']], 'expected_calls': 1})
        else:
            plan = await get(path + ('?quality=consistency' if quality else ''))
            response = await client.post(path + '/runs', json={'request_id': 'product', 'expected_revision': plan['revision'],
                'basis_hash': plan['basis']['basis_hash'], 'expected_calls': 1, **({'quality': 'consistency'} if quality else {})})
        assert response.is_success, response.text
        await tick()
        report, = await get(checks + '/reports')
        assert report['results'], report['executions']
        finding, = report['results']
        assert finding['outcome'] == ('risk' if quality else 'nonconforming')
        issue = {'report_id': report['id'], 'item_id': finding['item_id']}
        current = await get(url)
        turn = await observe_canvas_turn(client, url, json={'request_id': 'repair', 'text': '修改所选生成卡以处理验收问题，核对原证据并提交可预览的修改建议。',
            'context': {'draft': current['document'], 'revision': current['revision'], 'scope': 'selection',
                        'card_ids': [target_id], 'check_issue': issue}})
        assert turn.detail.get('proposal'), turn.detail
        assert '中途换手' in seen[-1] and '换到左手' in seen[-1]
        pending, = (await get(checks + '/reports'))[0]['repairs']
        assert pending['state'] == 'pending' and pending['turn_id'] == 'repair'
        assert '保持右手持伞' in str(pending)
        if action == 'stop':
            stopped = await client.post(canvas_chat_action_url(url, '/turns/repair/stop/snapshot'))
            assert stopped.is_success, stopped.text
        if action == 'conflict':
            doc['cards'][0]['prompt']['segments'][0]['text'] = '手动调整'
            await save_canvas(client, url, doc, current['revision'])
        decision = await client.post(canvas_chat_action_url(url, '/proposals/repair'), json={
            'action': 'reject' if action == 'reject' else 'approve', 'expected_revision': current['revision']})
        assert decision.is_success or action in ('conflict', 'stop') and decision.status_code == 409, decision.text
        await tick()
        decision_state = {'reject': 'rejected', 'conflict': 'conflict', 'stop': 'superseded'}.get(action, 'applied')
        assert len(generated) == len(calls) == 1
        updated, = await get(checks + '/reports')
        link, = updated['repairs']
        assert link['state'] == decision_state
        assert not link.get('review_ids')
        endpoint = checks + '/reports/' + report['id'] + '/repairs/' + link['id'] + '/review'
        def selected(product):
            return {**{key: product[key] for key in ('run_id', 'node_id', 'position')},
                    'request_id': 'rework', 'expected_calls': 1, 'check_model_id': check_id}
        assert (await client.post(endpoint, json=selected(old))).status_code == 422
        if decision_state != 'applied':
            return
        await produce('second')
        await tick()
        new = next(row for row in await get(checks + '/products') if row['run_id'] != old['run_id'] and row['source']['card_id'] == target_id)
        assert len(generated) == 2 and '保持右手持伞' in generated[-1]
        assert not (await get(checks + '/reports'))[0]['repairs'][0]['review_ids']
        body = selected(new)
        if action == 'joint':
            assert (await client.post(endpoint, json={**body, 'joint_side': 'left'})).status_code == 422
            body['joint_side'] = 'right'
        bypass = endpoint.replace('/checks/check/', '/checks/m/')
        assert (await client.post(bypass, json=body)).status_code in (404, 422)
        current = await get(url)
        draft = current['document']
        draft['cards'].append({'type': 'review.check', 'check_model_id': check_id, 'id': 'replacement'})
        await save_canvas(client, url, draft, current['revision'])
        endpoint = endpoint.replace('/checks/check/', '/checks/replacement/')
        assert (await client.post(endpoint, json=body)).status_code == 409
        draft['cards'] = [card for card in draft['cards'] if card['id'] != 'check']
        for edge in draft['edges']:
            edge['target_card'] = 'replacement'
        draft['input_order']['replacement'] = draft['input_order'].pop('check')
        await save_canvas(client, url, draft, current['revision'] + 1)
        response = await client.post(endpoint, json=body)
        assert response.is_success, response.text
        await tick()
        replay = (await client.post(endpoint, json=body)).raise_for_status().json()['data']
        assert replay['id'] == response.json()['data']['id']
        assert (await client.post(endpoint, json=selected(old))).status_code == 409
        latest, original_report = await get(url + '/checks/replacement/reports')
        assert latest['repair_id'] == link['id'] and latest['check_card_id'] == 'replacement'
        assert original_report['repairs'][0]['review_ids'] == [latest['id']]
        assert latest['results'][0]['outcome'] == ('risk' if quality else 'nonconforming')
        if pair:
            name = 'joint_products' if action == 'joint' else 'materials'
            assert latest[name][0] == report[name][0]
            assert latest[name][1]['result_set_id'] == new['result_set_id']
            if joint:
                assert latest[name][1]['file_id'] == new['file_id']
            else:
                assert latest[name][1]['text'] == '仍然换到左手'
                assert '前段右手' in str(calls[-1]) and '仍然换到左手' in str(calls[-1])
            assert original_report[name] == report[name] and len(calls) == 2
            plan = (await client.post(url + '/precheck', json={'card_id': 'other'})).raise_for_status().json()['data']
            (await client.post(url + '/runs', json={'request_id': 'third', 'preview_token': plan['preview_token']})).raise_for_status()
            await tick()
            body['request_id'] = 'changed'
            blocked = await client.post(endpoint, json=body)
            assert blocked.status_code == 409, blocked.text
            detail = blocked.json()['detail']
            assert detail['code'] == 'CHECK_REPAIR_BASIS_CHANGED'
            assert len(detail['target']['combination']) == 2
            assert len(calls) == 2
            body['confirmed_basis'] = detail['target']['basis_hash']
            changed = await client.post(endpoint, json=body)
            assert changed.is_success, changed.text
            await tick()
            fresh, _, prior = await get(url + '/checks/replacement/reports')
            assert fresh[name][0]['result_set_id'] != report[name][0]['result_set_id']
            assert fresh[name][1]['result_set_id'] == new['result_set_id']
            assert not fresh.get('repair_id') and len(calls) == 3
            assert prior['repairs'][0]['review_ids'] == [latest['id']]
            current = await get(url)
            draft = current['document']
            draft['edges'] = [edge for edge in draft['edges'] if edge['source_card'] != 'other']
            draft['input_order']['replacement']['check_basis'].remove('other')
            await save_canvas(client, url, draft, current['revision'])
            missing = await client.post(endpoint, json={**body, 'request_id': 'missing'})
            assert missing.status_code == 409 and 'other' in missing.json()['detail']['message']
            assert {entry['id'] for entry in await get(url + '/checks/replacement/reports')} <= {
                latest['id'], fresh['id'], prior['id']}
            await tick()
            assert len(calls) == 3
            return
        assert latest['product']['run_id'] == new['run_id']
        assert latest['results'][0]['submitted_excerpt'] == '仍然换到左手'
        assert original_report['results'][0]['submitted_excerpt'] == '换到左手'
        assert len(calls) == 2 and ('中途换手' if quality else '右手持伞') in str(calls[-1]['requirements'])
        assert len(generated) == 2
    finally:
        worker.text_pool.shutdown(wait=False)
        await transport.aclose()
