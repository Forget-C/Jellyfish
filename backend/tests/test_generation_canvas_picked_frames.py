"""Concurrent frame selection through the saved canvas and its public outputs."""
import asyncio
import subprocess

import pytest

from app.core import storage
from tests.canvas_urls import canvas_url, seed_scene_canvas
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401


@pytest.mark.asyncio
async def test_late_player_confirmation_never_replaces_a_new_selection(canvas_client, tmp_path, monkeypatch):
    objects = {}
    started, release = asyncio.Event(), asyncio.Event()
    async def upload(*, key, data, **_):
        objects[key] = data.read()
        if key.endswith('.png') and not started.is_set():
            started.set()
            await release.wait()
    async def download(*, key):
        return objects[key]
    async def discard(*, key):
        del objects[key]
    monkeypatch.setattr(storage, 'upload_file', upload)
    monkeypatch.setattr(storage, 'download_file', download)
    monkeypatch.setattr(storage, 'delete_file', discard)
    clip = tmp_path / 'clip.mp4'
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=red:s=16x16:r=10:d=0.2',
                    '-f', 'lavfi', '-i', 'color=blue:s=16x16:r=10:d=0.2', '-filter_complex', 'concat=n=2:v=1:a=0',
                    '-c:v', 'libx264', str(clip)], check=True)
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    uploaded = await client.post('/files/upload', files={'file': ('clip.mp4', clip.read_bytes(), 'video/mp4')},
                                 data={'project_id': 'p', 'usage_kind': 'generation_upload'})
    doc = canvas['document']
    source = {'canvas_id': canvas['id'], 'card_id': 'pick', 'port_id': 'image', 'position': 0}
    doc.update(cards=[{'id': 'clip', 'type': 'content.video', 'file_id': uploaded.json()['data']['id']},
                      {'id': 'pick', 'type': 'processor.pick_frame'},
                      {'id': 'next', 'type': 'model.image', 'input_bindings': [{'id': 'ref', 'source': source, 'input_port': 'image'}]}],
               edges=[{'id': 'use', 'source_card': 'pick', 'source_port': 'image', 'target_card': 'next', 'target_port': 'image'}],
               input_order={'next': {'image': ['use']}})
    async def save(rev):
        response = await client.put(url, json={'request_id': str(rev), 'expected_revision': rev, 'document': doc})
        assert response.status_code == 200, response.text

    async def diagnostics():
        response = await client.post(url + '/precheck', json={'card_id': 'next'})
        return [(d['message'], d['target'].get('source_card_id')) for d in response.json()['data']['diagnostics'] if d['code'] == 'OUTPUT_MISSING']

    await save(0)
    assert ('等待源视频', 'pick') in await diagnostics()
    doc['edges'].append({'id': 'in', 'source_card': 'clip', 'source_port': 'video', 'target_card': 'pick', 'target_port': 'video'})
    doc['input_order']['pick'] = {'video': ['in']}
    await save(1)
    assert ('等待选帧', 'pick') in await diagnostics()
    current, = (await client.get(url + '/cards/pick/outputs')).json()['data']['outputs']
    select = url + '/cards/pick/frames/confirm'
    basis = {'expected_selection_id': None, 'source_version': current['frame_selection']['source_version']}
    late = asyncio.create_task(client.post(select, json={**basis, 'request_id': 'slower', 'at_ms': 0}))
    try:
        await asyncio.wait_for(started.wait(), 5)
        winner = await client.post(select, json={**basis, 'request_id': 'faster', 'at_ms': 299})
        assert winner.status_code == 200, winner.text
        blue_id = winner.json()['data']['file_id']
    finally:
        release.set()
        rejected = await late
    assert rejected.status_code == 409, rejected.text
    reopened = (await client.get(url + '/runtime')).json()['data']['current_outputs']['pick'][0]
    assert reopened['file_id'] == blue_id and reopened['frame_selection']['at_ms'] == 299
    image = await client.get('/files/' + blue_id + '/download')
    pixel = subprocess.run(['ffmpeg', '-loglevel', 'error', '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
                           input=image.content, capture_output=True, check=True).stdout
    assert pixel[2] > 220 and pixel[0] < 30
