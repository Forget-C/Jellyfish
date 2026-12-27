"""单条验收要求按明确引用的顺序，一次读取全部实际材料。"""
import asyncio
import json
import shutil
import subprocess
from uuid import uuid4

import httpx
import pytest

from app.api.v1.routes.studio.files import router
from app.models.llm import Model, Provider
from app.task_worker import TaskWorker
from tests.test_generation_canvas_check_reference_media import solid_png
from tests.test_generation_canvas_checks import connect_check, save_canvas
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from tests.test_generation_canvas_runs import runtime  # noqa: F401


def question(canvas_id, ids, item_id='compare'):
    kinds = {'text': 'text', 'still': 'image', 'other': 'image', 'extra': 'image'}
    return {'id': item_id, 'content': '对照人物握伞的连续性', 'document': {'segments': [
        *[{'id': key, 'kind': 'reference', 'source': {'canvas_id': canvas_id, 'card_id': key,
            'port_id': kinds.get(key, 'video'), 'position': 0}} for key in ids],
        {'id': 'words', 'kind': 'text', 'text': '对照人物握伞的连续性'},
    ]}}


async def prepare_materials(runtime, tmp_path, requirements):
    if not shutil.which('ffmpeg') or not shutil.which('ffprobe'):
        pytest.skip('ffmpeg required')
    client, document = runtime.client, runtime.document
    runtime.app.include_router(router, prefix='/files')
    async with runtime.sessions.begin() as db:
        db.add(Provider(tenant_id='default', id='vision', provider_key='aliyun_bailian', name='aliyun_bailian', api_key='test',
                        base_url='https://vision.test/compatible-mode/v1'))
        await db.flush()
        db.add(Model(id='view', name='qwen3-vl-plus', provider_id='vision', category='text'))
        db.add(Model(id='tiny', name='qwen3-vl-plus', provider_id='vision', category='text',
                     capability_profile={'max_input_tokens': 1}))
    review = {'id': 'check', 'type': 'review.check', 'check_model_id': 'view',
              'acceptance_requirements': requirements}
    document.update(cards=[review, {'type': 'content.text', 'id': 'text', 'text': '右手握伞'}], edges=[], input_order={})
    connect_check(document, 'text', edge_id='text')
    for key, color in [('clip', 'red'), ('next', 'blue'), ('still', 'green')]:
        if key == 'still':
            upload = ('green.png', solid_png((0, 255, 0)), 'image/png')
        else:
            path = tmp_path / (color + '.mp4')
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', f'color={color}:s=64x64:r=10:d=2',
                            '-c:v', 'libx264', str(path)], check=True)
            upload = (path.name, path.read_bytes(), 'video/mp4')
        response = await client.post('/files/upload', files={'file': upload},
            data={'project_id': runtime.project_id, 'usage_kind': 'canvas_upload', 'source_ref': runtime.canvas_id})
        file = response.raise_for_status().json()['data']
        document['cards'].append({'type': 'content.' + file['type'], 'id': key, 'file_id': file['id']})
        connect_check(document, key, edge_id=key)
    return review


@pytest.mark.asyncio
@pytest.mark.parametrize('first', ['clip', 'still', 'text'])
async def test_one_question_keeps_required_material_order_and_evidence(runtime, image_storage, tmp_path, first):
    client, url, document = runtime.client, runtime.url, runtime.document
    review = await prepare_materials(runtime, tmp_path, [question(runtime.canvas_id, [first, 'next'])])
    await save_canvas(client, url, document, 1)
    batch = url + '/checks/check/batch'

    async def preview(extra=''):
        rows = (await client.get(batch + ('&stage=post' + extra))).raise_for_status().json()['data']
        row, = [entry for entry in rows if entry.get('materials')]
        return row

    before = await preview()
    assert [item['source']['card_id'] for item in before['materials']] == [first, 'next']
    assert before['estimated_calls'] == 1
    review['check_model_id'] = 'tiny'
    await save_canvas(client, url, document, 2)
    tiny = await preview()
    review['check_model_id'] = 'view'
    assert tiny['estimated_calls'] == 0 and '容量' in tiny['reason']
    review['acceptance_requirements'] = [question(runtime.canvas_id, ['next', first])]
    await save_canvas(client, url, document, 3)
    body = {'request_id': 'materials', 'keys': [before['key']], 'stage': 'post', 'expected_calls': 1}
    assert (await client.post(batch + '/runs', json=body)).status_code == 409
    current = await preview()
    assert [item['source']['card_id'] for item in current['materials']] == ['next', first]
    calls = []

    def provider(request):
        content = json.loads(request.content)['messages'][1]['content']
        calls.append(content)
        payload = json.loads(content[0]['text'])
        item, = payload['requirements']
        answer = {'item_id': item['item_id'], 'outcome': 'conforming', 'message': '均用右手',
                  'evidence': [{'token': row['token'], 'description': '右手握伞',
                                **({'start_ms': 0, 'end_ms': 1000} if row['modality'] == 'video' else {})}
                               for row in payload['materials']]}
        return httpx.Response(200, json={'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {
            'role': 'assistant', 'content': json.dumps({'results': [answer]})}}]})

    body['keys'] = [current['key']]
    (await client.post(batch + '/runs', json=body)).raise_for_status()
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
    content, = calls
    payload = json.loads(content[0]['text'])
    assert [item['token'] for item in payload['materials']] == [item['token'] for item in current['materials']]
    assert '对照人物握伞的连续性' in payload['requirements'][0]['text']
    assert [block['type'] for block in content[1:]] == ['video_url'] + {'clip': ['video_url'], 'still': ['image_url'], 'text': []}[first]
    if first == 'text':
        assert payload['materials'][1]['text'] == '右手握伞'
    report, = (await client.get(url + '/checks/check/reports')).json()['data']
    result, = report['results']
    assert result['outcome'] == 'conforming' and result['boundary']
    assert len(result['observed_media']) + len(result['text_evidence']) == 2
    assert report['materials'] == current['materials']
    document['cards'][3]['file_id'] = None
    await save_canvas(client, url, document, 4)
    missing = await preview()
    assert missing['estimated_calls'] == 0 and '无法读取' in missing['reason']
    assert missing['materials'][0]['token'] in missing['reason']
    rows = (await client.get(batch + '&stage=post')).raise_for_status().json()['data']
    assert not any(row['estimated_calls'] for row in rows)
    assert (await client.post(batch + '/runs', json={**body, 'request_id': 'missing'})).status_code == 409

    history = (await client.get(url + '/checks/check/reports')).raise_for_status().json()['data']
    assert history == [report]

    if first == 'still':
        for key in ('other', 'extra'):
            document['cards'].append({**document['cards'][4], 'id': key})
            connect_check(document, key, edge_id=key)
        review['acceptance_requirements'] = [question(runtime.canvas_id, ['clip', 'still', 'next', 'other', 'extra'])]
        await save_canvas(client, url, document, 5)
        large = await preview()
        assert large['estimated_calls'] == 0 and '数量' in large['reason']


@pytest.mark.asyncio
async def test_grouped_material_questions_share_one_call_per_order_and_keep_independent_results(runtime, image_storage, tmp_path):
    client, url, document = runtime.client, runtime.url, runtime.document
    review = await prepare_materials(runtime, tmp_path, [
        question(runtime.canvas_id, ids, str(index))
        for index, ids in enumerate([['clip'], ['clip', 'next'], ['clip'], ['clip', 'next']])
    ])
    await save_canvas(client, url, document, 1)
    batch = url + '/checks/check/batch'
    calls = []
    partial = False

    async def plans():
        rows = (await client.get(batch + '&stage=post')).raise_for_status().json()['data']
        return [row for row in rows if row['estimated_calls']]

    def provider(request):
        content = json.loads(request.content)['messages'][1]['content']
        payload = json.loads(content[0]['text'])
        calls.append((len(content) - 1, [item['item_id'] for item in payload['requirements']]))
        results = []
        for item in payload['requirements']:
            if partial and results:
                break
            result = {'item_id': item['item_id'], 'outcome': 'conforming', 'message': '右手握伞'}
            if 'materials' in payload:
                result['evidence'] = [{'token': row['token'], 'description': '右手握伞', 'start_ms': 0, 'end_ms': 1000}
                                      for row in payload['materials']]
            else:
                result.update(visible_evidence='右手握伞', evidence_start_ms=0, evidence_end_ms=1000)
            results.append(result)
        return httpx.Response(200, json={'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {
            'role': 'assistant', 'content': json.dumps({'results': results})}}]})

    rows = await plans()
    assert len(rows) == sum(row['estimated_calls'] for row in rows) == 2
    assert [len(row['items']) for row in rows] == [2, 2] and not calls
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            async def run(selected):
                response = await client.post(batch + '/runs', json={
                    'request_id': uuid4().hex,
                    'stage': 'post', 'keys': [row['key'] for row in selected], 'expected_calls': len(selected)})
                response.raise_for_status()
                ids = {report['id'] for report in response.json()['data']}
                for _ in selected:
                    await worker.tick()
                    await asyncio.gather(*worker.jobs.values())
                reports = (await client.get(url + '/checks/check/reports')).json()['data']
                return [row for row in reports if row['id'] in ids]

            reports = await run(rows)
            assert sorted(count for count, _ in calls) == [1, 2]
            assert len({item_id for _, ids in calls for item_id in ids}) == 4
            assert all(len(row['results']) == 2 and all(result['observed_media'] for result in row['results']) for row in reports)
            partial = True
            report, = await run([rows[-1]])
            assert [entry['status'] for entry in report['executions']] == ['succeeded', 'failed']
            assert len(report['results']) == 1 and len(calls) == 3
            review['acceptance_requirements'].append(question(runtime.canvas_id, ['next', 'clip'], 'reverse'))
            await save_canvas(client, url, document, 2)
            assert len(await plans()) == 3
        finally:
            worker.text_pool.shutdown(wait=False)


@pytest.mark.asyncio
async def test_capacity_splits_only_between_complete_questions(runtime, image_storage, tmp_path):
    review = await prepare_materials(runtime, tmp_path, [
        question(runtime.canvas_id, ids, str(i))
        for i, ids in enumerate([['clip'], ['clip'], ['clip', 'next'], ['clip', 'next']])
    ])
    for item in review['acceptance_requirements']:
        text = '红色' * (2000 if len(item['document']['segments']) == 2 else 550)
        item['content'] = text
        item['document']['segments'][-1]['text'] = text
    async with runtime.sessions.begin() as db:
        (await db.get(Model, 'view')).capability_profile = {'max_input_tokens': 6000}
    await save_canvas(runtime.client, runtime.url, runtime.document, 1)
    rows = (await runtime.client.get(runtime.url + '/checks/check/batch' + '&stage=post')).raise_for_status().json()['data']
    pairs = [row for row in rows if row.get('materials')]
    assert len(pairs) == 2 and all(len(row['materials']) == 2 and row['estimated_calls'] == 1 for row in pairs)
    single, = [row for row in rows if row.get('content') and row['target_card_id'] == 'clip']
    assert single['estimated_calls'] == 2


@pytest.mark.asyncio
async def test_missing_second_material_after_admission_blocks_entire_check(runtime, image_storage, tmp_path):
    client, url = runtime.client, runtime.url
    await prepare_materials(runtime, tmp_path, [question(runtime.canvas_id, ['clip', 'still'])])
    await save_canvas(client, url, runtime.document, 1)
    checks = url + '/checks/check'
    rows = (await client.get(checks + '/batch' + '&stage=post')).raise_for_status().json()['data']
    plan, = [row for row in rows if row['estimated_calls']]
    (await client.post(checks + '/batch/runs', json={
        'request_id': 'lost-still', 'keys': [plan['key']], 'stage': 'post', 'expected_calls': 1,
    })).raise_for_status()
    key, = [key for key, (data, _, _) in image_storage.items() if data == solid_png((0, 255, 0))]
    del image_storage[key]
    calls = []

    def provider(request):
        calls.append(request)
        return httpx.Response(500)

    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
    assert not calls
    report, = (await client.get(checks + '/reports')).raise_for_status().json()['data']
    assert report['materials'] == plan['materials']
    result, = report['results']
    assert result['outcome'] == 'indeterminate' and result['boundary']
    assert plan['materials'][1]['token'] in result['message']
