"""Find, preview and select shared asset images through Streamable HTTP."""
import httpx
import pytest
from tests.test_project_cover_api import PNG
from tests.test_generation_canvas_check_reference_media import solid_png

from tests.support.actor_photos import actor_photos
from app import dependencies
from app.models.llm import Model
from app.models.studio import ActorImage
from tests.canvas_prompt_fixtures import bind_document_prompts
from tests.test_canvas_mcp import AUTHORIZATION
from tests.test_canvas_mcp_generation_runs import create_mcp_app, invoke, mcp_connection
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from tests.test_generation_canvas_runs import runtime  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
async def test_mcp_lists_and_reads_each_shared_asset_category(runtime, monkeypatch):
    monkeypatch.setattr(dependencies, 'async_session_maker', runtime.sessions)
    app = create_mcp_app()
    async with app.router.lifespan_context(app), mcp_connection(app) as mcp, httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url='http://test',
    ) as web:
        for kind in ('actor', 'scene', 'prop', 'costume'):
            path = f'/api/v1/studio/entities/{kind}'
            created = await web.post(path, json={'id': 'shared', 'name': f'Harbor {kind}'})
            assert created.status_code == 201, created.text
            found = await invoke(mcp, 'shared_asset_list', kind=kind, q='Harbor')
            assert [(row['id'], row['name']) for row in found['items']] == [('shared', f'Harbor {kind}')]
            assert await invoke(mcp, 'shared_asset_read', kind=kind, asset_id='shared') == found['items'][0]
            assert not (await invoke(mcp, 'shared_asset_list_images', kind=kind, asset_id='shared'))['items']


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
async def test_mcp_can_select_published_copy_but_cannot_use_project_original(runtime, image_storage, monkeypatch):
    monkeypatch.setattr(dependencies, 'async_session_maker', runtime.sessions)
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.name, model.category = 'image-model', 'image'
        model.capability_profile = {'image_modes': {'edit': {'supported': True}}}

    app = create_mcp_app()
    async with app.router.lifespan_context(app), mcp_connection(app) as mcp, httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url='http://test',
    ) as web:
        entities = '/api/v1/studio/entities'
        actor_path = f'{entities}/actor/project-captain'
        created = await web.post(f'{entities}/actor', json={
            'id': 'project-captain', 'name': 'Private captain', 'project_id': runtime.project_id,
        })
        assert created.status_code == 201, created.text
        original_ids = []
        profile = solid_png((20, 150, 20))
        for angle, pixels in (('FRONT', solid_png((160, 20, 20))), ('LEFT', profile)):
            upload = await web.post('/api/v1/studio/files/upload', files={'file': ('captain.png', pixels, 'image/png')})
            assert upload.status_code == 201, upload.text
            original_id = upload.json()['data']['id']
            original_ids.append(original_id)
            created_image = await web.post(actor_path + '/images', json={'file_id': original_id, 'view_angle': angle})
            assert created_image.status_code == 201, created_image.text

        private = await web.post(f'{entities}/actor', json={
            'id': 'private-actor', 'name': 'Private actor', 'project_id': runtime.project_id,
        })
        assert private.status_code == 201, private.text
        assert not (await invoke(mcp, 'shared_asset_list', kind='actor', q='Private'))['items']
        for tool in ('shared_asset_read', 'shared_asset_list_images'):
            denied = await mcp.call_tool(tool, {'kind': 'actor', 'asset_id': 'private-actor'})
            assert denied.isError and '404' in denied.content[0].text
        assert all('publish' not in tool.name for tool in (await mcp.list_tools()).tools)

        published = await web.post(actor_path + '/publish-to-library', json={
            'name': 'Shared captain', 'expected_profile_images': await actor_photos(web, actor_path),
        })
        assert published.status_code == 201, published.text
        shared_id = published.json()['data']['id']
        summary = await invoke(mcp, 'shared_asset_read', kind='actor', asset_id=shared_id)
        assert summary['name'] == 'Shared captain'
        assert not {'project_id', 'source_id', 'source_character_id', 'references'} & summary.keys()
        found = await invoke(mcp, 'shared_asset_list', kind='actor', q='captain')
        assert [item['id'] for item in found['items']] == [shared_id]

        # Neither direction of a new cross-scope binding is legal.
        legacy = await web.post(f'{entities}/actor/{shared_id}/images', json={
            'file_id': original_ids[0], 'view_angle': 'BACK',
        })
        assert legacy.status_code == 403, legacy.text
        original = await web.post('/api/v1/studio/files/upload', files={'file': ('back.png', PNG, 'image/png')})
        back = original.json()['data']['id']
        photo = {'file_id': back, 'view_angle': 'BACK'}
        shared = await web.post(f'{entities}/actor/{shared_id}/images', json=photo)
        assert shared.status_code == 201, shared.text
        blocked = await web.post(actor_path + '/images', json=photo)
        assert blocked.status_code == 403, blocked.text
        # Seed a legacy dual-use member to verify that MCP still hides the shared original.
        async with runtime.sessions.begin() as db:
            db.add(ActorImage(actor_id='project-captain', **photo))
        images = (await invoke(mcp, 'shared_asset_list_images', kind='actor', asset_id=shared_id))['items']
        assert sorted(image['view_angle'] for image in images) == ['FRONT', 'LEFT']
        selected = next(image for image in images if image['view_angle'] == 'LEFT')
        assert not selected['is_primary'] and selected['is_view_default']
        assert selected['file_id'] not in original_ids
        assert (await web.get(selected['preview_path'])).status_code == 401
        private_path = selected['preview_path'].replace(selected['file_id'], original_ids[0])
        assert (await web.get(private_path, headers=AUTHORIZATION)).status_code == 404
        preview = await web.get(selected['preview_path'], headers=AUTHORIZATION)
        assert preview.status_code == 200 and preview.content == profile

        canvas = await invoke(mcp, 'canvas_create_free', command={'name': 'Select an asset image'})
        ref, document = canvas['canvas_ref'], canvas['document']
        document['cards'] += [
            {'id': 'asset-image', 'type': 'content.image', 'file_id': selected['file_id']},
            {'id': 'generator', 'type': 'model.image', 'model_id': runtime.model_id,
             'config': {'count': 1, 'target_ratio': '1:1', 'resolution_profile': 'standard'},
             'prompt': {'segments': [
                 {'id': 'text', 'kind': 'text', 'text': 'Captain on deck'},
                 {'id': 'reference', 'kind': 'reference', 'source': {
                     'canvas_id': canvas['id'], 'card_id': 'asset-image', 'port_id': 'image', 'position': 0,
                 }},
             ]}},
        ]
        document['edges'].append({
            'id': 'asset-reference', 'source_card': 'asset-image', 'source_port': 'image',
            'target_card': 'generator', 'target_port': 'image',
        })
        document['input_order']['generator'] = {'image': ['asset-reference']}
        document = bind_document_prompts(document)
        await invoke(mcp, 'canvas_save', canvas_ref=ref, command={
            'request_id': 'shared-reference', 'expected_revision': canvas['revision'], 'document': document,
        })
        compiled = await invoke(mcp, 'canvas_precheck', canvas_ref=ref, command={'card_id': 'generator'})
        assert compiled['can_run'], compiled['diagnostics']
        assert [item['file_id'] for item in compiled['input']['media']] == [selected['file_id']]
        saved = await invoke(mcp, 'canvas_read', canvas_ref=ref)
        assert saved['document']['cards'][0]['file_id'] == selected['file_id']
        document['cards'][0]['file_id'] = original_ids[0]
        denied = await mcp.call_tool('canvas_save', {'canvas_ref': ref, 'command': {
            'request_id': 'private-reference', 'expected_revision': saved['revision'], 'document': document,
        }})
        assert denied.isError and 'INVALID_MEDIA_FILE' in denied.content[0].text
        assert (await invoke(mcp, 'shared_asset_list_images', kind='actor', asset_id=shared_id))['items'] == images
        # Removing a shared member revokes its scoped preview while Studio handles the saved file normally.
        path = f'{entities}/actor/{shared_id}/images/{selected["id"]}'
        check = await web.get(path + "/removal")
        params = {"review": check.json()["data"]["review"]}
        removed = await web.delete(path, params=params)
        assert removed.is_success, removed.text
        assert (await web.get(selected['preview_path'], headers=AUTHORIZATION)).status_code == 404
