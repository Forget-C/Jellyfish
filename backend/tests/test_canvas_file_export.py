"""Test canvas original export through its HTTP boundary."""

import pytest

from app.core import storage
from app.models.generation_canvas import CanvasRun, CanvasRunNode
from app.models.studio import FileItem
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401


@pytest.mark.asyncio
async def test_mixed_canvas_file_export_does_not_deliver_an_archive(canvas_client, monkeypatch):
    first = (await canvas_client.post('/canvases', json={'name': '本画布'})).json()['data']['id']
    second = (await canvas_client.post('/canvases', json={'name': '其它画布'})).json()['data']['id']
    async with canvas_client.canvas_sessions.begin() as db:
        for canvas_id, file_id in [(first, 'own-file'), (second, 'other-file')]:
            db.add(FileItem(id=file_id, type='image', name=file_id, content_type='image/png',
                            storage_key=f'test/{file_id}.png', tags=[]))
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
        assert key == 'test/own-file.png'
        target.write(b'canvas-original')

    monkeypatch.setattr(storage, 'copy_file_to', copy_original)
    prepared = await canvas_client.post(f'/canvases/{first}/files/export', json={'file_ids': ['own-file']})
    assert prepared.status_code == 200
    path = prepared.json()['data']['download_path']
    foreign = await canvas_client.get(path.replace(f'/{first}/', f'/{second}/'))
    assert foreign.status_code == 404
    assert 'Content-Disposition' not in foreign.headers
    original = await canvas_client.get(path)
    assert original.status_code == 200
    assert original.headers['Content-Disposition'].startswith('attachment;')
    assert original.content == b'canvas-original'
