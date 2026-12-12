"""单条验收要求按明确引用的顺序，一次读取全部实际材料。"""
import asyncio
import json
import shutil
import subprocess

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


@pytest.mark.asyncio
@pytest.mark.parametrize('first', ['clip', 'still', 'text'])
async def test_one_question_keeps_required_material_order_and_evidence(runtime, image_storage, tmp_path, first):
    if not shutil.which('ffmpeg') or not shutil.which('ffprobe'):
        pytest.skip('ffmpeg required')
    client, url, document = runtime.client, runtime.url, runtime.document
    runtime.app.include_router(router, prefix='/files')
    async with runtime.sessions.begin() as db:
        db.add(Provider(id='vision', provider_key='aliyun_bailian', name='aliyun_bailian', api_key='test',
                        base_url='https://vision.test/compatible-mode/v1'))
        await db.flush()
        db.add(Model(id='view', name='qwen3-vl-plus', provider_id='vision', category='text'))
        db.add(Model(id='tiny', name='qwen3-vl-plus', provider_id='vision', category='text',
                     capability_profile={'max_input_tokens': 1}))
    review = {'id': 'check', 'type': 'review.check', 'check_model_id': 'view',
              'acceptance_requirements': [question(runtime.canvas_id, [first, 'next'])]}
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
    await save_canvas(client, url, document, 1)
    batch = url + '/checks/check/batch'

    async def preview(extra=''):
        rows = (await client.get(batch + ('&stage=post' + extra))).raise_for_status().json()['data']
        row, = [entry for entry in rows if entry.get('materials')]
        return row

    before = await preview()
    assert [item['source']['card_id'] for item in before['materials']] == [first, 'next']
    assert before['estimated_calls'] == 1
    tiny = await preview('&check_model_id=tiny')
    assert tiny['estimated_calls'] == 0 and '容量' in tiny['reason']
    review['acceptance_requirements'] = [question(runtime.canvas_id, ['next', first])]
    await save_canvas(client, url, document, 2)
    body = {'keys': [before['key']], 'stage': 'post', 'expected_calls': 1}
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
    assert result['outcome'] == 'conforming'
    assert len(result['observed_media']) + len(result['text_evidence']) == 2
    assert report['materials'] == current['materials']
    document['cards'][3]['file_id'] = None
    await save_canvas(client, url, document, 3)
    missing = await preview()
    assert missing['estimated_calls'] == 0 and '无法读取' in missing['reason']
    assert (await client.post(batch + '/runs', json=body)).status_code == 409

    if first == 'still':
        for key in ('other', 'extra'):
            document['cards'].append({**document['cards'][4], 'id': key})
            connect_check(document, key, edge_id=key)
        review['acceptance_requirements'] = [question(runtime.canvas_id, ['clip', 'still', 'next', 'other', 'extra'])]
        await save_canvas(client, url, document, 4)
        large = await preview()
        assert large['estimated_calls'] == 0 and '数量' in large['reason']
