"""Test canvas original export through its HTTP boundary."""

import asyncio
from datetime import datetime
from io import BytesIO
from zipfile import ZipFile

import httpx
import pytest

from app import dependencies
from app.api.identity import current_principal, get_identity_provider
from app.api.permissions import get_permission_policy
from app.core.identity import InvalidMembership, Principal, SingleUserIdentityProvider, TenantMembership, UserIdentity
from app.core import storage
from app.models.generation_canvas import CanvasRun, CanvasRunNode
from app.models.studio import FileItem, FileUsage
from app.services.generation_canvas import file_export
from tests.canvas_urls import seed_scene_canvas
from tests.test_canvas_mcp import create_mcp_app
from tests.test_canvas_mcp_generation_runs import invoke, mcp_connection
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401


@pytest.mark.asyncio
async def test_mixed_canvas_file_export_does_not_deliver_an_archive(canvas_client, monkeypatch, tmp_path):
    monkeypatch.setattr(file_export, 'gettempdir', lambda: str(tmp_path))
    first = (await canvas_client.post('/canvases', json={'name': '本画布'})).json()['data']['id']
    second = (await canvas_client.post('/canvases', json={'name': '其它画布'})).json()['data']['id']
    async with canvas_client.canvas_sessions.begin() as db:
        for canvas_id, file_id in [(first, 'own-file'), (second, 'other-file')]:
            db.add(FileItem(id=file_id, type='image', name=file_id, content_type='image/png',
                            storage_key=f'files/{file_id}.png', tags=[]))
            run = CanvasRun(id=f'run-{file_id}', canvas_id=canvas_id, revision=0, lifecycle='finished')
            db.add(run)
            await db.flush()
            db.add(CanvasRunNode(id=f'node-{file_id}', run_id=run.id, canvas_id=canvas_id, card_id='source',
                                 status='succeeded', basis={}, basis_hash='0',
                                 outputs=[{'modality': 'image', 'file_id': file_id}]))
    protected_ref = {'project_id': 'p', 'usage_kind': 'generation_upload', 'source_ref': f'{first}:media:forged'}
    patch = await canvas_client.patch('/files/other-file', json={'usage': protected_ref})
    assert patch.status_code == 422
    upload = await canvas_client.post('/files/upload', data=protected_ref,
                                      files={'file': ('external.png', b'original', 'image/png')})
    assert upload.status_code == 422
    response = await canvas_client.post(f'/canvases/{first}/files/export',
                                        json={'file_ids': ['own-file', 'other-file']})
    assert response.status_code == 404
    assert response.json()['detail']['code'] == 'CANVAS_EXPORT_SCOPE'
    assert 'Content-Disposition' not in response.headers

    async def copy_original(*, key, target):
        assert key == 'files/own-file.png'
        target.write(b'canvas-original')

    monkeypatch.setattr(storage, 'copy_file_to', copy_original)
    prepared = await canvas_client.post(f'/canvases/{first}/files/export', json={'file_ids': ['own-file']})
    assert prepared.status_code == 200
    path = prepared.json()['data']['download_path']
    foreign = await canvas_client.get(path.replace(f'/{first}/', f'/{second}/'))
    assert foreign.status_code == 404
    assert 'Content-Disposition' not in foreign.headers

    # A different administrator can read this canvas but cannot claim the original user's export.
    async def other_admin():
        return Principal(user=UserIdentity(user_id='other', display_name='Other'),
                         membership=TenantMembership(tenant_id='default', is_tenant_admin=True))

    with monkeypatch.context() as overrides:
        overrides.setitem(canvas_client._transport.app.dependency_overrides, current_principal, other_admin)
        assert (await canvas_client.get(path)).status_code == 404

    async def other_tenant():
        return Principal(user=UserIdentity(user_id='admin', display_name='Admin'),
                         membership=TenantMembership(tenant_id='elsewhere', is_tenant_admin=True))

    with monkeypatch.context() as overrides:
        overrides.setitem(canvas_client._transport.app.dependency_overrides, current_principal, other_tenant)
        assert (await canvas_client.get(path)).status_code == 404
    original = await canvas_client.get(path)
    assert original.status_code == 200
    assert original.headers['Content-Disposition'].startswith('attachment;')
    assert original.content == b'canvas-original'
    assert (await canvas_client.get(path)).status_code == 404
    prepared = await canvas_client.post(f'/canvases/{first}/files/export', json={'file_ids': ['own-file']})
    deleted = await canvas_client.delete(f'/canvases/{first}?expected_revision=0')
    assert deleted.is_success, deleted.text
    assert (await canvas_client.get(prepared.json()['data']['download_path'])).status_code == 404


@pytest.mark.asyncio
async def test_claim_checks_current_originals_and_permissions(canvas_client, monkeypatch, tmp_path):
    """真实项目归属与一次性领取，隔离存储允许同键替换。"""

    monkeypatch.setattr(file_export, 'gettempdir', lambda: str(tmp_path))
    source = tmp_path / 'objects'
    source.mkdir()

    async def copy_original(*, key, target):
        target.write((source / key).read_bytes())

    monkeypatch.setattr(storage, 'copy_file_to', copy_original)
    (source / 'files').mkdir()
    canvas = await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '导出'})
    canvas_id = canvas.json()['data']['id']
    async with canvas_client.canvas_sessions.begin() as db:
        run = CanvasRun(id='export-run', canvas_id=canvas_id, revision=0, lifecycle='finished')
        db.add(run)
        for file_id in ['first', 'second']:
            key = f'files/{file_id}.png'
            (source / key).write_bytes(file_id.encode())
            db.add(FileItem(id=file_id, type='image', name='same', content_type='image/png', storage_key=key, tags=[]))
        await db.flush()
        db.add(CanvasRunNode(id='export-node', run_id=run.id, canvas_id=canvas_id, card_id='source',
                             status='succeeded', basis={}, basis_hash='0', outputs=[
                                 {'modality': 'image', 'file_id': file_id} for file_id in ['first', 'second']]))
    url = f'/canvases/{canvas_id}/files/export?project_id=p'

    async def prepare():
        result = await canvas_client.post(url, json={'file_ids': ['first', 'second']})
        assert result.status_code == 200, result.text
        return result.json()['data']['download_path']

    path = await prepare()
    (source / 'files/first.png').write_bytes(b'other')
    response = await canvas_client.get(path)
    assert response.status_code == 404 and 'files/first.png' not in response.text
    (source / 'files/first.png').write_bytes(b'first')
    path = await prepare()

    class Revoked:
        async def allows(self, *_):
            return False

    with monkeypatch.context() as overrides:
        overrides.setitem(canvas_client._transport.app.dependency_overrides, get_permission_policy, Revoked)
        assert (await canvas_client.get(path)).status_code == 403
        assert (await canvas_client.post(url, json={'file_ids': ['first']})).status_code == 403
    class NoLongerMember(SingleUserIdentityProvider):
        async def resolve(self, **_):
            raise InvalidMembership

    with monkeypatch.context() as overrides:
        overrides.setitem(canvas_client._transport.app.dependency_overrides, get_identity_provider, NoLongerMember)
        assert (await canvas_client.get(path)).status_code == 404

    responses = await asyncio.gather(canvas_client.get(path), canvas_client.get(path))
    assert sorted(r.status_code for r in responses) == [200, 404]
    with ZipFile(BytesIO(next(r.content for r in responses if r.status_code == 200))) as archive:
        assert [archive.read(name) for name in archive.namelist()] == [b'first', b'second']

    path = await prepare()
    now = file_export.time()
    with monkeypatch.context() as clock:
        clock.setattr(file_export, 'time', lambda: now + 901)
        assert (await canvas_client.get(path)).status_code == 404
    assert (await canvas_client.get(url.replace('?', '/invalid?'))).status_code == 404

    path = await prepare()
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(FileItem, 'second')).deleted_at = datetime.now()
    response = await canvas_client.get(path)
    assert response.status_code == 404 and 'second' not in response.text


@pytest.mark.asyncio
async def test_mcp_export_claim_keeps_original_deployment_and_scope(canvas_client, canvas_file_store, monkeypatch):
    """部署更换或原件变成项目私有后，旧一次性地址不再交付。"""

    monkeypatch.setattr(dependencies, 'async_session_maker', canvas_file_store['sessions'])
    canvas_id = (await canvas_client.post('/canvases', json={'name': '公开工具'})).json()['data']['id']
    async with canvas_client.canvas_sessions.begin() as db:
        db.add(FileItem(id='free-file', type='image', name='private-name', content_type='image/png',
                        storage_key='files/original.png', tags=[]))
        db.add(CanvasRun(id='free-run', canvas_id=canvas_id, revision=0, lifecycle='finished'))
        await db.flush()
        db.add(CanvasRunNode(id='free-node', run_id='free-run', canvas_id=canvas_id, card_id='source',
                             status='succeeded', basis={}, basis_hash='0',
                             outputs=[{'modality': 'image', 'file_id': 'free-file'}]))

    async def copy_original(*, key, target):
        assert key == 'files/original.png'
        target.write(b'allowed')

    monkeypatch.setattr(storage, 'copy_file_to', copy_original)
    app = create_mcp_app()
    async with app.router.lifespan_context(app), mcp_connection(app) as mcp:
        async def prepare():
            ready = await invoke(mcp, 'canvas_export_files', canvas_ref={'canvas_id': canvas_id}, file_ids=['free-file'])
            return ready['download_url']

        url = await prepare()
        rotated = create_mcp_app(mcp_secret_key='rotated-test-key')
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=rotated)) as client:
            assert (await client.get(url)).status_code == 404
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app)) as client:
            assert (await client.get(url)).content == b'allowed'
            url = await prepare()
            async with canvas_client.canvas_sessions.begin() as db:
                db.add(FileUsage(file_id='free-file', project_id='p', usage_kind='canvas_content', source_ref='card'))
            response = await client.get(url)
            assert response.status_code == 404 and 'private-name' not in response.text
