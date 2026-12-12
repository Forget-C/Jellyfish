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
        shot = {'id': 'shot', 'type': 'direction.shot', 'productions': [
            {'model_card_id': 'm', 'role': 'text'}, {'model_card_id': 'second', 'role': 'alternative'}]}
        doc['cards'].extend([shared, {'id': 'second', 'type': 'model.image'}, shot])
        doc['edges'] = [{'id': target, 'source_card': 'group', 'source_port': 'criterion', 'target_card': target,
                         'target_port': 'acceptance_basis'} for target in ('m', 'second')]
        doc['input_order'] = {key: {'acceptance_basis': [key]} for key in ('m', 'second')}
        await save_canvas(client, url, doc, 1)
        await generate('associated')
        moved = shot['productions'].pop(0)
        doc['cards'].append({'id': 'other', 'type': 'direction.shot', 'productions': [moved]})
        doc['cards'].append({'id': 'new', 'type': 'model.text', 'model_id': runtime.model_id,
                             'prompt': doc['cards'][0]['prompt']})
        shot['productions'].append({'model_card_id': 'new', 'role': 'text'})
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
        for target, expected in [('m', ['只检查开头', '右手握伞']), ('new', [])]:
            preview = (await client.get(url + '/checks/' + target)).json()['data']
            assert [item['requirement'] for item in preview['items'] if item.get('standard')] == expected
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


@pytest.mark.asyncio
async def test_positioned_requirement_frozen_at_admission_and_checked_against_current_text(runtime, monkeypatch):
    sent = []

    class Provider:
        def __init__(self, **params):
            pass

        async def astream(self, messages):
            sent.append(messages[-1].content)
            yield SimpleNamespace(content='done')

    monkeypatch.setattr('app.task_worker.build_langchain_chat', Provider)
    client, url, document = runtime.client, runtime.url, runtime.document
    model = document['cards'][0]
    model['acceptance_requirements'] = [{'id': 'hand', 'content': '本卡要求'}]
    hand = {'id': 'hand', 'content': '右手握伞'}
    shot = {'id': 'shot', 'content': '保持中景'}
    group = {'id': 'group', 'type': 'direction.criterion', 'name': '动作', 'criterion_id': 'criteria',
             'acceptance_requirements': [hand, shot]}
    document['cards'].append(group)
    document['edges'] = [{'id': 'link', 'source_card': 'group', 'source_port': 'criterion',
                          'target_card': 'm', 'target_port': 'acceptance_basis'}]
    document['input_order'] = {'m': {'acceptance_basis': ['link']}}
    segments = model['prompt']['segments'] = [
        {'id': 'start', 'kind': 'text', 'text': '开头'},
        {'id': 'ref', 'kind': 'requirement', 'card_id': 'group', 'requirement_id': 'hand'},
        {'id': 'end', 'kind': 'text', 'text': '结尾'},
    ]
    await save_canvas(client, url, document, 1)
    checks = url + '/checks/m'
    preview = (await client.get(checks)).json()['data']
    report = (await client.post(checks + '/runs', json={'expected_revision': 2,
        'basis_hash': preview['basis']['basis_hash'], 'item_id': 'input'})).json()['data']
    worker = TaskWorker(runtime.sessions)

    async def execute(name, expected):
        _, precheck = await accept(runtime, name)
        assert precheck['input']['text'] == expected
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        assert sent[-1] == expected

    try:
        await execute('first', '开头右手握伞结尾')
        group['acceptance_requirements'].reverse()
        group['name'] = '新名称'
        shot['content'] = '变为特写'
        await save_canvas(client, url, document, 2)
        await execute('same', '开头右手握伞结尾')
        assert (await client.get(checks)).json()['data']['items'][0]['input_stamp'] == report['items'][0]['input_stamp']
        await accept(runtime, 'frozen')
        hand['content'] = '左手握伞'
        await save_canvas(client, url, document, 3)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        assert sent[-1] == '开头右手握伞结尾'
        await execute('changed', '开头左手握伞结尾')
        updated = (await client.get(checks)).json()['data']
        assert updated['items'][0]['input_stamp'] != report['items'][0]['input_stamp']
        assert (await client.get(checks + '/reports')).json()['data'][0]['basis']['input']['text'] == '开头右手握伞结尾'
        ref = segments.pop(1)
        await save_canvas(client, url, document, 4)
        await execute('removed', '开头结尾')
        assert (await client.get(url)).json()['data']['document']['edges'][0]['id'] == 'link'
        segments.insert(1, {**ref, 'card_id': 'm'})
        await save_canvas(client, url, document, 5)
        await execute('local', '开头本卡要求结尾')
        local = model.pop('acceptance_requirements')
        blocked = await save_canvas(client, url, document, 6, expected_status=422)
        assert blocked['detail']['code'] == 'REQUIREMENT_IN_USE'
        model['acceptance_requirements'] = local
        segments[1] = ref
        group['acceptance_requirements'].remove(hand)
        blocked = await save_canvas(client, url, document, 6, expected_status=422)
        assert blocked['detail']['target']['segment_id'] == 'ref'
        segments[1] = {**ref, 'requirement_id': 'missing'}
        await save_canvas(client, url, document, 6)
        broken = (await client.post(url + '/precheck', json={'card_id': 'm'})).json()['data']
        assert not broken['can_run']
        assert any(issue['target'].get('segment_id') == 'ref' and 'run' in issue['blocks'] for issue in broken['diagnostics'])
        group['acceptance_requirements'].append(hand)
        document['edges'] = []
        document['input_order'] = {}
        segments[1] = ref
        hand['enabled'] = False
        segments.append({**ref, 'id': 'repeat'})
        await save_canvas(client, url, document, 7)
        await execute('repeat', '开头左手握伞结尾左手握伞')
        assert len(sent) == 7
    finally:
        worker.text_pool.shutdown(wait=False)


@pytest.mark.asyncio
@pytest.mark.parametrize('owner', ['missing', 'other', 'empty'])
async def test_requirement_source_must_resolve_to_own_or_shared_content(runtime, owner):
    document = runtime.document
    document['cards'][0]['prompt']['segments'].append({
        'kind': 'requirement', 'id': 'problem', 'card_id': owner, 'requirement_id': 'hand',
    })
    document['cards'] += [
        {'id': 'other', 'type': 'model.image', 'acceptance_requirements': [{'id': 'hand', 'content': '其他卡局部要求'}]},
        {'id': 'empty', 'type': 'direction.criterion', 'criterion_id': 'empty', 'name': '未填',
         'acceptance_requirements': [{'id': 'hand', 'content': '  '}]},
    ]
    await save_canvas(runtime.client, runtime.url, document, 1)
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'm'})).json()['data']
    assert not preview['can_run']
    issue = next(issue for issue in preview['diagnostics'] if issue['code'] == 'REQUIREMENT_MISSING')
    assert issue['target']['path'] == ['prompt', 'segments', 'problem']
    assert preview['input']['text'] == 'Frozen prompt'
