"""Find, download and decode canvas originals through an external MCP client."""
from io import BytesIO
import subprocess
from zipfile import ZipFile

import httpx
import pytest
from tests.test_generation_canvas_images import result_png

from app.models.generation_canvas import CanvasRun, CanvasRunNode
from app.models.studio import FileItem
from app.models.studio_file_usages import FileUsage
from app.services.generation_canvas import file_export
from tests.test_canvas_mcp_generation_runs import invoke, mcp_connection
from tests.test_canvas_mcp_model_discovery import generated_mcp_video, image_storage, runtime  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
async def test_mcp_exports_decodable_video_and_multiple_originals(generated_mcp_video, tmp_path, monkeypatch):
    app, ref, video_id, mp4_bytes = generated_mcp_video
    monkeypatch.setattr(file_export, 'gettempdir', lambda: str(tmp_path))
    transport = httpx.ASGITransport(app=app, root_path='/jellyfish')
    async with mcp_connection(app, transport=transport) as mcp, httpx.AsyncClient(
        transport=transport, base_url='http://test',
    ) as http:
        history = await invoke(mcp, 'canvas_list_files', canvas_ref=ref, media_type='video', source_card_id='video')
        assert [item['file_id'] for item in history['items']] == [video_id]
        assert history['items'][0]['used_by'][0]['reasons'] == ['current_output']
        prepared = await invoke(mcp, 'canvas_export_files', canvas_ref=ref, file_ids=[video_id])
        path = prepared['download_path']
        assert path.startswith('/jellyfish/')
        url = prepared['download_url']
        assert url == f'http://test{path}'
        assert prepared['expires_in_seconds'] == 900
        download = await http.get(url)
        assert download.status_code == 200, download.text
        assert download.headers['content-disposition'].startswith('attachment;')
        assert download.content == mp4_bytes
        clip = tmp_path / 'download.mp4'
        clip.write_bytes(download.content)
        subprocess.run(['ffmpeg', '-v', 'error', '-xerror', '-i', str(clip), '-f', 'null', '-'], check=True)
        assert (await http.get(url)).status_code == 404

        originals = await invoke(mcp, 'canvas_list_files', canvas_ref=ref, page_size=1)
        next_page = await invoke(mcp, 'canvas_list_files', canvas_ref=ref, page=2, page_size=1)
        ids = [page['items'][0]['file_id'] for page in (originals, next_page)]
        assert len(set(ids)) == 2 and video_id in ids
        expired = await invoke(mcp, 'canvas_export_files', canvas_ref=ref, file_ids=ids)
        real_time = file_export.time
        with monkeypatch.context() as now:
            now.setattr(file_export, 'time', lambda: real_time() + 901)
            assert (await http.get(expired['download_url'])).status_code == 404
        retry = await invoke(mcp, 'canvas_export_files', canvas_ref=ref, file_ids=ids)
        archive = await http.get(retry['download_url'])
        assert archive.headers['content-type'] == 'application/zip'
        with ZipFile(BytesIO(archive.content)) as zip_file:
            assert {zip_file.read(name) for name in zip_file.namelist()} == {mp4_bytes, result_png(b'boat-image')}


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
async def test_mcp_shows_historical_media_but_refuses_foreign_originals(runtime, generated_mcp_video):
    app, ref, video_id, _ = generated_mcp_video
    async with runtime.sessions.begin() as db:
        db.add_all([
            FileItem(tenant_id='default', id='historical-video', type='video', name='older video', content_type='video/mp4',
                     storage_key='test/historical.mp4', tags=[]),
            FileItem(tenant_id='default', id='outside-video', type='video', name='outside', content_type='video/mp4',
                     storage_key='test/outside.mp4', tags=[]),
            FileItem(tenant_id='default', id='project-original', type='image', name='private image', content_type='image/png',
                     storage_key='test/private.png', tags=[]),
            CanvasRun(id='historical-run', canvas_id=ref['canvas_id'], revision=1, lifecycle='finished'),
            CanvasRun(id='outside-run', canvas_id=runtime.canvas_id, revision=0, lifecycle='finished'),
        ])
        await db.flush()
        db.add_all([
            CanvasRunNode(id='historical-node', run_id='historical-run', canvas_id=ref['canvas_id'], card_id='video',
                          status='succeeded', basis={}, basis_hash='0',
                          outputs=[{'modality': 'video', 'file_id': 'historical-video'}]),
            CanvasRunNode(id='outside-node', run_id='outside-run', canvas_id=runtime.canvas_id, card_id='outside-card',
                          status='succeeded', basis={}, basis_hash='0',
                          outputs=[{'modality': 'video', 'file_id': 'outside-video'}]),
            FileUsage(file_id='project-original', project_id=runtime.project_id, usage_kind='canvas_content',
                      source_ref='project-card'),
        ])
    async with mcp_connection(app) as client:
        history = await invoke(client, 'canvas_list_files', canvas_ref=ref, media_type='video', source_card_id='video')
        assert {item['file_id']: item['used_by'] for item in history['items']} == {
            video_id: [{'card_id': 'video', 'name': '视频生成卡', 'reasons': ['current_output']}],
            'historical-video': [],
        }
        for foreign in ('outside-video', 'project-original'):
            result = await client.call_tool('canvas_export_files', {
                'canvas_ref': ref, 'file_ids': [video_id, foreign],
            })
            assert result.isError and 'CANVAS_EXPORT_SCOPE' in result.content[0].text
