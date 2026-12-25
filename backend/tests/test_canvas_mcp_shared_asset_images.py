"""Create shared asset image members using verified media sources."""
from datetime import UTC, datetime
from hashlib import sha256

import httpx
import pytest

from tests.test_canvas_mcp import AUTHORIZATION
from tests.test_project_cover_api import PNG
from tests.test_generation_canvas_check_reference_media import solid_png

from app.models.studio import FileItem
from tests.test_canvas_mcp_generation_runs import invoke, mcp_connection
from tests.test_canvas_mcp_model_discovery import generated_mcp_video, image_storage, runtime  # noqa: F401


async def upload_image(mcp, web, ref):
    pixels = solid_png((90, 20, 150))
    pending = (await invoke(mcp, 'canvas_prepare_upload', canvas_ref=ref, upload={
        'request_id': 'asset-reference', 'filename': 'asset.png', 'media_type': 'image',
        'size_bytes': len(pixels), 'sha256': sha256(pixels).hexdigest(),
    }))['result']
    reply = await web.request(pending['method'], pending['upload_path'], headers=pending['headers'],
                              files={pending['file_field']: ('asset.png', pixels)})
    assert reply.status_code == 200, reply.text
    return reply.json()['file_id']


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
@pytest.mark.parametrize('generated_mcp_video', [pytest.param(PNG, id='png')], indirect=True)
async def test_mcp_creates_and_reuses_shared_assets_from_free_canvas_images(generated_mcp_video):
    app, ref, _, _ = generated_mcp_video
    async with mcp_connection(app) as mcp, httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url='http://test',
    ) as web:
        output = await invoke(mcp, 'canvas_card_outputs', canvas_ref=ref, card_id='image')
        generated = output['outputs'][0]['file_id']
        uploaded = await upload_image(mcp, web, ref)
        for kind in ('actor', 'scene', 'prop', 'costume'):
            command = {
                'id': f'images-{kind}', 'kind': kind, 'name': f'Multi-view {kind}',
                'images': [{'file_id': file_id, 'canvas_ref': ref, 'view_angle': angle}
                           for file_id, angle in ((uploaded, 'LEFT'), (generated, 'FRONT'), (generated, 'LEFT'))],
            }
            if kind == 'actor':
                rejected = await mcp.call_tool('shared_asset_create_from_images', {
                    'command': {**command, 'kind': 'character'},
                })
                assert rejected.isError and 'kind' in rejected.content[0].text
            asset = await invoke(mcp, 'shared_asset_create_from_images', command=command)
            assert asset['id'] == command['id']
            assert await invoke(mcp, 'shared_asset_create_from_images', command=command) == asset
            found = await invoke(mcp, 'shared_asset_list', kind=kind, q=command['name'])
            assert found['items'] == [asset]
            rows = (await invoke(mcp, 'shared_asset_list_images', kind=kind, asset_id=asset['id']))['items']
            assert [(row['file_id'], row['view_angle'], row['is_primary'], row['is_view_default']) for row in rows] == [
                (uploaded, 'LEFT', True, True), (generated, 'FRONT', False, True), (generated, 'LEFT', False, False),
            ]
        assert (await web.get(rows[2]['preview_path'], headers=AUTHORIZATION)).content == PNG

        selected = rows[2]['file_id']
        target = await invoke(mcp, 'canvas_create_free', command={'name': 'Shared references'})
        document = target['document']
        document['cards'].append({'id': 'reference', 'type': 'content.image', 'file_id': selected})
        await invoke(mcp, 'canvas_save', canvas_ref=target['canvas_ref'], command={
            'request_id': 'select-shared', 'expected_revision': target['revision'], 'document': document,
        })
        current = await invoke(mcp, 'canvas_read', canvas_ref=target['canvas_ref'])
        assert current['document']['cards'][0]['file_id'] == selected

        # A file that is a shared member can also be used without a canvas source.
        command = {'id': 'one-image', 'kind': 'prop', 'name': 'One image prop',
                   'images': [{'file_id': selected, 'view_angle': 'FRONT'}]}
        assert (await invoke(mcp, 'shared_asset_create_from_images', command=command))['id'] == 'one-image'


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
async def test_mcp_rejects_ineligible_image_without_creating_asset(runtime, generated_mcp_video):
    app, ref, video_id, _ = generated_mcp_video
    async with mcp_connection(app) as mcp, httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url='http://test',
    ) as web:
        output = await invoke(mcp, 'canvas_card_outputs', canvas_ref=ref, card_id='image')
        generated = output['outputs'][0]['file_id']
        uploaded = await upload_image(mcp, web, ref)
        async with runtime.sessions.begin() as db:
            file = await db.get(FileItem, uploaded)
            file.deleted_at = datetime.now(UTC)
        original = await web.post('/api/v1/studio/files/upload', data={
            'project_id': runtime.project_id, 'usage_kind': 'upload',
        }, files={'file': ('private.png', b'private pixels', 'image/png')})
        assert original.status_code == 201, original.text
        private_id = original.json()['data']['id']
        unscoped = await web.post('/api/v1/studio/files/upload', files={'file': ('generic.png', b'pixels', 'image/png')})
        assert unscoped.status_code == 201, unscoped.text
        unscoped_id = unscoped.json()['data']['id']
        path = '/api/v1/studio/entities/prop'
        assert (await web.post(path, json={'id': 'legacy', 'name': 'Legacy prop'})).status_code == 201
        assert (await web.post(f'{path}/legacy/images', json={'file_id': private_id, 'view_angle': 'BACK'})).status_code == 403
        accepted = {'file_id': generated, 'canvas_ref': ref, 'view_angle': 'FRONT'}
        command = {'id': 'new-prop', 'kind': 'prop', 'name': 'New prop'}
        for rejected in (
            {'file_id': private_id, 'view_angle': 'LEFT'},
            {'file_id': unscoped_id, 'canvas_ref': ref, 'view_angle': 'LEFT'},
            {'file_id': uploaded, 'canvas_ref': ref, 'view_angle': 'LEFT'},
            {'file_id': video_id, 'canvas_ref': ref, 'view_angle': 'LEFT'},
            {**accepted, 'view_angle': 'RIGHT'},
        ):
            response = await mcp.call_tool('shared_asset_create_from_images', {'command': {
                **command, 'images': [accepted, rejected],
            }})
            assert response.isError and 'images' in response.content[0].text
            assert not (await invoke(mcp, 'shared_asset_list', kind='prop', q=command['name']))['items']

        request = {**command, 'images': [accepted]}
        created = await invoke(mcp, 'shared_asset_create_from_images', command=request)
        conflict = await mcp.call_tool('shared_asset_create_from_images', {'command': {
            **request, 'name': 'Overwrite',
        }})
        assert conflict.isError
        assert await invoke(mcp, 'shared_asset_read', kind='prop', asset_id=command['id']) == created
