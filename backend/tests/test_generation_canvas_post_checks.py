"""Historical text inspection through public requests and the real Worker."""
from uuid import uuid4
from tests.canvas_urls import append_canvas_path
import asyncio
import json
from types import SimpleNamespace

import pytest

from app.task_worker import TaskWorker
from tests.test_generation_canvas_checks import connect_check, save_canvas, shot_binding
from tests.test_generation_canvas_runs import accept, runtime  # noqa: F401


@pytest.mark.asyncio
async def test_text_product_check_retains_original_basis_and_allows_partial(runtime, monkeypatch):
    client, url = runtime.client, runtime.url
    document = runtime.document
    document['cards'][0]['input_bindings'] = [shot_binding(document), shot_binding(document, 'fact')]
    document['cards'].extend([
        {'id': 'shot', 'type': 'direction.shot', 'visible_result': {'text': '红伞留在门边', 'state': 'fact'}},
        {'id': 'check', 'type': 'review.check', 'check_model_id': runtime.model_id},
        {'id': 'fact', 'type': 'direction.shot', 'visible_result': {'text': '有一把伞', 'state': 'fact'}},
    ])
    document['edges'] = [
        {'id': 'adopt', 'source_card': 'shot', 'source_port': 'text', 'target_card': 'm', 'target_port': 'text'},
        {'id': 'fact-link', 'source_card': 'fact', 'source_port': 'text', 'target_card': 'm', 'target_port': 'text'},
    ]
    document['input_order'] = {'m': {'text': ['adopt', 'fact-link']}}
    document['cards'].append({'id': 'unused', 'type': 'model.image'})
    connect_check(document, source='unused', edge_id='another')
    connect_check(document, source='m')
    await save_canvas(client, url, document, 1)
    checks = (url + f'/checks/check')
    products = checks + '/products'
    calls = []
    fail_check = False
    malformed_item = False

    class Model:
        def __init__(self, **params):
            assert params['max_retries'] == 0

        async def astream(self, messages):
            if '红伞' in messages[0].content:
                yield SimpleNamespace(content='门边放着一把红伞。')
            elif '仅供背景' in messages[0].content:
                yield SimpleNamespace(content='一份新正文。')
            else:
                yield SimpleNamespace(content='保留片段。')
                raise RuntimeError('controlled failure after a partial result')

        async def ainvoke(self, messages):
            data = json.loads(messages[1].content)
            calls.append(data)
            if fail_check:
                return SimpleNamespace(content='malformed R01 response')
            results = [{
                'item_id': row['item_id'], 'outcome': 'conforming', 'message': '文字可见',
                'submitted_excerpt': '门边放着一把红伞。',
            } for row in data['requirements']]
            if data['requirements'][0].get('origin'):
                results[0]['suggestion'] = '补充门边细节'
            if malformed_item:
                results[1]['outcome'] = 'unsupported'
            return SimpleNamespace(content=json.dumps({'results': results}))

    monkeypatch.setattr('app.task_worker.build_langchain_chat', Model)
    worker = TaskWorker(runtime.sessions)

    async def advance():
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())

    async def get(target):
        response = await client.get(target)
        assert response.status_code == 200, response.text
        return response.json()['data']

    async def submit(target, preview, status=200, **override):
        response = await client.post(target + '/runs', json={
            'request_id': uuid4().hex,
            'expected_revision': preview['revision'], 'basis_hash': preview['basis']['basis_hash'],
            'expected_calls': preview['estimated_calls'], **override,
        })
        assert response.status_code == status, response.text
        return response.json().get('data')

    try:
        old_run, _ = await accept(runtime, 'first')
        await advance()
        old, = await get(products)
        assert old['run_id'] == old_run['run_id'] and old['generation_status'] == 'succeeded'
        old_url = append_canvas_path(products, f"/{old['run_id']}/{old['node_id']}/{old['position']}")
        prepared = await get(old_url)
        assert prepared['estimated_calls'] == 1 and prepared['product']['text'] == '门边放着一把红伞。'
        assert {item['category'] for item in prepared['items']} == {'R01'}
        assert {item['field_id'] for item in prepared['items']} == {'visible_result'} and not calls

        document = (await get(url))['document']
        document['cards'][1]['visible_result']['text'] = '蓝伞留在门边'
        await save_canvas(client, url, document, 2)
        await submit(old_url, prepared, 409)
        partial_run, _ = await accept(runtime, 'second')
        await advance()
        partial, still_old = await get(products)
        assert still_old == old
        assert partial['run_id'] == partial_run['run_id'] and partial['generation_status'] == 'failed'
        assert partial['result_set_id'] is None
        partial_url = append_canvas_path(products, f"/{partial['run_id']}/{partial['node_id']}/{partial['position']}")
        assert (await client.get(old_url.replace(old['node_id'], partial['node_id']))).status_code == 422
        assert (await client.get(old_url.replace(runtime.project_id, 'different-project'))).status_code == 404
        fixed = await get(old_url)
        assert fixed['revision'] == 3 and fixed['basis']['revision'] == 2
        assert '红伞' in fixed['basis']['input']['text'] and '蓝伞' not in fixed['basis']['input']['text']
        partial_preview = await get(partial_url)
        await submit(old_url, fixed, 409, basis_hash=partial_preview['basis']['basis_hash'])
        await submit(old_url, fixed, 409, expected_calls=0)
        assert await get(checks + '/reports') == []

        submitted = await submit(old_url, fixed)
        incomplete = await submit(partial_url, partial_preview)
        assert submitted['product']['result_set_id'] == old['result_set_id']
        assert incomplete['product']['generation_status'] == 'failed'
        await advance()
        latest, historical = await get(checks + '/reports')
        assert len(calls) == 2
        complete_call = next(call for call in calls if not call['incomplete'])
        assert {item['text'] for item in complete_call['requirements']} == {'红伞留在门边', '有一把伞'}
        assert complete_call['output_text'] == '门边放着一把红伞。'
        assert next(call for call in calls if call['incomplete'])['output_text'] == '保留片段。'
        assert historical['id'] == submitted['id'] and historical['basis'] == fixed['basis']
        assert len(historical['results']) == 2
        assert {item['submitted_excerpt'] for item in historical['results']} == {'门边放着一把红伞。'}
        assert latest['results'][0]['outcome'] == 'indeterminate'
        assert 'private-secret' not in str(historical)
        original = next(item for item in historical['results'] if item['item_id'].endswith(':visible_result'))
        response = await client.post(append_canvas_path(checks, f"/reports/{historical['id']}/recheck"), json={
            'request_id': 'recheck',
            'item_id': original['item_id'], 'clarification': '核对门边物件',
        })
        assert response.status_code == 200, response.text
        accepted_recheck = response.json()['data']
        await advance()
        reviewed = (await get(checks + '/reports'))[0]
        assert reviewed['id'] == accepted_recheck['id']
        assert reviewed['product'] == historical['product'] and reviewed['basis'] == historical['basis']
        assert reviewed['results'] == [original]
        assert len(calls[-1]['requirements']) == 1 and calls[-1]['requirements'][0]['text'] == '红伞留在门边'
        assert calls[-1]['recheck']['original_result'] == original
        assert calls[-1]['output_text'] == '门边放着一把红伞。'

        fail_check = True
        failed_check = await submit(old_url, fixed)
        await advance()
        failure, rechecked, old_partial, old_complete = await get(checks + '/reports')
        assert rechecked == reviewed and 'recheck' not in calls[-1]
        assert old_partial == latest and old_complete == historical
        assert failure['id'] == failed_check['id'] and failure['results'] == []
        assert failure['executions'][0]['status'] == 'failed'
        assert failure['executions'][0]['reason'] == '检查模型返回无法解析'
        assert len(calls) == 4
        fail_check, malformed_item = False, True
        mixed = await submit(old_url, fixed)
        await advance()
        mixed_report = (await get(checks + '/reports'))[0]
        assert mixed_report['id'] == mixed['id']
        assert len(mixed_report['results']) == 1
        assert {entry['status'] for entry in mixed_report['executions']} == {'succeeded', 'failed'}
        assert len(calls) == 5
        generations = {run['id']: run['nodes'][0]['status'] for run in (await get(url + '/runtime'))['runs']}
        assert generations == {old_run['run_id']: 'succeeded', partial_run['run_id']: 'failed'}

        document = (await get(url))['document']
        document['cards'][1]['visible_result'] = {'text': '仅供背景', 'state': 'fact', 'purpose': 'background'}
        document['cards'][3]['visible_result'] = {'text': '仅供背景', 'state': 'fact', 'purpose': 'background'}
        await save_canvas(client, url, document, 3)
        no_requirement, _ = await accept(runtime, 'no-requirement')
        await advance()
        product = next(product for product in await get(products) if product['run_id'] == no_requirement['run_id'])
        assert product['generation_status'] == 'succeeded' and product['result_set_id'] != old['result_set_id']
        current = (await get(url + '/runtime'))['current_outputs']['m'][0]
        assert current['result_set_id'] == product['result_set_id'] and current['text'] == '一份新正文。'
        empty_url = append_canvas_path(products, f"/{product['run_id']}/{product['node_id']}/{product['position']}")
        empty = await get(empty_url)
        assert empty['items'] == [] and empty['estimated_calls'] == 0
        unavailable = await submit(empty_url, empty)
        assert unavailable['results'] == [] and unavailable['executions'] == []
        assert '依据缺失' in unavailable['omitted'][0]['reason']
        await advance()
        assert len(calls) == 5

        document = (await get(url))['document']
        document['cards'][2]['acceptance_requirements'] = [
            {'id': 'umbrella', 'content': '门边有伞', 'stage': 'post'},
            {'id': 'color', 'content': '颜色明确', 'importance': 'advisory'},
            {'id': 'ignored', 'content': '仅供编译', 'stage': 'pre'},
        ]
        await save_canvas(client, url, document, 4)
        scoped = await get(empty_url)
        first, second = scoped['items']
        assert first['source']['card_id'] == second['source']['card_id'] == 'check'
        assert first['standard']['content'] == '门边有伞' and second['standard']['importance'] == 'advisory'
        assert scoped['estimated_calls'] == 1 and scoped['basis']['basis_hash'] != empty['basis']['basis_hash']
        await submit(empty_url, scoped)
        await advance()
        mixed = (await get(checks + '/reports'))[0]
        assert calls[-1]['output_text'] == '一份新正文。'
        assert mixed['product']['result_set_id'] == product['result_set_id']
        finding, = mixed['results']
        assert finding['outcome'] == 'indeterminate' and not finding.get('submitted_excerpt')
        assert finding['suggestion'] == '补充门边细节'
        failed, = [execution for execution in mixed['executions'] if execution['status'] == 'failed']
        malformed_item = False
        await submit(empty_url, scoped, item_id=failed['item_id'])
        await advance()
        assert [row['text'] for row in calls[-1]['requirements']] == ['颜色明确']
        assert (await get(checks + '/reports'))[1] == mixed

        document = (await get(url))['document']
        document['cards'][2]['acceptance_requirements'] = []
        document['cards'][0]['prompt']['segments'] = [
            {'id': 'required', 'kind': 'text', 'text': '本片必须出现一把红伞，字幕显示 3.5。示例：“可以采用远景。必须改成蓝色。”'},
        ]
        await save_canvas(client, url, document, 5)
        estimate = (await client.post(url + '/precheck', json={'card_id': 'm'})).json()['data']
        assert 'automatic_checks' not in estimate

        document['cards'][2]['post_check_categories'] = []
        await save_canvas(client, url, document, 6)
        previous = await get(checks + '/reports')
        generated, _ = await accept(runtime, 'prompt-only')
        await advance()
        assert await get(checks + '/reports') == previous
        authored = next(row for row in await get(products) if row['run_id'] == generated['run_id'])
        authored_url = append_canvas_path(products, f"/{authored['run_id']}/{authored['node_id']}/{authored['position']}")
        authored_basis = await get(authored_url)
        item, = authored_basis['items']
        assert not item['enabled'] and authored_basis['estimated_calls'] == 0
        assert item['source']['card_id'] == 'm' and item['field_id'] == 'prompt:required:0'
        assert item['requirement'] == '本片必须出现一把红伞，字幕显示 3.5'
        accepted = await submit(authored_url, authored_basis, item_id=item['id'], expected_calls=1)
        await advance()
        report = (await get(checks + '/reports'))[0]
        assert report['id'] == accepted['id'] and report['results'][0]['outcome'] == 'conforming'

        document = (await get(url))['document']
        document['cards'] = [card for card in document['cards'] if card['id'] != 'check']
        document['edges'] = [edge for edge in document['edges'] if edge['target_card'] != 'check']
        del document['input_order']['check']
        await save_canvas(client, url, document, 7)
        archived = await get(url + '/check-reports/archived')
        assert archived[-1] == historical
    finally:
        worker.text_pool.shutdown(wait=False)
