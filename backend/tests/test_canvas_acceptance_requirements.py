"""验收要求通过真实画布提交与工作任务验证。"""
import asyncio
import json
from types import SimpleNamespace

import pytest

from app.models.generation_canvas import GenerationCanvas
from app.services.generation_canvas.retirement_upgrade import upgrade_manual_acceptance
from app.task_worker import TaskWorker
from tests.canvas_urls import canvas_params
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401
from tests.test_generation_canvas_checks import save_canvas
from tests.test_generation_canvas_runs import accept, runtime  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent', 'scene'], indirect=True)
async def test_criteria_are_not_generation_instructions(runtime, monkeypatch):
    sent = []

    class Provider:
        def __init__(self, **params):
            # Per-send authorization is local and never part of the model payload.
            assert callable(params.pop("authorize"))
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
        doc['cards'].append({'id': 'local', 'type': 'review.check', 'acceptance_requirements': [{'id': 'local', 'content': '只检查开头'}]})
        shared = {'id': 'group', 'type': 'review.check', 'name': '标准',
                  'acceptance_requirements': [{'id': 'hand', 'content': '右手握伞', 'source': '原文', 'importance': 'required'},
                                              {'id': 'shot', 'content': '保持中景', 'scope': '全程', 'stage': 'post', 'importance': 'advisory'}]}
        shot = {'id': 'shot', 'type': 'direction.shot', 'productions': [
            {'model_card_id': 'm', 'role': 'text'}, {'model_card_id': 'second', 'role': 'alternative'}]}
        doc['cards'].extend([shared, {'id': 'second', 'type': 'model.image'}, shot])
        doc['edges'] = [{'id': target, 'source_card': target, 'source_port': 'check_basis', 'target_card': 'group',
                         'target_port': 'check_basis'} for target in ('m', 'second')]
        doc['edges'].append({**doc['edges'][0], 'id': 'own', 'target_card': 'local'})
        doc['input_order'] = {'group': {'check_basis': ['m', 'second']}, 'local': {'check_basis': ['own']}}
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
        assert cards['local']['acceptance_requirements'][0]['content'] == '只检查开头'
        assert not cards['second'].get('acceptance_requirements')
        first, second = cards['group']['acceptance_requirements']
        assert first['id'] == 'shot' and not first['enabled'] and first['content'] == '检查背景'
        assert second['id'] == 'hand' and second['source'] == '原文'
        assert {edge['source_card'] for edge in reopened['edges']} == {'m', 'second'}
        for target, expected in [('local', ['只检查开头']), ('group', ['右手握伞'])]:
            preview = (await client.get(url + '/checks/' + target, params={'target_card_id': 'm', **canvas_params(url)})).json()['data']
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
        {'id': 'model', 'type': 'model.video'},
        {'id': 'own', 'type': 'review.check', 'acceptance_requirements': [{'id': 'one', 'content': '局部'}]},
        {'id': 'group', 'type': 'review.check', 'name': '共享',
         'acceptance_requirements': [{'id': 'one', 'content': '全程'}]},
    ])
    await save_canvas(client, url, doc, canvas['revision'])
    doc['cards'][-1]['acceptance_requirements'].append({'id': 'one', 'content': '重复'})
    invalid = await client.put(url, json={'request_id': 'bad', 'expected_revision': canvas['revision'] + 1, 'document': doc})
    assert invalid.status_code == 422
    doc['cards'][-1]['acceptance_requirements'].pop()
    doc['cards'][-3]['input_bindings'] = [{
        'id': 'forged', 'input_port': 'acceptance_basis',
        'source': {'canvas_id': canvas['id'], 'card_id': 'group', 'port_id': 'criterion',
                   'position': 0, 'object_id': 'criteria'},
    }]
    forged = await client.put(url, json={'request_id': 'forged', 'expected_revision': canvas['revision'] + 1, 'document': doc})
    assert forged.status_code == 422
    reopened = (await client.get(url)).json()['data']['document']
    assert [card['acceptance_requirements'][0]['content'] for card in reopened['cards'][-2:]] == ['局部', '全程']


async def upgrade_prompt(runtime, document):
    # 仅旧库可含动态要求片段，公开写入不得产生它们。
    async with runtime.maintenance.begin() as db:
        row = await db.get(GenerationCanvas, runtime.canvas_id)
        row.document = document
        row.card_types = {card['id']: card['type'] for card in document['cards']}
        await db.flush()
        for _ in range(2):
            await db.run_sync(lambda session: upgrade_manual_acceptance(session.connection()))
    return (await runtime.client.get(runtime.url)).raise_for_status().json()['data']


@pytest.mark.asyncio
async def test_positioned_requirements_become_literal_text_once(runtime, monkeypatch):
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
    hand.update(content='右手握伞 @图片1 /首帧参考', enabled=False)
    document.update(edges=[], input_order={})
    segments.extend([{**segments[1], 'id': 'local', 'card_id': 'm'}, {**segments[1], 'id': 'repeat'}])
    reopened = await upgrade_prompt(runtime, document)
    assert reopened['revision'] == 2
    saved = reopened['document']
    assert [part['kind'] for part in saved['cards'][0]['prompt']['segments']] == ['text'] * 5
    expected = '开头右手握伞 @图片1 /首帧参考结尾本卡要求右手握伞 @图片1 /首帧参考'
    worker = TaskWorker(runtime.sessions)
    try:
        for name in ('first', 'after-edit'):
            if name == 'after-edit':
                saved['cards'][1]['acceptance_requirements'][0]['content'] = '改成左手'
                local, = [edge['target_card'] for edge in saved['edges'] if edge['source_card'] == 'm']
                next(card for card in saved['cards'] if card['id'] == local)['acceptance_requirements'] = []
                await save_canvas(client, url, saved, 2)
            _, precheck = await accept(runtime, name)
            assert precheck['input']['text'] == expected
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        assert sent == [expected, expected]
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
    reopened = await upgrade_prompt(runtime, document)
    segment = reopened['document']['cards'][0]['prompt']['segments'][-1]
    assert segment['id'] == 'problem' and segment['kind'] == 'missing_requirement'
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'm'})).json()['data']
    assert not preview['can_run']
    issue = next(issue for issue in preview['diagnostics'] if issue['code'] == 'REQUIREMENT_MISSING')
    assert issue['target']['path'] == ['prompt', 'segments', 'problem']
    assert preview['input']['text'] == 'Frozen prompt'


@pytest.mark.asyncio
async def test_shared_criteria_upgrade_keeps_exact_targets_and_read_only_history(runtime):
    doc, client, url = runtime.document, runtime.client, runtime.url
    scope = {'description': '旧整卡限制', 'condition': '仅雨天', 'phase': '生成前'}
    shared = {'id': 'shared', 'type': 'direction.criterion', 'criterion_id': 'cid', 'name': '同名',
              'source_locator': '原文第 3 段', 'scope': scope, 'acceptance_requirements': [
                  {'id': 'a', 'content': '@视频1 保持安静', 'importance': 'advisory', 'stage': 'pre', 'source': '台词'},
                  {'id': 'b', 'content': '不使用', 'enabled': False}, {'id': 'c', 'content': '  '}]}
    existing = {'id': 'check', 'type': 'review.check', 'name': '同名', 'enabled_categories': [],
                'post_check_categories': ['R01'], 'check_model_id': runtime.model_id, 'disabled_items': ['a']}
    doc['cards'].extend([
        shared, {**shared, 'id': 'alone', 'criterion_id': 'other'},
        {'id': 'second', 'type': 'model.text', 'model_id': runtime.model_id,
         'prompt': {'segments': [{'id': 'body', 'kind': 'text', 'text': 'Second prompt'}]}},
        {'id': 'third', 'type': 'model.image'},
        {'id': 'shot', 'type': 'direction.shot', 'scope': scope, 'productions': [
            {'model_card_id': 'm', 'role': 'text'}, {'model_card_id': 'third', 'role': 'alternative'}]},
        existing])
    doc['edges'] = [{'id': key, 'source_card': 'shared', 'source_port': 'criterion', 'target_card': key,
                     'target_port': 'acceptance_basis'} for key in ('m', 'second')]
    doc['input_order'] = {key: {'acceptance_basis': [key]} for key in ('m', 'second')}
    doc['edges'].append({'id': 'keep', 'source_card': 'm', 'source_port': 'check_basis',
                         'target_card': 'check', 'target_port': 'check_basis'})
    doc['input_order']['check'] = {'check_basis': ['keep']}
    upgraded = await upgrade_prompt(runtime, doc)
    assert upgraded['revision'] == 2
    saved = upgraded['document']
    cards = {card['id']: card for card in saved['cards']}
    assert len(cards) == len(saved['cards']) == 7
    assert existing.items() <= cards['check'].items()
    assert 'scope' not in cards['shot']
    assert cards['shot']['visible_result']['text'] == '适用范围：旧整卡限制\n制作阶段：生成前\n适用条件：仅雨天'
    assert saved['input_order'] == {'shared': {'check_basis': ['m', 'second']}, 'check': {'check_basis': ['keep']}}
    assert [(edge['source_card'], edge['target_card']) for edge in saved['edges']] == [
        ('m', 'shared'), ('second', 'shared'), ('m', 'check')]
    for key in ('shared', 'alone'):
        card = cards[key]
        assert card['type'] == 'review.check' and card['name'] == '同名'
        assert card['legacy_criterion']['scope'] == scope and card['legacy_criterion']['source_locator'] == '原文第 3 段'
        assert [item['id'] for item in card['acceptance_requirements']] == ['a', 'b', 'c']
        for original, item in zip(shared['acceptance_requirements'], card['acceptance_requirements'], strict=True):
            assert original.items() <= item.items() and not item['scope']
    await save_canvas(client, url, saved, 2)
    for target, text in [('m', 'Frozen prompt'), ('second', 'Second prompt')]:
        response = await client.get(url + '/checks/shared' + f'&target_card_id={target}')
        preview = response.raise_for_status().json()['data']
        assert preview['basis']['input']['text'] == text and '旧整卡限制' not in response.text
        item, = [row for row in preview['items'] if row.get('standard')]
        assert item['enabled'] and item['requirement'] == '@视频1 保持安静'
    assert (await client.get(url + '/checks/shared' + '&target_card_id=third')).status_code == 422
    assert (await client.get(url + '/checks/alone' + '&target_card_id=m')).status_code == 422
    cards['shared']['legacy_criterion']['scope']['condition'] = '已篡改'
    response = await client.put(url, json={'expected_revision': 3, 'request_id': 'forge', 'document': saved})
    assert response.status_code == 422
    assert (await client.get(url)).json()['data']['revision'] == 3


@pytest.mark.asyncio
async def test_local_requirements_upgrade_isolates_each_target(runtime, monkeypatch):
    client, url, document = runtime.client, runtime.url, runtime.document
    local = [{'id': 'same', 'content': '重复要求', 'importance': 'advisory', 'source': '局部来源', 'stage': 'pre'},
             {'id': 'unused', 'content': '重复要求', 'enabled': False},
             {'id': 'empty', 'content': '  '}, {'id': 'later', 'content': '生成后检查', 'stage': 'post'}]
    document['cards'][0].update(acceptance_requirements=local, automatic_check={'enabled': True})
    document['cards'].extend([
        {'id': 'second', 'type': 'model.text', 'model_id': runtime.model_id,
         'prompt': {'segments': [{'id': 'p', 'kind': 'text', 'text': '第二个目标'}]},
         'acceptance_requirements': [{'id': 'same', 'content': '重复要求'}]},
        {'id': 'blank', 'type': 'model.video', 'acceptance_requirements': [{'id': 'blank', 'content': '', 'enabled': False}]},
        {'id': 'none', 'type': 'model.image', 'acceptance_requirements': []},
        {'id': 'shared', 'type': 'direction.criterion', 'acceptance_requirements': [{'id': 'same', 'content': '共享要求'}]},
        {'id': 'prior', 'type': 'review.check', 'enabled_categories': ['P06'], 'check_model_id': runtime.model_id,
         'auto_post_check': True},
    ])
    document['edges'] = [{'id': key, 'source_card': 'shared', 'source_port': 'criterion', 'target_card': key,
                          'target_port': 'acceptance_basis'} for key in ('m', 'second')]
    document['edges'].append({'id': 'old', 'source_card': 'm', 'source_port': 'check_basis',
                              'target_card': 'prior', 'target_port': 'check_basis'})
    document['input_order'] = {'prior': {'check_basis': ['old']}, 'm': {'acceptance_basis': ['m']},
                               'second': {'acceptance_basis': ['second']}}
    upgraded = await upgrade_prompt(runtime, document)
    assert upgraded['revision'] == 2
    saved = upgraded['document']
    await save_canvas(client, url, saved, 2)
    reopened = (await client.get(url)).raise_for_status().json()['data']['document']
    cards = {card['id']: card for card in reopened['cards']}
    assert len(cards) == len(reopened['cards']) == 9
    assert all('acceptance_requirements' not in cards[key] for key in ('m', 'second', 'none', 'blank'))
    assert 'automatic_check' not in cards['m'] and 'auto_post_check' not in cards['prior']
    assert cards['prior']['enabled_categories'] == [] and cards['prior']['check_model_id'] == runtime.model_id
    assert cards['shared']['acceptance_requirements'][0]['content'] == '共享要求'
    assert len(reopened['edges']) == 6
    targets = {edge['source_card']: cards[edge['target_card']] for edge in reopened['edges']
               if edge['target_card'] not in ('prior', 'shared')}
    assert set(targets) == {'m', 'second', 'blank'}
    assert len({card['id'] for card in targets.values()}) == 3
    assert [item['id'] for item in targets['m']['acceptance_requirements']] == ['same', 'unused', 'empty', 'later']
    for original, item in zip(local, targets['m']['acceptance_requirements'], strict=True):
        assert original.items() <= item.items()
    assert not targets['blank']['acceptance_requirements'][0]['enabled']
    for key in ('m', 'second'):
        targets[key]['check_model_id'] = runtime.model_id
    await save_canvas(client, url, reopened, 3)
    calls = []

    class Provider:
        def __init__(self, **params):
            pass

        async def ainvoke(self, messages):
            observation = json.loads(messages[1].content)
            calls.append(observation)
            return SimpleNamespace(content=json.dumps({'results': [{
                'item_id': row['item_id'], 'outcome': 'risk', 'message': '待核对', 'submitted_excerpt': observation['text'],
            } for row in observation['requirements']]}))

    monkeypatch.setattr('app.task_worker.build_langchain_chat', Provider)
    worker = TaskWorker(runtime.sessions)
    try:
        for key, text in [('m', 'Frozen prompt'), ('second', '第二个目标')]:
            endpoint = url + '/checks/' + targets[key]['id']
            assert (await client.get(endpoint + '&target_card_id=none')).status_code == 422
            preview = (await client.get(endpoint + f'&check_model_id={runtime.model_id}')).raise_for_status().json()['data']
            assert preview['estimated_calls'] == 1 and preview['basis']['target_card_id'] == key
            response = await client.post(endpoint + '/runs', json={'request_id': key, 'target_card_id': key, 'expected_revision': 4,
                'basis_hash': preview['basis']['basis_hash'], 'expected_calls': 1, 'check_model_id': runtime.model_id})
            response.raise_for_status()
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            assert calls[-1]['text'] == text
            requirement, = calls[-1]['requirements']
            assert requirement['text'] == '重复要求' and requirement['source_card_id'] == targets[key]['id']
        assert len(calls) == 2
    finally:
        worker.text_pool.shutdown(wait=False)
