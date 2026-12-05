"""Upload local bytes through the location advertised by the MCP tool."""
import asyncio
from hashlib import sha256

import httpx
import pytest

from app import dependencies
from tests.test_canvas_mcp import AUTHORIZATION, create_mcp_app
from tests.test_canvas_mcp_generation_runs import invoke, mcp_connection
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from tests.test_generation_canvas_runs import runtime  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
async def test_mcp_upload_recovers_same_file_and_binds_local_media(runtime, image_storage, monkeypatch):
    monkeypatch.setattr(dependencies, 'async_session_maker', runtime.sessions)
    app = create_mcp_app()
    transport = httpx.ASGITransport(app=app, root_path='/jellyfish')
    async with app.router.lifespan_context(app), mcp_connection(app, transport=transport) as mcp, httpx.AsyncClient(
        transport=transport, base_url='http://test',
    ) as http:
        free = await invoke(mcp, 'canvas_create_free', command={'name': '本地素材'})
        ref = free['canvas_ref']
        cards = []
        for kind, filename in [('image', 'frame.png'), ('video', 'clip.mp4'), ('audio', 'sound.wav')]:
            content = kind.encode()
            args = {'canvas_ref': ref, 'upload': {
                'request_id': kind, 'filename': filename, 'media_type': kind,
                'size_bytes': len(content), 'sha256': sha256(content).hexdigest(),
            }}
            pending = (await invoke(mcp, 'canvas_prepare_upload', **args))['result']
            assert pending['kind'] == 'pending'
            assert pending['upload_path'].startswith('/jellyfish/')

            async def transmit(body):
                return await http.request(pending['method'], pending['upload_path'], headers=pending['headers'],
                                          files={pending['file_field']: (filename, body)})

            assert (await http.post(pending['upload_path'],
                                    files={pending['file_field']: (filename, content)})).status_code == 401
            same_length_wrong_bytes = content.upper()
            assert (await transmit(same_length_wrong_bytes)).status_code == 422
            assert (await transmit(content + b'1')).status_code == 422
            assert (await invoke(mcp, 'canvas_prepare_upload', **args))['result']['kind'] == 'pending'
            first, duplicate = await asyncio.gather(transmit(content), transmit(content))
            assert first.is_success, first.text
            assert duplicate.is_success, duplicate.text
            file_id = first.json()['file_id']
            assert duplicate.json()['file_id'] == file_id
            assert (await invoke(mcp, 'canvas_prepare_upload', **args))['result'] == {
                'kind': 'complete', 'file_id': file_id,
            }
            args['upload']['sha256'] = sha256(content.upper()).hexdigest()
            rejected = await mcp.call_tool('canvas_prepare_upload', args)
            assert rejected.isError and 'UPLOAD_REQUEST_CONFLICT' in rejected.content[0].text
            cards.append({'id': kind, 'type': f'content.{kind}', 'file_id': file_id})

        document = {**free['document'], 'cards': cards}
        await invoke(mcp, 'canvas_save', canvas_ref=ref,
                     command={'request_id': 'bind', 'expected_revision': 0, 'document': document})
        saved = await invoke(mcp, 'canvas_read', canvas_ref=ref)
        assert [card['file_id'] for card in saved['document']['cards']] == [card['file_id'] for card in cards]
        path = '/jellyfish/api/v1/studio/files/' + cards[0]['file_id']
        assert (await http.delete(path)).status_code == 409
        await invoke(mcp, 'canvas_save', canvas_ref=ref, command={
            'request_id': 'unbind', 'expected_revision': saved['revision'], 'document': {**document, 'cards': []},
        })
        deleted = await http.delete(path)
        assert deleted.is_success, deleted.text
        available = await invoke(mcp, 'canvas_list_media', media_type='image')
        assert not available['items']



@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['app-handler'], indirect=True)
async def test_mcp_upload_rejects_project_canvas_before_issuing_transfer(runtime, monkeypatch):
    monkeypatch.setattr(dependencies, 'async_session_maker', runtime.sessions)
    app = create_mcp_app()
    async with app.router.lifespan_context(app), mcp_connection(app) as mcp:
        upload = {
            'request_id': 'project', 'filename': 'frame.png', 'media_type': 'image',
            'size_bytes': 1, 'sha256': sha256(b'x').hexdigest(),
        }
        for ref in ({'canvas_id': runtime.canvas_id}, {
            'canvas_id': runtime.canvas_id, 'project_id': runtime.project_id,
        }):
            result = await mcp.call_tool('canvas_prepare_upload', {'canvas_ref': ref, 'upload': upload})
            assert result.isError


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
async def test_concurrent_changed_upload_preserves_original_file(runtime, image_storage, monkeypatch):
    monkeypatch.setattr(dependencies, 'async_session_maker', runtime.sessions)
    app = create_mcp_app()
    async with app.router.lifespan_context(app), mcp_connection(app) as mcp, httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url='http://test',
    ) as http:
        free = await invoke(mcp, 'canvas_create_free', command={'name': 'Upload race'})

        async def prepare(body):
            return (await invoke(mcp, 'canvas_prepare_upload', canvas_ref=free['canvas_ref'], upload={
                'request_id': 'one-request', 'filename': 'reference.png', 'media_type': 'image',
                'size_bytes': len(body), 'sha256': sha256(body).hexdigest(),
            }))['result']

        contents = (b'first', b'other')
        two_attempts = [await prepare(body) for body in contents]
        responses = await asyncio.gather(*(http.post(
            attempt['upload_path'], headers=attempt['headers'],
            files={attempt['file_field']: ('reference.png', body)},
        ) for attempt, body in zip(two_attempts, contents)))
        assert sorted(response.status_code for response in responses) == [200, 409]
        winner = next(index for index, response in enumerate(responses) if response.is_success)
        result = await prepare(contents[winner])
        assert result == {'kind': 'complete', 'file_id': responses[winner].json()['file_id']}
        listing = await invoke(mcp, 'canvas_list_media')
        only_file, = listing['items']
        assert only_file['file_id'] == result['file_id']
        original = await http.get(only_file['preview_path'], headers=AUTHORIZATION)
        assert original.content == contents[winner]
