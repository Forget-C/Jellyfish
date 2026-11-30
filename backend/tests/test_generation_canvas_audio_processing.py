"""从画布公开接口观察处理音轨、稳定示例和文件内容。"""
import pytest

from tests.canvas_urls import canvas_url, seed_scene_canvas
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401


def sound_document(canvas):
    source = {'canvas_id': canvas['id'], 'card_id': 'track', 'port_id': 'audio', 'position': 0}
    example = {'id': 'listen', 'source': source, 'purpose': 'negative', 'description': '环境声音参考'}
    cards = [{'id': 'track', 'type': 'processor.audio_track'},
             {'id': 'dialogue', 'type': 'direction.dialogue', 'dialogue_id': 'line', 'examples': [example]},
             {'id': 'sound', 'type': 'direction.sound', 'examples': [example]}]
    edges = [{'id': card['id'], 'source_card': 'track', 'source_port': 'audio',
              'target_card': card['id'], 'target_port': 'audio_example'} for card in cards[1:]]
    order = {edge['target_card']: {'audio_example': [edge['id']]} for edge in edges}
    return {**canvas['document'], 'cards': cards, 'edges': edges, 'input_order': order}


@pytest.mark.asyncio
async def test_sound_examples_adopt_stable_audio_before_source_exists(canvas_client):
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    doc = sound_document(canvas)
    command = {'request_id': 'adopt', 'expected_revision': 0, 'document': doc}
    response = await canvas_client.put(url, json=command)
    assert response.status_code == 200, response.text
    saved = (await canvas_client.get(url)).json()['data']['document']
    for card in saved['cards'][1:]:
        example, = card['examples']
        candidate, = (await canvas_client.get(url + '/cards/' + card['id'] + '/outputs')).json()['data']['candidates']
        assert example['source'] == candidate['source']
        assert not example.get('file_id') and example['purpose'] == 'negative'
        assert candidate['processing_status'] == 'waiting' and not candidate['available']
    for receiver, port in [('model.image', 'image'), ('model.video', 'subject_video')]:
        doc['cards'].append({'id': 'model', 'type': receiver})
        doc['edges'].append({'id': 'illegal', 'source_card': 'track', 'source_port': 'audio', 'target_card': 'model', 'target_port': port})
        doc['input_order']['model'] = {port: ['illegal']}
        rejected = await canvas_client.put(url, json={**command, 'expected_revision': 1, 'request_id': receiver})
        assert rejected.status_code == 422 and rejected.json()['detail']['target']['edge_id'] == 'illegal'
        doc['cards'].pop()
        doc['edges'].pop()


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
    doc = sound_document(canvas)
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
    for card_id in ('dialogue', 'sound'):
        candidate, = (await canvas_client.get(url + '/cards/' + card_id + '/outputs')).json()['data']['candidates']
        assert candidate['source'] == doc['cards'][1]['examples'][0]['source']
        assert candidate['file_id'] == output['file_id']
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
        pending, = (await canvas_client.get(url + '/cards/sound/outputs')).json()['data']['candidates']
        assert pending['source'] == output['source'] and not pending.get('file_id')
        worker = TaskWorker(canvas_file_store['sessions'])
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
        for card_id in ('dialogue', 'sound'):
            new, = (await canvas_client.get(url + '/cards/' + card_id + '/outputs')).json()['data']['candidates']
            assert new['source'] == output['source'] and new['audio_track_count'] == 1
            assert new['available'] and new['file_id'] != old
