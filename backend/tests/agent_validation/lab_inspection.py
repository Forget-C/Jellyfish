"""经实际聊天工具核对归档身份、内层实收及公开回复。"""
import asyncio
from contextlib import closing
import sqlite3
import subprocess
from threading import Event

import pytest
from sqlalchemy import select

from app.core.storage import StoredFileInfo
from app.models.llm import Model, Provider
from app.models.task import TaskOutput
from tests.agent_validation.lab_safety import archived_image, archived_media, setup, state, tool
from tests.chat_events import read_chat_events, wait_for_chat_event
from tests.test_agent_tool_access import local_agent
from tests.test_lab_chat_compaction_api import canvas_client, canvas_file_store, lab


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('stage', ['decision', 'inspection', 'adoption'])
async def test_archived_output_must_still_match(lab, local_agent, monkeypatch, stage):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    await setup(client, endpoint, image_inputs=True)
    file_id = await archived_image(client, url, monkeypatch)
    entered, release = Event(), Event()
    decision = tool('inspect_artifact', file_id=file_id, question='找出颜色')

    def pause(_request):
        entered.set()
        assert release.wait(10)
        return {'decision': decision, 'inspection': '内部观察', 'adoption': '误发结论'}[stage]

    cases.extend([(pause if stage == 'decision' else decision, 'tool_calls'),
                  (pause if stage == 'inspection' else '内部观察', 'stop'),
                  (pause if stage == 'adoption' else '误发结论', 'stop')])
    body = {'request_id': 'look', 'text': '解读上张图'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    try:
        assert await asyncio.to_thread(entered.wait, 8)
        async with client.canvas_sessions.begin() as db:
            output = await db.scalar(select(TaskOutput).where(TaskOutput.file_id == file_id))
            await db.delete(output)
    finally:
        release.set()
    end = await wait_for_chat_event(client, url, 'look', 'turn.failed', 'turn.completed')
    assert end['type'] == 'turn.failed', end
    assert len(receipts) == {'decision': 1, 'inspection': 2, 'adoption': 3}[stage]
    progress = await state(client, url, body)
    assert progress['layers']['operation']['settled']['requests'] == len(receipts)
    assert '误发结论' not in str(await read_chat_events(client, url))


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('stream', [False, True])
@pytest.mark.parametrize('modality', ['image', 'video'])
async def test_inspection_is_private(lab, local_agent, monkeypatch, modality, stream):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    await setup(client, endpoint, image_inputs=True, video_inputs=True, native_streaming=stream)
    if modality == 'video':
        async with client.canvas_sessions.begin() as db:
            (await db.get(Provider, 'canvas-provider')).provider_key = 'aliyun_bailian'
            (await db.get(Model, 'lab-text')).name = 'qwen3.8-omni-flash'
        file_id = await archived_media(client, url, modality)
        clip = subprocess.run([
            'ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=128x128:r=10:d=3',
            '-c:v', 'libx264', '-bf', '0', '-threads', '1',
            '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1',
        ], check=True, capture_output=True, timeout=15).stdout

        async def info(*, key):
            return StoredFileInfo(key=key, url='https://example.test/clip', content_type='video/mp4', size=len(clip))

        async def download(*, key):
            assert key == f'files/{file_id}'
            return clip

        monkeypatch.setattr('app.core.storage.get_file_info', info)
        monkeypatch.setattr('app.core.storage.download_file', download)
    else:
        file_id = await archived_image(client, url, monkeypatch)
    other = await archived_media(client, url, modality)
    call = tool('inspect_artifact', file_id=file_id, question='核对画面颜色')
    if stream:
        cases.extend([([({'tool_calls': [dict(call[0], index=0)]}, 'tool_calls')], 'chunks'),
                      ([({'content': '内部'}, None), ({'content': '色块'}, 'stop')], 'chunks'),
                      ([({'content': '主答'}, 'stop')], 'chunks')])
    else:
        cases.extend([(call, 'tool_calls'), ('内部色块', 'stop'), ('主答', 'stop')])
    body = {'request_id': 'look', 'text': '解读第一份参考图的颜色'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    end = await wait_for_chat_event(client, url, 'look', 'turn.completed', 'turn.failed')
    assert end['type'] == 'turn.completed' and end['payload']['text'] == '主答', end
    outer, inner, final = [item['request'] for item in receipts]
    assert all(bool(request.get('stream')) == stream for request in (outer, inner, final))
    expected = 'qwen3.8-omni-flash' if modality == 'video' else 'selected-lab-text'
    assert outer['model'] == inner['model'] == final['model'] == expected
    assert file_id in str(inner) and other not in str(inner) and '核对画面颜色' in str(inner)
    assert f'data:{modality}/' in str(inner)
    assert final['messages'][-1]['content'] == '内部色块'
    assert '内部' not in str(await read_chat_events(client, url))
    assert '内部' not in (await client.get(url + '/snapshot')).text
    progress = await state(client, url, body)
    for layer in progress['layers'].values():
        assert layer['settled']['requests'] == 3 and layer['settled']['tools'] == 1


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('answer', [(' ', 'stop'), (tool('generate_image', prompt='rain'), 'tool_calls')])
async def test_invalid_inspection_is_not_an_observation(lab, local_agent, monkeypatch, answer):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    await setup(client, endpoint, image_inputs=True)
    file_id = await archived_image(client, url, monkeypatch)
    cases.extend([(tool('inspect_artifact', file_id=file_id, question='颜色'), 'tool_calls'),
                  answer, ('误发结论', 'stop')])
    body = {'request_id': 'look', 'text': '解读上张图'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    end = await wait_for_chat_event(client, url, 'look', 'turn.failed', 'turn.completed')
    assert end['type'] == 'turn.failed' and len(receipts) == 2


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('failure', ['no-vision', 'expired', 'withdrawn', 'partial'])
async def test_inspection_requires_readable_media_and_complete_reply(lab, local_agent, monkeypatch, failure):
    client, url = lab
    identity, receipts, cases, endpoint = local_agent
    await setup(client, endpoint, image_inputs=failure != 'no-vision', native_streaming=failure == 'partial')
    file_id = await archived_image(client, url, monkeypatch)
    call = tool('inspect_artifact', file_id=file_id, question='看颜色')

    async def expired(**_):
        raise FileNotFoundError

    def revoke(_request):
        identity.valid = False
        return '撤权后的观察'

    if failure == 'expired':
        monkeypatch.setattr('app.core.storage.download_file', expired)
    if failure == 'partial':
        cases.extend([([({'tool_calls': [dict(call[0], index=0)]}, 'tool_calls')], 'chunks'),
                      ([({'content': '内部片段'}, None)], 'chunks')])
    else:
        cases.extend([(call, 'tool_calls'), (revoke, 'stop')])
    body = {'request_id': 'look', 'text': '解读上张图'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    if failure == 'withdrawn':
        await identity.restore_for_replay()
    end = await wait_for_chat_event(client, url, 'look', 'turn.failed', 'turn.completed')
    assert end['type'] == 'turn.failed'
    assert len(receipts) == (2 if failure in ('partial', 'withdrawn') else 1)
    assert not [e for e in await read_chat_events(client, url) if e['type'] == 'message.updated']
    snapshot = (await client.get(url + '/snapshot')).text
    assert '撤权后的观察' not in snapshot and '内部片段' not in snapshot


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('change', ['archive', 'provider'])
async def test_stream_checks_access_before_publishing_inspection(lab, local_agent, monkeypatch, change):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    await setup(client, endpoint, image_inputs=True, native_streaming=True)
    file_id = await archived_image(client, url, monkeypatch)
    entered, release = Event(), Event()
    decision = tool('inspect_artifact', file_id=file_id, question='颜色')

    def pause(_request):
        entered.set()
        assert release.wait(10)
        return [({'content': '撤回后的判断'}, 'stop')]

    cases.extend([([({'tool_calls': [dict(decision[0], index=0)]}, 'tool_calls')], 'chunks'),
                  ([({'content': '内部色块'}, 'stop')], 'chunks'), (pause, 'chunks')])
    body = {'request_id': 'observe', 'text': '解读上张图'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    try:
        assert await asyncio.to_thread(entered.wait, 8)
        async with client.canvas_sessions.begin() as db:
            if change == 'archive':
                output = await db.scalar(select(TaskOutput).where(TaskOutput.file_id == file_id))
                await db.delete(output)
            else:
                (await db.get(Provider, 'canvas-provider')).status = 'disabled'
    finally:
        release.set()
    end = await wait_for_chat_event(client, url, 'observe', 'turn.failed', 'turn.completed')
    assert end['type'] == 'turn.failed'
    events = await read_chat_events(client, url)
    assert not [e for e in events if e['type'] == 'message.updated']
    assert '撤回后的判断' not in (await client.get(url + '/snapshot')).text
    assert len(receipts) == 3
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    assert await read_chat_events(client, url) == events
    assert len(receipts) == 3


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('remaining, expected', [(None, 3), (200, 1), (300, 2)])
async def test_final_image_input_limit(lab, local_agent, monkeypatch, remaining, expected):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    await setup(client, endpoint, image_inputs=True)
    file_id = await archived_image(client, url, monkeypatch)
    decision = tool('inspect_artifact', file_id=file_id, question='找出颜色')

    def respond(_request):
        # 首笔已实收。按首笔输入另留主答额度，200 不够解读，300 能解读但无法再交付反馈。
        if remaining:
            path = '$._execution_progress.layers.operation'
            database = client.canvas_sessions.kw['bind'].sync_engine.url.database
            with closing(sqlite3.connect(database)) as db:
                db.execute("UPDATE experiment_messages SET payload=json_set(payload, ?, "
                           "2 * json_extract(payload, ?) + ?) WHERE role='user'",
                           (path + '.limits.input', path + '.reserved.input', remaining))
                db.commit()
        return decision

    cases.extend([(respond, 'tool_calls'), ('内部色块', 'stop'), ('红色', 'stop')])
    body = {'request_id': 'look', 'text': '解读上张图'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    end = await wait_for_chat_event(client, url, 'look', 'turn.failed', 'turn.completed')
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    progress = await state(client, url, body)
    operation = progress['layers']['operation']
    assert operation['settled']['requests'] == len(receipts) == expected
    assert operation['settled']['tools'] == 1
    assert 'data:image/' not in str(receipts[0])
    if expected >= 2:
        assert 'data:image/' in str(receipts[1])
    if remaining:
        assert end['type'] == 'turn.failed'
        assert history['messages'][-1]['status'] == 'failed'
        assert '内部色块' not in str(history)
    else:
        assert end['type'] == 'turn.completed'
        assert receipts[2]['request']['messages'][-1]['content'] == '内部色块'
        assert history['messages'][-1]['content'] == '红色'
