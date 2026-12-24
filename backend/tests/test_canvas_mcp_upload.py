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

@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
async def test_mcp_stops_replaying_upload_after_project_use(runtime, image_storage, monkeypatch):
    """已签发的上传与完成查回也不能在文件成为项目专属后继续取得它。"""
    monkeypatch.setattr(dependencies, 'async_session_maker', runtime.sessions)
    app = create_mcp_app()
    async with app.router.lifespan_context(app), mcp_connection(app) as mcp, httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url='http://test',
    ) as http:
        ref = (await invoke(mcp, 'canvas_create_free', command={'name': '本地素材'}))['canvas_ref']
        args = {'canvas_ref': ref, 'upload': {
            'request_id': 'local-image', 'filename': 'photo.png', 'media_type': 'image',
            'size_bytes': 5, 'sha256': sha256(b'photo').hexdigest(),
        }}
        pending = (await invoke(mcp, 'canvas_prepare_upload', **args))['result']
        async def submit():
            return await http.post(pending['upload_path'], headers=pending['headers'],
                                   files={'file': ('photo.png', b'photo')})
        uploaded = await submit()
        assert uploaded.status_code == 200
        file_id = uploaded.json()['file_id']
        preview = f'/mcp/media/{file_id}'
        assert (await http.get(preview, headers=AUTHORIZATION)).content == b'photo'
        entities = '/api/v1/studio/entities/character'
        created = await http.post(entities, json={'id': 'role', 'project_id': runtime.project_id, 'name': '角色'})
        assert created.status_code == 201, created.text
        added = await http.post(entities + '/role/images', json={'file_id': file_id, 'view_angle': 'FRONT'})
        assert added.status_code == 201, added.text
        assert (await http.get(preview, headers=AUTHORIZATION)).status_code == 404
        assert (await mcp.call_tool('canvas_prepare_upload', args)).isError
        assert (await submit()).status_code == 404


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
async def test_mcp_pending_upload_checks_original_member_and_expiry(runtime, image_storage, monkeypatch):
    from app.canvas_mcp import tools, uploads
    from app.core.identity import SingleUserIdentityProvider, UserIdentity

    class ChangedMember(SingleUserIdentityProvider):
        async def current(self):
            principal = await super().current()
            return principal.model_copy(update={'user': UserIdentity(user_id='other', display_name='Other')})

    monkeypatch.setattr(dependencies, 'async_session_maker', runtime.sessions)
    app = create_mcp_app()
    async with app.router.lifespan_context(app), mcp_connection(app) as mcp, httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url='http://test',
    ) as http:
        ref = (await invoke(mcp, 'canvas_create_free', command={'name': '传输中换人'}))['canvas_ref']
        pending = (await invoke(mcp, 'canvas_prepare_upload', canvas_ref=ref, upload={
            'request_id': 'first', 'filename': 'photo.png', 'media_type': 'image',
            'size_bytes': 5, 'sha256': sha256(b'photo').hexdigest(),
        }))['result']

        async def submit():
            return await http.post(pending['upload_path'], headers=pending['headers'],
                                   files={'file': ('photo.png', b'photo')})

        now = uploads.time()
        with monkeypatch.context() as clock:
            clock.setattr(uploads, 'time', lambda: now + 901)
            assert (await submit()).status_code == 401
        with monkeypatch.context() as moved:
            moved.setattr(tools, 'get_identity_provider', ChangedMember)
            assert (await submit()).status_code == 403
        assert not image_storage
        assert (await submit()).status_code == 200
