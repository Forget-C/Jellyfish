"""验收要求通过真实画布提交与工作任务验证。"""
import asyncio
from types import SimpleNamespace

import pytest

from app.task_worker import TaskWorker
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401
from tests.test_generation_canvas_checks import save_canvas
from tests.test_generation_canvas_runs import accept, runtime  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent', 'scene'], indirect=True)
async def test_criteria_are_not_generation_instructions(runtime, monkeypatch):
    sent = []

    class Provider:
        def __init__(self, **params):
            self.params = params

        async def astream(self, messages):
            sent.append(([item.content for item in messages], self.params))
            yield SimpleNamespace(content='done')

    monkeypatch.setattr('app.task_worker.build_langchain_chat', Provider)
    worker = TaskWorker(runtime.sessions)

    async def generate(request_id):
        await accept(runtime, request_id)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())

    try:
        await generate('before')
        client, url, doc = runtime.client, runtime.url, runtime.document
        doc['cards'][0]['acceptance_requirements'] = [{'id': 'local', 'content': '只检查开头'}]
        shared = {'id': 'group', 'type': 'direction.criterion', 'name': '标准', 'criterion_id': 'criteria',
                  'acceptance_requirements': [{'id': 'hand', 'content': '右手握伞', 'source': '原文', 'importance': 'required'},
                                              {'id': 'shot', 'content': '保持中景', 'scope': '全程', 'stage': 'post', 'importance': 'advisory'}]}
        doc['cards'].extend([shared, {'id': 'second', 'type': 'model.image'}])
        doc['edges'] = [{'id': target, 'source_card': 'group', 'source_port': 'criterion', 'target_card': target,
                         'target_port': 'acceptance_basis'} for target in ('m', 'second')]
        doc['input_order'] = {key: {'acceptance_basis': [key]} for key in ('m', 'second')}
        await save_canvas(client, url, doc, 1)
        await generate('associated')
        shared['name'] = '新标准'
        shared['acceptance_requirements'].reverse()
        shared['acceptance_requirements'][0].update(enabled=False, content='检查背景')
        await save_canvas(client, url, doc, 2)
        reopened = (await client.get(url)).json()['data']['document']
        cards = {card['id']: card for card in reopened['cards']}
        assert cards['m']['acceptance_requirements'][0]['content'] == '只检查开头'
        assert not cards['second'].get('acceptance_requirements')
        first, second = cards['group']['acceptance_requirements']
        assert first['id'] == 'shot' and not first['enabled'] and first['content'] == '检查背景'
        assert second['id'] == 'hand' and second['source'] == '原文'
        assert {edge['target_card'] for edge in reopened['edges']} == {'m', 'second'}
        await generate('updated')
        assert len(sent) == 3 and sent[0] == sent[1] == sent[2]
        assert sent[0][0] == ['Frozen prompt']
    finally:
        worker.text_pool.shutdown(wait=False)


@pytest.mark.asyncio
async def test_chapter_requirement_ids_unique_within_card(canvas_client):
    from uuid import uuid4
    from tests.canvas_urls import canvas_url

    client = canvas_client
    (await client.post('/chapters', json={'id': 'chapter', 'project_id': 'p', 'title': '落日',
                                         'index': 1, 'raw_text': '她关上门。'})).raise_for_status()
    canvas = (await client.post('/chapters/chapter/canvases',
                                params={'project_id': 'p', 'request_id': str(uuid4())})).raise_for_status().json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    doc = canvas['document']
    doc.setdefault('cards', []).extend([
        {'id': 'model', 'type': 'model.video', 'acceptance_requirements': [{'id': 'one', 'content': '局部'}]},
        {'id': 'group', 'type': 'direction.criterion', 'name': '共享', 'criterion_id': 'criteria',
         'acceptance_requirements': [{'id': 'one', 'content': '全程'}]},
    ])
    doc.setdefault('edges', []).append({'id': 'link', 'source_card': 'group', 'source_port': 'criterion',
                                        'target_card': 'model', 'target_port': 'acceptance_basis'})
    doc.setdefault('input_order', {})['model'] = {'acceptance_basis': ['link']}
    await save_canvas(client, url, doc, canvas['revision'])
    doc['cards'][-1]['acceptance_requirements'].append({'id': 'one', 'content': '重复'})
    invalid = await client.put(url, json={'request_id': 'bad', 'expected_revision': canvas['revision'] + 1, 'document': doc})
    assert invalid.status_code == 422
    doc['cards'][-1]['acceptance_requirements'].pop()
    doc['cards'][-2]['input_bindings'] = [{
        'id': 'forged', 'input_port': 'acceptance_basis',
        'source': {'canvas_id': canvas['id'], 'card_id': 'group', 'port_id': 'criterion',
                   'position': 0, 'object_id': 'criteria'},
    }]
    forged = await client.put(url, json={'request_id': 'forged', 'expected_revision': canvas['revision'] + 1, 'document': doc})
    assert forged.status_code == 422
    reopened = (await client.get(url)).json()['data']['document']
    assert [card['acceptance_requirements'][0]['content'] for card in reopened['cards'][-2:]] == ['局部', '全程']
