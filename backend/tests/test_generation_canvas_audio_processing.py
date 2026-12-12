"""从画布公开接口观察处理音轨、稳定来源和文件内容。"""
import pytest

from tests.canvas_urls import canvas_url, seed_scene_canvas
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize('tones', [[], [440], [330, 880]], ids=['silent', 'one-track', 'two-tracks'])
async def test_saved_audio_reference_plays_first_source_track(canvas_client, canvas_file_store, image_storage, tmp_path, tones):
    import asyncio
    from array import array
    import subprocess

    from app.task_worker import TaskWorker

    clip = tmp_path / 'clip.mp4'
    args = ['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=16x16:r=5:d=1']
    for frequency in tones:
        args.extend(['-f', 'lavfi', '-i', f'sine=frequency={frequency}:duration=1'])
    for index in range(len(tones) + 1):
        args.extend(['-map', str(index)])
    subprocess.run([*args, '-c:v', 'libx264', '-c:a', 'aac', str(clip)], check=True)
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    uploaded = await canvas_client.post('/files/upload', data={'project_id': 'p', 'usage_kind': 'generation_upload'},
        files={'file': ('clip.mp4', clip.read_bytes(), 'video/mp4')})
    assert uploaded.status_code == 201, uploaded.text
    doc = {**canvas['document'], 'cards': [{'id': 'track', 'type': 'processor.audio_track'}], 'edges': [], 'input_order': {}}
    doc['cards'].append({'id': 'clip', 'type': 'content.video', 'file_id': uploaded.json()['data']['id']})
    doc['edges'].append({'id': 'derive', 'source_card': 'clip', 'source_port': 'video', 'target_card': 'track', 'target_port': 'video'})
    doc['input_order']['track'] = {'video': ['derive']}
    save = await canvas_client.put(url, json={'expected_revision': 0, 'request_id': 'clip', 'document': doc})
    assert save.status_code == 200, save.text
    worker = TaskWorker(canvas_file_store['sessions'])
    try:
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
    finally:
        worker.text_pool.shutdown(wait=False)
    output, = (await canvas_client.get(url + '/cards/track/outputs')).json()['data']['outputs']
    if not tones:
        assert not output['available'] and output['processing_error'] == '源视频没有音轨'
        assert output['processing_status'] == 'failed' and not output['file_id']
        return
    assert output['available'] and output['audio_track_count'] == len(tones)
    downloaded = await canvas_client.get('/files/' + output['file_id'] + '/download')
    assert downloaded.status_code == 200 and downloaded.headers['content-type'].startswith('audio/')
    samples = array('h', subprocess.run(['ffmpeg', '-v', 'error', '-i', 'pipe:0', '-ar', '8000', '-ac', '1',
        '-f', 's16le', 'pipe:1'], input=downloaded.content, capture_output=True, check=True).stdout)
    # Count positive crossings in a half-second window away from encoder padding.
    half_second = samples[1600:5600]
    crossings = sum(a <= 0 < b for a, b in zip(half_second, half_second[1:]))
    assert abs(crossings * 2 - tones[0]) <= 4

    if len(tones) == 2:
        replacement = tmp_path / 'alternate.mp4'
        subprocess.run(['ffmpeg', '-v', 'error', '-i', str(clip), '-map', '0:v', '-map', '0:a:1',
                        '-c', 'copy', str(replacement)], check=True)
        changed = await canvas_client.post('/files/upload', data={'project_id': 'p', 'usage_kind': 'generation_upload'},
            files={'file': ('alternate.mp4', replacement.read_bytes(), 'video/mp4')})
        doc['cards'][-1]['file_id'] = changed.json()['data']['id']
        saved = await canvas_client.put(url, json={'expected_revision': 1, 'request_id': 'replace', 'document': doc})
        assert saved.status_code == 200, saved.text
        old = output['file_id']
        pending, = (await canvas_client.get(url + '/cards/track/outputs')).json()['data']['outputs']
        assert pending['source'] == output['source'] and not pending.get('file_id')
        worker = TaskWorker(canvas_file_store['sessions'])
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
        new, = (await canvas_client.get(url + '/cards/track/outputs')).json()['data']['outputs']
        assert new['source'] == output['source'] and new['audio_track_count'] == 1
        assert new['available'] and new['file_id'] != old
