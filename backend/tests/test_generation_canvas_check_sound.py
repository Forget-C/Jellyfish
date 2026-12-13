"""P08 matches adopted audio requirements without widening generation input."""
from tests.canvas_urls import append_canvas_path, canvas_url, seed_scene_canvas
import asyncio
import json
from copy import deepcopy
from types import SimpleNamespace

import pytest

from app.models.llm import Model, Provider
from app.task_worker import TaskWorker
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401
from tests.test_generation_canvas_checks import connect_check, save_canvas
from tests.test_generation_canvas_check_selection import run_request
from tests.test_generation_canvas_runs import runtime  # noqa: F401


def sound_canvas(document, text, *, model='seedance', check_model=None):
    document.update(cards=[
        {'id': 'model', 'type': 'model.video', 'model_id': model, 'config': {'ratio': '16:9', 'seconds': 5},
         'prompt': {'segments': [{'kind': 'text', 'id': 'line', 'text': text}]}},
        {'id': 'check', 'type': 'review.check', 'enabled_categories': ['P08'], 'check_model_id': check_model},
    ], edges=[], input_order={})
    connect_check(document)
    return document


@pytest.mark.asyncio
async def test_native_sound_check_uses_submitted_prompt_without_media(canvas_client, canvas_file_store):
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '声音'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    document = sound_canvas(canvas['document'], '随视频同步生成声音', model='canvas-video')
    await save_canvas(canvas_client, url, document, 0)
    preview = (await canvas_client.get(url + '/checks/check')).raise_for_status().json()['data']
    item, = [item for item in preview['items'] if item['category'] == 'P08']
    assert item['source']['card_id'] == 'model' and item['requirement'] == '随视频同步生成声音'
    assert not preview['basis']['input']['media']


@pytest.mark.asyncio
async def test_sound_text_classifier_needs_real_source_evidence_and_uses_frozen_capability(runtime, monkeypatch):
    async with runtime.sessions.begin() as db:
        db.add(Provider(id='p08-ark', provider_key='volcengine', name='volcengine', base_url='https://ark.fixture.test', api_key='fixture-key'))
        await db.flush()
        db.add_all([
            Model(id='seedance', name='doubao-seedance-2-0-260128', category='video', provider_id='p08-ark'),
            Model(id='unknown-video', name='unknown-video', category='video', provider_id=runtime.provider_id),
        ])
    requirement = '请在本次生成时把输出声轨关掉，声音后面再铺。'
    document = sound_canvas(runtime.document, requirement, check_model=runtime.model_id)
    await save_canvas(runtime.client, runtime.url, document, 1)
    checks = (runtime.url + f'/checks/check')
    calls = []

    class Classifier:
        def __init__(self, **_params):
            pass

        async def ainvoke(self, messages):
            body = json.loads(messages[1].content)
            calls.append(body)
            assert body['requirement']['text'] == requirement
            return SimpleNamespace(content=json.dumps({
                'needs': ['audio_switch'], 'excerpt': requirement if len(calls) == 1 or body.get('recheck') else '凭空引用',
            }))

    monkeypatch.setattr('app.task_worker.build_langchain_chat', Classifier)
    worker = TaskWorker(runtime.sessions)
    try:
        for expected in ('risk', 'indeterminate'):
            preview = (await runtime.client.get(checks)).json()['data']
            response = await runtime.client.post(append_canvas_path(checks, f'/runs'), json=run_request(preview))
            assert response.status_code == 200, response.text
            data = response.json()['data']
            assert data['results'] == [] and data['executions'][0]['status'] == 'queued'
            if not calls:
                current = (await runtime.client.get(runtime.url)).json()['data']
                target = next(card for card in current['document']['cards'] if card['id'] == 'model')
                target['model_id'] = 'unknown-video'
                await save_canvas(runtime.client, runtime.url, current['document'], current['revision'])
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            report = (await runtime.client.get(append_canvas_path(checks, f'/reports'))).json()['data'][0]
            assert report['executions'][0]['status'] == 'succeeded'
            assert report['results'][0]['outcome'] == expected
            if expected == 'risk':
                assert '当前适配器未接入' in report['results'][0]['message']
                assert report['results'][0]['text_evidence'][0]['excerpt'] == requirement
        assert len(calls) == 2
        assert calls[0]['target_model_id'] == 'seedance'
        assert calls[0]['capabilities']['audio_switch'] == {'declaration': 'supported', 'connected': False}
        assert calls[1]['target_model_id'] == 'unknown-video'
        assert calls[1]['capabilities']['audio_switch'] == {'declaration': 'unknown', 'connected': False}
        original = (await runtime.client.get(append_canvas_path(checks, f'/reports'))).json()['data'][-1]
        response = await runtime.client.post(append_canvas_path(checks, f"/reports/{original['id']}/recheck"), json={
            'request_id': 'recheck',
            'item_id': original['items'][0]['id'], 'clarification': '根据原文字核对输出声轨开关',
        })
        assert response.status_code == 200, response.text
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        latest = (await runtime.client.get(append_canvas_path(checks, f'/reports'))).json()['data'][0]
        assert latest['results'][0]['outcome'] == 'risk'
        assert latest['basis']['model_id'] == 'seedance' and len(calls) == 3
        assert calls[-1]['recheck']['original_result'] == original['results'][0]
    finally:
        worker.text_pool.shutdown(wait=False)
