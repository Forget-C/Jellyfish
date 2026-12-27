"""固定接缝双方的历史版本，真实 Worker 核验顺序、证据与调用。"""
import asyncio
import base64
import json
import shutil
import subprocess
from datetime import timedelta

import httpx
import pytest

from app.models.llm import Model, ModelSettings, Provider
from app.services.task_service import utcnow
from app.task_worker import TaskWorker
from tests.chat_events import canvas_chat_url, observe_canvas_turn, wait_for_chat_event
from tests.test_generation_canvas_checks import save_canvas
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from tests.test_generation_canvas_runs import runtime  # noqa: F401


@pytest.mark.asyncio
async def test_joint_check_pins_both_sides(runtime, image_storage, tmp_path, monkeypatch):
    if not shutil.which('ffmpeg') or not shutil.which('ffprobe'):
        pytest.skip('ffmpeg and ffprobe required')
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.category, model.name, model.params = 'video', 'doubao-seedance', {}
        (await db.get(Provider, runtime.provider_id)).provider_key = 'volcengine'
        db.add(Provider(tenant_id='default', id='vl', provider_key='aliyun_bailian', name='aliyun_bailian', api_key='test',
                        base_url='https://vision.test/compatible-mode/v1'))
        await db.flush()
        db.add(Model(id='joint', name='qwen3-vl-plus', provider_id='vl', category='text'))
        db.add(Model(id='frames', name='qwen3-vl-flash', provider_id='vl', category='text'))
    client, url, document = runtime.client, runtime.url, runtime.document
    document['cards'] = [
        {'id': 'shot', 'type': 'direction.shot', 'productions': [
            {'model_card_id': 'b', 'role': 'segment'}, {'model_card_id': 'alt', 'role': 'alternative'},
            {'model_card_id': 'a', 'role': 'segment'}]},
        *[{'id': key, 'type': 'model.video', 'model_id': runtime.model_id, 'config': {'ratio': '16:9', 'seconds': 5},
           'prompt': {'segments': [{'id': 'p', 'kind': 'text', 'text': key}]}} for key in ('a', 'b', 'alt')],
        {'id': 'review', 'type': 'review.check', 'check_model_id': 'joint'},
        {'id': 'single', 'type': 'review.check', 'check_model_id': 'joint'},
    ]
    document['edges'] = [{'id': key, 'source_card': origin, 'source_port': 'check_basis', 'target_card': target,
                          'target_port': 'check_basis'} for key, origin, target in (
        ('alt', 'alt', 'review'), ('a', 'a', 'review'), ('b', 'b', 'review'), ('only', 'a', 'single'))]
    document['input_order'] = {'review': {'check_basis': ['alt', 'a', 'b']}, 'single': {'check_basis': ['only']}}
    await save_canvas(client, url, document, 1)
    calls, clips, pairs = [], [], []
    for color in ('red', 'blue', 'green', 'white'):
        file = tmp_path / f'{color}.mp4'
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', f'color={color}:s=64x64:r=10:d=3',
                        '-c:v', 'libx264', str(file)], check=True)
        clips.append(file.read_bytes())
    def provider(request):
        if request.url.host == 'vision.test':
            context, left, right = json.loads(request.content)['messages'][1]['content']
            calls.append(json.loads(context['text']))
            if left['type'] == 'image_url':
                return httpx.Response(200, json={'choices': [{'index': 0, 'finish_reason': 'stop',
                    'message': {'role': 'assistant', 'content': json.dumps({'outcome': 'conforming', 'message': '动作一致',
                        'left': {'description': '左手'}, 'right': {'description': '左手'}, 'suggestion': '复核过程'})}}]})
            colors = []
            for block in (left, right):
                video = base64.b64decode(block['video_url']['url'].split(',')[1])
                rgb = subprocess.check_output(['ffmpeg', '-v', 'error', '-i', 'pipe:0', '-frames:v', '1', '-f',
                                               'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], input=video)
                colors.append(3 if min(rgb[:3]) > 200 else max(range(3), key=rgb.__getitem__))
            pairs.append(tuple(colors))
            reply = {'outcome': 'nonconforming', 'message': '接缝换手', 'suggestion': '统一持物手',
                     'left': {'description': '左手', 'start_ms': 2000, 'end_ms': 3000},
                     'right': {'description': '右手', 'start_ms': 0, 'end_ms': 600}}
            if colors == [1, 2] and len(pairs) > 6:
                reply['right'] = None
            if len(calls) == 2:
                reply['left']['end_ms'] = 2500
                reply['right'].update(start_ms=500, end_ms=1000)
            return httpx.Response(200, json={'choices': [{'index': 0, 'finish_reason': 'stop',
                'message': {'role': 'assistant', 'content': json.dumps(reply)}}]})
        if request.method == 'POST':
            return httpx.Response(200, json={'id': 'remote'})
        if request.url.host == 'media.test':
            return httpx.Response(200, content=clips.pop(0), headers={'Content-Type': 'video/mp4'})
        return httpx.Response(200, json={'status': 'succeeded', 'content': {'video_url': 'https://media.test/out.mp4'}})
    clock = [utcnow()]
    monkeypatch.setattr('app.task_worker.utcnow', lambda: clock[0])
    monkeypatch.setattr('app.services.task_service.utcnow', lambda: clock[0])
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        async def advance():
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            clock[0] += timedelta(seconds=10)
        try:
            versions = []
            for index, target in enumerate(('alt', 'b', 'a')):
                preview = (await client.post(url + '/precheck', json={'card_id': target})).json()['data']
                received = await client.post(url + '/runs', json={'request_id': str(index), 'preview_token': preview['preview_token']})
                assert received.is_success, received.text
                versions.append(received.json()['data']['run_id'])
                await advance()
                await advance()
            endpoint = url + '/checks/review/joint'
            assert (await client.get(url + '/checks/a/joint')).status_code == 422
            response = await client.get(endpoint)
            assert response.is_success, response.text
            choices = response.json()['data']
            assert choices['segment_order'] == ['b', 'a']
            old, other, current = sorted(choices['products'], key=lambda row: versions.index(row['run_id']))
            assert current['source']['card_id'] == 'a' and old['source']['card_id'] == 'alt'
            selected = [{key: product[key] for key in ('run_id', 'node_id', 'position')} for product in (old, other)]
            request = {'products': selected, 'check_model_id': 'joint'}
            limited = url + '/checks/single/joint'
            available = (await client.get(limited)).raise_for_status().json()['data']
            assert {item['source']['card_id'] for item in available['products']} == {'a'}
            assert not available['segment_order']
            assert (await client.post(limited + '/preview', json=request)).status_code == 422
            preview = await client.post(endpoint + '/preview', json=request)
            assert preview.is_success, preview.text
            plan = preview.json()['data']
            assert plan['estimated_calls'] == 1 and not calls and plan['method'] == 'sequence'
            # 历史节点仍存在，但对象存储中的第二份文件已不可读。
            key = list(image_storage)[1]
            missing = image_storage.pop(key)
            remaining = (await client.get(endpoint)).json()['data']
            assert {row['run_id'] for row in remaining['products']} == {versions[0], versions[2]}
            assert remaining['segment_order'] == []
            blocked = (await client.post(endpoint + '/preview', json=request)).json()['data']
            assert blocked['estimated_calls'] == 0 and '2' in blocked['reason']
            image_storage[key] = missing
            assert (await client.post(endpoint + '/runs', json={**request, 'request_id': 'incomplete'})).status_code == 422
            approved = {'request_id': 'joint', **request, 'basis_hash': plan['basis_hash'], 'expected_calls': 1}
            assert (await client.post(endpoint + '/runs', json={**approved, 'products': selected[::-1]})).status_code == 409
            assert (await client.post(endpoint + '/runs', json={**approved, 'expected_calls': 2})).status_code == 409
            assert (await client.post(endpoint + '/runs', json={**approved, 'check_model_id': 'frames'})).status_code == 409
            assert not calls and (await client.get(url + '/checks/review/reports')).json()['data'] == []
            assert (await client.post(endpoint + '/preview', json={**request, 'products': [selected[0]] * 2})).status_code == 422
            assert (await client.post(limited + '/runs', json=approved)).status_code == 422
            response = await client.post(endpoint + '/runs', json=approved)
            assert response.is_success, response.text
            await advance()
            report, = (await client.get(url + '/checks/review/reports')).json()['data']
            assert report['id'] == response.json()['data']['id'] and len(calls) == 1
            assert report['joint_products'] == [old, other]
            result, = report['results']
            assert result['outcome'] == 'nonconforming'
            left, right = result['observed_media']
            assert left['file_id'] == old['file_id'] and left['evidence_range']['start_ms'] == 2000
            assert right['file_id'] == other['file_id'] and right['evidence_range']['end_ms'] == 600
            assert 'base64' not in str(report)
            assert (await client.get(url + '/checks/b/reports')).json()['data'] == [report]
            for model_id, method in [('joint', 'sequence'), ('frames', 'frames')]:
                document['cards'][-2]['check_model_id'] = model_id
                await save_canvas(client, url, document, (await client.get(url)).json()['data']['revision'])
                selected_model = {**request, 'check_model_id': model_id}
                plan = (await client.post(endpoint + '/preview', json=selected_model)).json()['data']
                assert plan['method'] == method
                response = await client.post(endpoint + '/runs', json={'request_id': f'method-{model_id}', **selected_model, 'expected_calls': 1,
                    'basis_hash': plan['basis_hash']})
                assert response.is_success, response.text
                await advance()
                latest = (await client.get(url + '/checks/review/reports')).json()['data'][0]
                finding, = latest['results']
                assert finding['outcome'] == 'indeterminate'
                if method == 'frames':
                    assert [side['frame_at_ms'] for side in finding['observed_media']] == [2900, 0]
                else:
                    assert not finding['observed_media']

            assert 'recheck_item_ids' not in report
            clarification = {'request_id': 'recheck', 'item_id': 'joint:0', 'clarification': '核对持物手'}
            review = await client.post(url + f"/checks/review/reports/{report['id']}/recheck", json=clarification)
            assert review.status_code == 404 and len(calls) == 3
            document['cards'][-2]['check_model_id'] = 'joint'
            await save_canvas(client, url, document, (await client.get(url)).json()['data']['revision'])
            triple = {**request, 'products': [*selected, {key: current[key] for key in selected[0]}]}
            plan = (await client.post(endpoint + '/preview', json=triple)).raise_for_status().json()['data']
            assert plan['estimated_calls'] == 2
            accepted = await client.post(endpoint + '/runs', json={'request_id': 'triple', **triple, 'basis_hash': plan['basis_hash'], 'expected_calls': 2})
            accepted.raise_for_status()
            await advance()
            await advance()
            reports = (await client.get(url + '/checks/review/reports')).json()['data']
            triple_report, = [entry for entry in reports if entry['id'] == accepted.json()['data']['id']]
            assert triple_report['joint_products'] == [old, other, current]
            assert {tuple(side['file_id'] for side in result['observed_media']) for result in triple_report['results']} == {
                (old['file_id'], other['file_id']), (other['file_id'], current['file_id'])}
            async with runtime.sessions.begin() as db:
                assistant = await db.get(Model, 'joint')
                assistant.capability_profile = {'tool_calling': {'declaration': 'supported'}}
                db.add(ModelSettings(tenant_id='default', id=1, default_text_model_id='joint', default_check_model_id='joint'))
            original_send = httpx.AsyncClient.send

            arguments = {'card_id': 'review', 'joint': True, 'materials': [
                {key: product[key] for key in ('run_id', 'node_id', 'position')} for product in (current, other)]}

            async def reply(http, request, **kwargs):
                if request.url.host != 'vision.test':
                    return await original_send(http, request, **kwargs)
                message = {'role': 'assistant', 'tool_calls': [{'id': 'order', 'type': 'function',
                    'function': {'name': 'request_canvas_check', 'arguments': json.dumps(arguments)}}]}
                return httpx.Response(200, request=request, json={'id': 'proposal', 'object': 'chat.completion',
                    'created': 1, 'model': 'qwen3-vl-plus', 'choices': [{'index': 0, 'finish_reason': 'tool_calls', 'message': message}]})

            session = canvas_chat_url(url)
            with monkeypatch.context() as chat:
                chat.setattr(httpx.AsyncClient, 'send', reply)
                saved = (await client.get(url)).json()['data']
                proposal = await observe_canvas_turn(client, url, json={'request_id': 'order', 'text': '按 a 然后 b 的顺序衔接检查',
                    'context': {'draft': saved['document'], 'revision': saved['revision'], 'scope': 'canvas'}})
                assert proposal.event['type'] == 'question.asked', proposal.detail
                question = proposal.detail['question']
                assert question['text'].index(versions[2]) < question['text'].index(versions[1])
                assert versions[0] not in question['text']
                answered = await client.post(session + '/turns/order/answer', json={
                    'question_id': question['id'], 'answer': '确认衔接检查'})
                assert answered.is_success, answered.text
                done = await wait_for_chat_event(client, session, 'order', 'turn.completed', 'turn.interrupted')
                assert done['type'] == 'turn.completed', done
            queued = (await client.get(url + '/checks/review/reports')).json()['data'][0]
            assert queued['joint_products'] == [current, other] and queued['id'] in done['detail']['reply']
            assert len(calls) == 5

            # 调整制作不改历史证据。转走后不再用旧片段或备选补齐。
            revision = saved['revision']
            document['cards'][0]['productions'].reverse()
            saved = (await save_canvas(client, url, document, revision))['data']
            assert (await client.get(endpoint)).json()['data']['segment_order'] == ['a', 'b']
            moved = document['cards'][0]['productions'].pop()
            document['cards'].append({'id': 'second', 'type': 'direction.shot', 'productions': [moved]})
            saved = (await save_canvas(client, url, document, saved['revision']))['data']
            assert (await client.get(endpoint)).json()['data']['segment_order'] == []
            document['cards'][0]['productions'].clear()
            await save_canvas(client, url, document, saved['revision'])
            unlinked = (await client.get(endpoint)).json()['data']
            assert unlinked['segment_order'] == []
            assert {row['run_id'] for row in unlinked['products']} == set(versions)
            assert len(calls) == 5
            # 再生成后，按旧顺序提交的预览和受理都不能沿用已替换的版本。
            preview = (await client.post(url + '/precheck', json={'card_id': 'alt'})).json()['data']
            (await client.post(url + '/runs', json={'request_id': 'again', 'preview_token': preview['preview_token']})).raise_for_status()
            await advance()
            await advance()
            assert (await client.post(endpoint + '/preview', json=request)).status_code == 409
            assert (await client.post(endpoint + '/runs', json={**approved, 'request_id': 'old'})).status_code == 409
            saved = (await client.get(url)).json()['data']
            with monkeypatch.context() as chat:
                chat.setattr(httpx.AsyncClient, 'send', reply)
                arguments['materials'] = selected
                denied = await observe_canvas_turn(client, url, json={'request_id': 'stale', 'text': '检查两段视频的衔接',
                    'context': {'draft': saved['document'], 'revision': saved['revision'], 'scope': 'canvas'}})
                assert denied.event['type'] == 'turn.completed' and '视频已更新' in denied.detail['reply'], denied.detail
            assert (await client.get(url + '/checks/review/reports')).json()['data'][0]['id'] == queued['id']
            document['cards'].extend([{'id': 'clip', 'type': 'content.video', 'file_id': old['file_id']},
                                      {'id': 'note', 'type': 'content.text', 'text': '参考'}])
            for key in ('clip', 'note'):
                document['edges'].append({'id': key, 'source_card': key, 'source_port': 'check_basis',
                                          'target_card': 'review', 'target_port': 'check_basis'})
                document['input_order']['review']['check_basis'].append(key)
            await save_canvas(client, url, document, saved['revision'])
            choices = (await client.get(endpoint)).json()['data']['products']
            assert {row['source']['card_id'] for row in choices} == {'alt', 'a', 'b', 'clip'}
            ref = {'card_id': 'clip', 'file_id': old['file_id']}
            assert (await client.post(endpoint + '/preview', json={'products': [ref]})).status_code == 422
            invalid = {'products': [{**ref, 'card_id': 'note'}, selected[1]]}
            assert (await client.post(endpoint + '/preview', json=invalid)).status_code == 422
            mixed = {'products': [ref, selected[1]]}
            plan = (await client.post(endpoint + '/preview', json=mixed)).raise_for_status().json()['data']
            assert plan['estimated_calls'] == 1
            response = await client.post(endpoint + '/runs', json={**mixed, 'request_id': 'mixed',
                'basis_hash': plan['basis_hash'], 'expected_calls': 1})
            response.raise_for_status()
            await advance()
            latest = (await client.get(url + '/checks/review/reports')).json()['data'][0]
            first, second = latest['joint_products']
            assert first['source']['card_id'] == 'clip' and 'run_id' not in first
            assert [first['file_id'], second['file_id']] == [old['file_id'], other['file_id']]
            assert len(latest['results']) == 1
            assert pairs[:2] == [(0, 2), (0, 2)] and sorted(pairs[4:]) == [(0, 2), (1, 2)]
            assert sorted(pairs[2:4]) == [(0, 2), (2, 1)]
            # 备选 alt 已换为白片。仅确认原红片引用、蓝片和绿片。
            green = {key: current[key] for key in selected[0]}
            first_order = [ref, selected[1], green]
            second_order = [ref, green, selected[1]]
            before = len(pairs)
            history = []
            previous_hash = None
            for index, order in enumerate((first_order, second_order)):
                body = {'products': order, 'check_model_id': 'joint'}
                preview = (await client.post(endpoint + '/preview', json=body)).raise_for_status().json()['data']
                assert preview['estimated_calls'] == 2
                submission = {**body, 'request_id': f'ordered-{index}', 'expected_calls': 2}
                if history:
                    stale = await client.post(endpoint + '/runs', json={**submission, 'basis_hash': previous_hash})
                    assert stale.status_code == 409
                previous_hash = preview['basis_hash']
                accepted = (await client.post(endpoint + '/runs', json={**submission, 'basis_hash': previous_hash})).raise_for_status()
                await advance()
                await advance()
                reports = (await client.get(url + '/checks/review/reports')).raise_for_status().json()['data']
                current_report, = [row for row in reports if row['id'] == accepted.json()['data']['id']]
                history.append(current_report)
                expected = [first, other, current] if index == 0 else [first, current, other]
                assert current_report['joint_products'] == expected
                assert sorted(pairs[before:]) == ([(0, 2), (2, 1)] if index == 0 else [(0, 1), (1, 2)])
                before = len(pairs)
            assert history[0] in reports
            for entry in history:
                findings = {finding['item_id']: finding for finding in entry['results']}
                assert set(findings) == {'joint:0', 'joint:1'}
                for index in (0, 1):
                    finding = findings[f'joint:{index}']
                    expected = entry['joint_products'][index:index + 2]
                    if entry is history[1] and index == 1:
                        assert finding['outcome'] == 'indeterminate'
                        assert '后段开头' in finding['message']
                        expected = expected[:1]
                    else:
                        assert finding['outcome'] == 'nonconforming'
                    assert [row['file_id'] for row in finding['observed_media']] == [row['file_id'] for row in expected]
        finally:
            worker.text_pool.shutdown(wait=False)
