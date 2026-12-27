"""从单个生成输入、四份实际产物和独立图片逐份验收。"""
import asyncio
import base64
import json

import httpx
import pytest

from app.models.llm import Model, Provider
from app.task_worker import TaskWorker
from tests.test_generation_canvas_check_reference_media import solid_png
from tests.test_generation_canvas_checks import connect_check, save_canvas
from tests.test_generation_canvas_images import accept, image_card, image_storage  # noqa: F401
from tests.test_generation_canvas_runs import runtime  # noqa: F401


@pytest.mark.asyncio
async def test_batch_check_counts_one_input_four_outputs_and_one_import(runtime, image_storage):
    client, url, document = runtime.client, runtime.url, runtime.document
    await image_card(runtime, count=4)
    async with runtime.sessions.begin() as db:
        db.add(Provider(tenant_id="default", id='vision', provider_key='aliyun_bailian', name='aliyun_bailian', api_key='test',
                        base_url='https://vision.test/compatible-mode/v1'))
        await db.flush()
        db.add(Model(id='view', name='qwen3-vl-plus', provider_id='vision', category='text'))
    await accept(runtime)
    images = [solid_png((i, 0, 0)) for i in (40, 80, 120, 160)]
    calls = []
    truncate = None

    def provider(request):
        if request.url.host != 'vision.test':
            return httpx.Response(200, json={'data': [{'b64_json': base64.b64encode(raw).decode()} for raw in images]})
        content = json.loads(request.content)['messages'][1]['content']
        calls.append(base64.b64decode(content[1]['image_url']['url'].split(',')[1]))
        item, = json.loads(content[0]['text'])['requirements']
        assert '画面为红色' in item['text']
        finish = 'length' if calls[-1] == truncate else 'stop'
        answer = {'item_id': item['item_id'], 'outcome': 'conforming', 'message': '可见红色', 'visible_evidence': '画面左上方为红色'}
        return httpx.Response(200, json={'choices': [{'index': 0, 'finish_reason': finish, 'message': {
            'role': 'assistant', 'content': json.dumps({'results': [answer]})}}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            async def advance():
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
            await advance()
            node = (await client.get(url + '/runtime')).json()['data']['runs'][0]['nodes'][0]
            assert len(node['outputs']) == 4, node
            document['cards'].extend([
                {'id': 'asset', 'type': 'content.image', 'file_id': node['outputs'][1]['file_id']},
                {'id': 'empty', 'type': 'content.text', 'text': ' '},
                {'id': 'check', 'type': 'review.check', 'check_model_id': 'view',
                 'acceptance_requirements': [{'id': 'red', 'content': '画面为红色'}]},
            ])
            document.update(edges=[], input_order={})
            for card_id in ('image', 'asset', 'empty'):
                connect_check(document, card_id, edge_id=card_id)
            await save_canvas(client, url, document, 2)
            checks = url + '/checks/check'
            batch = checks + '/batch'
            inputs = (await client.get(batch + '&stage=pre')).raise_for_status().json()['data']
            assert [row['target_card_id'] for row in inputs] == ['image']
            assert inputs[0]['basis']['input']['text'] == 'Frozen prompt'
            outputs = (await client.get(batch + '&stage=post')).raise_for_status().json()['data']
            assert len(outputs) == 6 and all(row['current'] for row in outputs)
            assert '为空' in outputs[-1]['reason']
            assert not calls and not (await client.get(checks + '/reports')).json()['data']
            selected = [row['key'] for row in outputs if not row.get('reason')]
            assert len(selected) == 5
            body = {'stage': 'post', 'keys': selected, 'expected_calls': 5}
            invalid = await client.post(batch + '/runs', json={'request_id': 'duplicate', **body, 'keys': selected + [selected[0]]})
            assert invalid.status_code == 422
            body['request_id'] = 'one-confirmation'
            wrong = await client.post(batch + '/runs', json={**body, 'expected_calls': 4})
            assert wrong.status_code == 409
            admitted = (await client.post(batch + '/runs', json=body)).raise_for_status().json()['data']
            replay = (await client.post(batch + '/runs', json=body)).raise_for_status().json()['data']
            assert [row['id'] for row in replay] == [row['id'] for row in admitted]
            changed = await client.post(batch + '/runs', json={**body, 'keys': selected[::-1]})
            assert changed.status_code == 409
            body.pop('request_id')
            assert [row['product']['position'] for row in admitted[:4]] == [0, 1, 2, 3]
            assert admitted[4]['content']['card_id'] == 'asset'
            for _ in range(5):
                await advance()
            assert sorted(calls) == sorted([*images, images[1]])
            reports = (await client.get(checks + '/reports')).json()['data']
            assert len(reports) == 5
            for row in reports:
                assert row['results'][0]['observed_media'][0]['file_id'] == (row.get('product') or row['content'])['file_id']
            single = {'request_id': 'single', **body, 'keys': [selected[2]], 'expected_calls': 1}
            report, = (await client.post(batch + '/runs', json=single)).raise_for_status().json()['data']
            assert report['product']['position'] == 2
            await advance()
            assert len(calls) == 6 and calls[-1] == images[2]
            pre = {'request_id': 'pre', 'stage': 'pre', 'keys': [inputs[0]['key']], 'expected_calls': inputs[0]['estimated_calls']}
            input_report, = (await client.post(batch + '/runs', json=pre)).raise_for_status().json()['data']
            assert not input_report.get('product') and input_report['basis']['target_card_id'] == 'image'
            (await client.post(checks + f"/reports/{input_report['id']}/cancel")).raise_for_status()
            pair = {'request_id': 'pair', **body, 'keys': selected[:2], 'expected_calls': 2}
            first, second = (await client.post(batch + '/runs', json=pair)).raise_for_status().json()['data']
            (await client.post(checks + f"/reports/{first['id']}/cancel")).raise_for_status()
            await advance()
            by_id = {row['id']: row for row in (await client.get(checks + '/reports')).json()['data']}
            single_report = by_id[report['id']]
            assert single_report['product']['file_id'] == node['outputs'][2]['file_id']
            assert single_report['results'][0]['outcome'] == 'conforming'
            assert by_id[first['id']]['executions'][0]['status'] == 'cancelled'
            assert by_id[second['id']]['executions'][0]['status'] == 'succeeded'
            assert len(calls) == 7 and calls[-1] == images[1]

            # 完整 JSON 也不能覆盖截断回执，另一份独立报告仍可用。
            truncate = images[0]
            accepted = (await client.post(batch + '/runs', json={
                **pair, 'request_id': 'truncated'})).raise_for_status().json()['data']
            await advance()
            await advance()
            assert sorted(calls[7:]) == sorted(images[:2])
            history = (await client.get(checks + '/reports')).raise_for_status().json()['data']
            by_id = {entry['id']: entry for entry in history}
            failed, usable = [by_id[entry['id']] for entry in accepted]
            assert failed['executions'][0]['status'] == 'failed' and not failed['results']
            assert usable['executions'][0]['status'] == 'succeeded'
            result, = usable['results']
            assert result['outcome'] == 'conforming' and result['boundary']
            assert result['observed_media'][0]['file_id'] == usable['product']['file_id']

            # 按位置跟随重新生成，旧预览须重新确认，受理后的记录不被新结果改写。
            candidate = (await client.get(url + '/cards/check/outputs')).json()['data']['candidates'][1]
            assert candidate['source']['card_id'] == 'image' and candidate['source']['position'] == 1
            requirement = document['cards'][-1]['acceptance_requirements'][0]
            requirement.update(content='@图片2 画面为红色', document={'segments': [
                {'kind': 'reference', 'id': 'chosen', 'source': candidate['source']},
                {'kind': 'text', 'id': 'words', 'text': ' 画面为红色'},
            ]})
            await save_canvas(client, url, document, 3)
            old_rows = (await client.get(batch + '&stage=post')).raise_for_status().json()['data']
            old, = [row for row in old_rows if not row.get('reason')]
            images[1] = solid_png((90, 10, 10))
            await accept(runtime, 'regenerate')
            await advance()
            versions = (await client.get(batch + '&stage=post')).raise_for_status().json()['data']
            available = [row for row in versions if not row.get('reason')]
            row, = available
            assert row['current'] and row['product']['position'] == 1 and row['target_card_id'] == 'image'
            chosen = {'request_id': row['key'], **body, 'keys': [row['key']], 'expected_calls': 1}
            assert (await client.post(batch + '/runs', json={**chosen, 'keys': [old['key']]})).status_code == 409
            assert len(calls) == 9
            report, = (await client.post(batch + '/runs', json=chosen)).raise_for_status().json()['data']
            assert report['product']['file_id'] == row['product']['file_id']
            await advance()
            assert calls[9:] == [images[1]]

        finally:
            worker.text_pool.shutdown(wait=False)
