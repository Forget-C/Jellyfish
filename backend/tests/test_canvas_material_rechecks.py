"""单项复核固定原观察，新要求另行预览并明确选择本轮材料。"""
from uuid import uuid4
import asyncio
import json
from types import SimpleNamespace

import pytest

from app.models.llm import Model
from app.task_worker import TaskWorker
from tests.test_generation_canvas_checks import connect_check, save_canvas
from tests.test_generation_canvas_runs import accept, runtime  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize('multiple', [False, True])
async def test_recheck_keeps_original_materials_and_reassessment_uses_selected_versions(runtime, monkeypatch, multiple):
    client, url, doc = runtime.client, runtime.url, runtime.document
    standards = [{'id': 'color', 'content': '保持红色'}, {'id': 'hand', 'content': '右手握伞'}]
    check = {'type': 'review.check', 'id': 'check', 'check_model_id': runtime.model_id, 'acceptance_requirements': standards}
    doc.update(cards=[check], edges=[], input_order={})
    for key in ['left', 'right']:
        doc['cards'].append({'type': 'content.text', 'id': key, 'text': key + '右手握红伞'})
        connect_check(doc, key, edge_id=key)
    if multiple:
        for standard in standards:
            standard['document'] = {'segments': [
                *[{'kind': 'reference', 'id': key, 'source': {'canvas_id': runtime.canvas_id, 'card_id': key,
                    'position': 0, 'port_id': 'text'}} for key in ['right', 'left']],
                {'id': 'question', 'kind': 'text', 'text': standard['content']}]}
    await save_canvas(client, url, doc, 1)
    path = url + '/checks/check'
    calls = []

    class ControlledModel:
        def __init__(self, **params):
            self.name = params['model']

        async def ainvoke(self, messages):
            body = json.loads(messages[1].content)
            calls.append((self.name, body))
            evidence = {'evidence': [{'token': row['token'], 'description': row['text']} for row in body['materials']]} if multiple else {
                'submitted_excerpt': body['output_text']}
            return SimpleNamespace(content=json.dumps({'results': [
                {'item_id': row['item_id'], 'outcome': 'conforming', 'message': '正文可见', 'suggestion': '保留', **evidence}
                for row in body['requirements']]}))

    monkeypatch.setattr('app.task_worker.build_langchain_chat', ControlledModel)
    worker = TaskWorker(runtime.sessions)

    async def execute(endpoint, body):
        (await client.post(path + endpoint, json={**body, 'request_id': uuid4().hex})).raise_for_status()
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        return (await client.get(path + '/reports')).raise_for_status().json()['data'][0]

    async def review():
        rows = (await client.get(path + '/batch' + '&stage=post')).raise_for_status().json()['data']
        row, = [row for row in rows if (row.get('materials') if multiple else row['target_card_id'] == 'left')]
        assert row['estimated_calls'] == 1 and row['check_model_id'] == runtime.model_id
        return await execute('/batch/runs', {'stage': 'post', 'keys': [row['key']], 'expected_calls': 1})

    try:
        original = await review()
        assert len(original['results']) == len(standards)
        doc['cards'][1]['text'] = '左手握蓝伞'
        standards[-1]['content'] = '改为左手'
        if multiple:
            standards[-1]['document']['segments'][-1]['text'] = '改为左手'
        await save_canvas(client, url, doc, 2)
        endpoint = f"/reports/{original['id']}/recheck"
        body = {'item_id': original['items'][-1]['id'], 'clarification': '只看握伞的手'}
        repeated = await execute(endpoint, body)
        key = 'materials' if multiple else 'content'
        assert repeated[key] == original[key] and repeated['items'] == original['items'][-1:]
        assert repeated['results'] == original['results'][-1:]
        assert repeated['recheck']['report_id'] == original['id']
        model, observation = calls[0]
        assert calls[1][0] == model
        assert calls[1][1] == {**observation, 'requirements': observation['requirements'][-1:], 'recheck': repeated['recheck']}
        fresh = await review()
        assert fresh[key] != original[key] and fresh['recheck'] is None
        assert '改为左手' in str(calls[2]) and '左手握蓝伞' in str(calls[2]) and '只看握伞的手' not in str(calls[2])
        assert (await client.get(path + '/reports')).json()['data'] == [fresh, repeated, original]
        async with runtime.sessions.begin() as db:
            (await db.get(Model, runtime.model_id)).name = 'different'
        blocked = await client.post(path + endpoint, json={**body, 'request_id': 'blocked'})
        assert blocked.status_code == 409 and '原验收模型' in blocked.text
        assert len(calls) == 3
    finally:
        worker.text_pool.shutdown(wait=True)
        if worker.client:
            await worker.client.aclose()


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
async def test_choose_older_material_and_one_question_from_shared_plan(runtime, monkeypatch):
    doc, client = runtime.document, runtime.client
    standards = [{'id': key, 'content': key, 'document': {'segments': [
        *[{'kind': 'reference', 'id': source, 'source': {'canvas_id': runtime.canvas_id, 'card_id': source,
          'position': 0, 'port_id': 'text'}} for source in ['asset', 'm']],
        {'id': 'body', 'kind': 'text', 'text': key}]}} for key in ['构图', '动作']]
    for index, standard in enumerate(standards):
        standard['id'] = str(index)
    doc['cards'].extend([{'id': 'asset', 'type': 'content.text', 'text': '参考'},
                         {'id': 'check', 'type': 'review.check', 'check_model_id': runtime.model_id,
                          'acceptance_requirements': standards}])
    connect_check(doc, 'asset')
    connect_check(doc, 'm', edge_id='second')
    await save_canvas(client, runtime.url, doc, 1)
    calls = []

    class ControlledModel:
        def __init__(self, **_params):
            pass

        async def astream(self, messages):
            yield SimpleNamespace(content=version)

        async def ainvoke(self, messages):
            data = json.loads(messages[1].content)
            calls.append(data)
            return SimpleNamespace(content=json.dumps({'results': [{'item_id': data['requirements'][0]['item_id'],
                'outcome': 'indeterminate', 'message': '复核'}]}))

    monkeypatch.setattr('app.task_worker.build_langchain_chat', ControlledModel)
    worker = TaskWorker(runtime.sessions)
    path = runtime.url + '/checks/check/batch'
    try:
        for version in ['旧版', '新版']:
            await accept(runtime, version)
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        rows = (await client.get(path + '?stage=post')).raise_for_status().json()['data']
        old, = [r for r in rows if r.get('product') and not r['current']]
        group, = [r for r in rows if r.get('materials')]
        assert group['materials'][1]['text'] == '新版'
        rows = (await client.get(path + '?stage=post&version_keys=' + old['key'])).raise_for_status().json()['data']
        chosen, = [r for r in rows if r.get('materials')]
        assert chosen['materials'][1]['text'] == '旧版' and chosen['key'] != group['key']
        item_id = chosen['items'][1]['id']
        body = {'request_id': 'version', 'stage': 'post', 'keys': [chosen['key']], 'version_keys': [old['key']],
                'item_ids': {chosen['key']: item_id}, 'expected_calls': 1}
        assert (await client.post(path + '/runs', json={**body, 'version_keys': []})).status_code == 409
        assert (await client.post(path + '/runs', json={**body, 'item_ids': {chosen['key']: 'unknown'}})).status_code == 409
        report, = (await client.post(path + '/runs', json=body)).raise_for_status().json()['data']
        assert report['scope'] == 'item' and [i['id'] for i in report['items']] == [item_id]
        assert report['materials'] == chosen['materials']
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        payload, = calls
        assert [m['text'] for m in payload['materials']] == ['参考', '旧版']
        assert [i['item_id'] for i in payload['requirements']] == [item_id]
    finally:
        worker.text_pool.shutdown(wait=False)
