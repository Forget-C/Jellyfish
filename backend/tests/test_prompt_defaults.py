"""Template management and asset generation against the public API."""
import asyncio
import base64
import json
from io import BytesIO
from uuid import uuid4

import httpx
import pytest
from fastapi import Request
from PIL import Image, PngImagePlugin

from app.api.tenant import get_tenant_db
from app.api.permissions import get_permission_policy
from app.core.identity import SingleUserIdentityProvider
from app.core.tenant_access import TenantAccess
from app.main import app
from app.models.task import Task
from app.scripts.seed_system_data import _execute_seed
from app.task_worker import TaskWorker
from tests.test_database_baseline_business import LLM, STUDIO, baseline_client, data, finish_task, image_storage


@pytest.mark.asyncio
async def test_template_switch_cancel_and_repeat(baseline_client):
    client, _ = baseline_client
    path = STUDIO + '/prompts'
    category = 'frame_head_prompt'

    async def create(name):
        return await data(client.post(path, json={'name': name, 'category': category,
                                                  'content': name, 'is_default': True}), 201)

    first = await create(uuid4().hex)
    second = await create(uuid4().hex)

    async def defaults():
        result = await data(client.get(path, params={'category': category, 'is_default': True}))
        return [item['id'] for item in result['items']]

    assert await defaults() == [second['id']]
    target = path + '/' + second['id']
    denied = await client.patch(target, json={'is_default': False})
    assert denied.status_code == 409
    assert '请先将同类别的其他模板设为默认' in denied.text
    repeated = await data(client.patch(target, json={'is_default': True}))
    assert repeated['version'] == second['version']
    for winner in (first, second):
        await data(client.patch(path + '/' + winner['id'], json={'is_default': True}))
        assert await defaults() == [winner['id']]
    both = await asyncio.gather(*(client.patch(path + '/' + row['id'], json={'is_default': True})
                                  for row in (first, second)))
    assert [response.status_code for response in both] == [200, 200]
    assert await defaults() in ([first['id']], [second['id']])


@pytest.mark.asyncio
async def test_seeded_template_reaches_image_provider(baseline_client, image_storage):
    """Render, submit and execute real asset tasks. Only storage and the provider are local doubles."""
    client, sessions = baseline_client
    engine = sessions.kw['bind']
    async def seed():
        async with engine.begin() as connection:
            await _execute_seed(connection, dry_run=False)

    await seed()
    project = uuid4().hex
    await data(client.post(STUDIO + '/projects', json={'id': project, 'name': '模板验收', 'style': '真人都市'}), 201)
    model = uuid4().hex
    await data(client.post(LLM + '/providers', json={'id': model, 'provider_key': 'openai', 'name': model,
        'base_url': 'https://image.test/v1', 'api_key': 'stub', 'status': 'active'}), 201)
    await data(client.post(LLM + '/models', json={'id': model, 'name': 'gpt-image-1',
        'category': 'image', 'provider_id': model}), 201)

    settings_path = LLM + '/model-settings'
    previous = (await data(client.get(settings_path)))['default_image_model_id']
    await data(client.put(settings_path, json={'default_image_model_id': model}))
    received = []
    originals = {}

    def record(request):
        prompt = json.loads(request.content)['prompt']
        received.append(prompt)
        # Return a decodable original while retaining the exact prompt for each task.
        metadata = PngImagePlugin.PngInfo()
        metadata.add_itxt('prompt', prompt)
        image = BytesIO()
        Image.new('RGB', (16, 16), 'teal').save(image, 'PNG', pnginfo=metadata)
        originals[prompt] = image.getvalue()
        return httpx.Response(200, json={'data': [{'b64_json': base64.b64encode(originals[prompt]).decode()}]})

    async def slot(kind, angle, **fields):
        asset = uuid4().hex
        resource = {'id': asset, 'name': '主体' + asset, 'project_id': project, **fields}
        await data(client.post(f'{STUDIO}/entities/{kind}', json=resource), 201)
        if kind == 'actor':
            return kind, asset, resource
        image = await data(client.post(f'{STUDIO}/entities/{kind}/{asset}/images', json={'view_angle': angle}), 201)
        return kind, asset, image['id']

    async def render(target):
        kind, asset, image = target
        if kind == 'actor':
            return await data(client.post(f'{STUDIO}/generation-prompts/assets/draft/render', json={
                'asset_type': kind, 'view_angle': 'FRONT', 'resource': image,
            }))
        return await data(client.post(f'{STUDIO}/generation-prompts/assets/{kind}/{asset}/slots/{image}/render', json={}))

    async def submit(target, snapshot):
        kind, asset, image = target
        if kind == 'actor':
            result = await data(client.post(f'{STUDIO}/generation-tasks/projects/{project}/appearance-candidates', json={
                'source_actor_id': asset, 'appearance': snapshot['execution_prompt'],
            }), 201)
            return result['task_id']
        prefix = f'assets/{kind}'
        audit = {k: snapshot[k] for k in ('render_id', 'execution_prompt', 'template_id', 'template_version')}
        audit.update(variables=snapshot['variables_snapshot'], reference_file_ids=[])
        result = await data(client.post(f'{STUDIO}/generation-tasks/{prefix}/{asset}/slots/{image}/tasks', json={
            'model_id': model, 'render_id': snapshot['render_id'], 'execution_prompt': snapshot['execution_prompt'],
            'operation_input': {'kind': 'image_generation'}, 'media': {'references': []}, 'asset_prompt_audit': audit,
        }), 201)
        async with sessions() as session:
            task = await session.get(Task, result['task_id'])
            assert task.input_snapshot['asset_prompt_audit'] == audit
        return result['task_id']

    # 角色档案已停写，仍可核对角色模板草稿，不能为此新建槽位或投递任务。
    role = {'id': uuid4().hex, 'name': '角色', 'project_id': project, 'description': '短发角色'}
    await data(client.post(f'{STUDIO}/entities/character', json=role), 201)
    blocked = await client.post(f"{STUDIO}/entities/character/{role['id']}/images", json={'view_angle': 'FRONT'})
    assert blocked.status_code == 409
    draft = await data(client.post(f'{STUDIO}/generation-prompts/assets/draft/render', json={
        'asset_type': 'character', 'view_angle': 'FRONT', 'resource': role,
    }))
    assert 'Character identity' in draft['execution_prompt']
    assert draft['template_id'] == 'system_character_image' and draft['template_version'] == 1

    jobs = []
    for kind, angle, fields, marker in (
        ('actor', 'FRONT', {'hair': '黑发'}, 'Identity portrait'),
        ('prop', 'FRONT', {'shape': '圆形'}, 'Product design'),
        ('costume', 'FRONT', {'structure': '长裙'}, 'Costume design'),
        ('scene', 'FRONT', {'spatial_layout': '左侧靠窗'}, '左侧靠窗'),
        ('scene', 'BACK', {'spatial_layout': '右侧靠窗'}, '右侧靠窗'),
    ):
        target = await slot(kind, angle, **fields)
        snapshot = await render(target)
        assert marker in snapshot['execution_prompt']
        assert snapshot['template_id'] == (None if kind == 'scene' else f'system_{kind}_image')
        assert snapshot['template_version'] == (None if kind == 'scene' else 1)
        jobs.append((await submit(target, snapshot), snapshot['execution_prompt']))
        if kind == 'actor':
            actor, original = target, snapshot

    path = STUDIO + '/prompts'
    system_path = path + '/system_actor_image'
    system = await data(client.get(system_path))
    try:
        choices = []
        for marker in ('模板甲', '模板乙'):
            custom = await data(client.post(path, json={'name': marker, 'content': marker + system['content'],
                'category': 'actor_image', 'is_default': True}), 201)
            choices.append(custom)
            shot = await render(actor)
            assert shot['template_id'] == custom['id'] and marker in shot['execution_prompt']
            assert shot['render_id'] != original['render_id']
            jobs.append((await submit(actor, shot), shot['execution_prompt']))
        await seed()
        await seed()
        denied = await client.patch(path + '/' + choices[-1]['id'], json={'is_default': False})
        assert denied.status_code == 409
        after = await render(actor)
        assert after['template_id'] == choices[-1]['id']
        assert after['execution_prompt'] == shot['execution_prompt']
        jobs.append((await submit(actor, after), after['execution_prompt']))
        pinned = await slot('actor', 'FRONT', hair='白发', prompt_template_id=choices[0]['id'])
        fixed = await render(pinned)
        assert fixed['template_id'] == choices[0]['id'] and '模板甲' in fixed['execution_prompt']
        jobs.append((await submit(pinned, fixed), fixed['execution_prompt']))
        for first, last in (choices, reversed(choices)):
            await overlapping_switches(client, sessions, path, first, last)
            defaults = await data(client.get(path, params={'category': 'actor_image', 'is_default': True}))
            winner, = defaults['items']
            assert winner['id'] == last['id']
            next_shot = await render(actor)
            assert next_shot['template_id'] == last['id'] and last['name'] in next_shot['execution_prompt']
            jobs.append((await submit(actor, next_shot), next_shot['execution_prompt']))
    finally:
        await data(client.put(settings_path, json={'default_image_model_id': previous}))
        await data(client.patch(system_path, json={'is_default': True}))

    async with httpx.AsyncClient(transport=httpx.MockTransport(record)) as external:
        worker = TaskWorker(sessions, client=external)
        try:
            for task_id, prompt in jobs:
                result = await finish_task(client, worker, task_id)
                file_id = result['outputs'][0]['file_id']
                response = await client.get(f'{STUDIO}/files/{file_id}/download')
                assert response.status_code == 200 and response.content == originals[prompt]
                with Image.open(BytesIO(response.content)) as original_image:
                    original_image.load()
                    assert original_image.info['prompt'] == prompt
        finally:
            worker.text_pool.shutdown(wait=True)
    assert sorted(received) == sorted(prompt for _, prompt in jobs)

async def overlapping_switches(client, sessions, path, first, last):
    """Hold the first API transaction open until a second request has its own connection."""
    holding, competing = asyncio.Event(), asyncio.Event()

    access = TenantAccess(await SingleUserIdentityProvider().current(), sessions.kw["bind"],
                          policy=get_permission_policy())

    async def separate_transactions(request: Request):
        async with access.sessions().begin() as session:
            await session.get(Task, "connection-probe")
            if request.headers['switch-order'] == 'last':
                competing.set()
            yield session
            if request.headers['switch-order'] == 'first':
                holding.set()
                await asyncio.wait_for(competing.wait(), timeout=5)

    async def switch(row, order):
        if order == 'last':
            await asyncio.wait_for(holding.wait(), timeout=5)
        return await client.patch(path + '/' + row['id'], json={'is_default': True}, headers={'switch-order': order})

    app.dependency_overrides[get_tenant_db] = separate_transactions
    try:
        responses = await asyncio.gather(switch(first, 'first'), switch(last, 'last'))
        assert [r.status_code for r in responses] == [200, 200]
    finally:
        del app.dependency_overrides[get_tenant_db]
