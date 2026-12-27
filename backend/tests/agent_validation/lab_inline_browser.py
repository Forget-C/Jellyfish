"""L-02 同一真实轮次精简后按用户顺序观察两份归档。"""
import asyncio
import base64
from io import BytesIO
import json
import socket

from PIL import Image
import pytest
import uvicorn

from app.core.storage import StoredFileInfo
from tests.agent_validation.lab_safety import archived_media, setup, state, tool
from tests.agent_validation.lab_simplification import SOURCE, DRAFT
from tests.chat_events import read_chat_events
from tests.simplification_baseline import BACKEND
from tests.test_agent_tool_access import local_agent
from tests.test_lab_chat_compaction_api import canvas_client, canvas_file_store, lab


async def browser(session, text, answer, tmp_path):
    from app.main import app
    server = uvicorn.Server(uvicorn.Config(app, lifespan='off', log_level='warning'))
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        serving = asyncio.create_task(server.serve(sockets=[sock]))
        try:
            while not server.started and not serving.done():
                await asyncio.sleep(.02)
            process = await asyncio.create_subprocess_exec(
                'node', 'tests/labInline.mjs', f'http://127.0.0.1:{sock.getsockname()[1]}',
                str(tmp_path / 'vite'), session, text, answer, cwd=BACKEND.parent / 'front')
            assert await process.wait() == 0
        finally:
            server.should_exit = True
            await serving


def decision(name, identity, **args):
    call = dict(tool(name, **args)[0], id=identity, index=0)
    return [({'tool_calls': [call]}, 'tool_calls')], 'chunks'


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('order', [(0, 1), (1, 0)])
async def test_inline_browser(lab, local_agent, monkeypatch, tmp_path, order):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    await setup(client, endpoint, image_inputs=True, native_streaming=True)
    images = {}
    for color in ('red', 'blue'):
        file_id = await archived_media(client, url, 'image')
        buffer = BytesIO()
        Image.new('RGB', (2, 2), color=color).save(buffer, format='PNG')
        images[file_id] = buffer.getvalue()

    async def info(*, key):
        return StoredFileInfo(key=key, url=f'https://example.test/{key}', content_type='image/png',
                              size=len(images[key.split('/')[-1]]))

    async def download(*, key):
        return images[key.split('/')[-1]]

    monkeypatch.setattr('app.core.storage.get_file_info', info)
    monkeypatch.setattr('app.core.storage.download_file', download)
    cases.extend([decision('simplify_script', 'short', script_text=SOURCE), (tool('ScriptSimplificationResult', **DRAFT), 'tool_calls')])
    colors = ['红', '蓝']
    for index in order:
        cases.extend([decision('inspect_artifact', str(index), file_id=list(images)[index], question='颜色'),
                      ([({'content': '内部观察'}, None), ({'content': colors[index]}, 'stop')], 'chunks')])
    answer = '天亮雨停。依次为' + '、'.join(colors[i] for i in order)
    cases.append(([({'content': answer}, 'stop')], 'chunks'))
    text = '即时精简' + SOURCE + '再按顺序解读' + '、'.join(f'第{i+1}张图' for i in order)
    await browser(url.split('/')[-1], text, answer, tmp_path)
    events = await read_chat_events(client, url)
    assert events[-1]['type'] == 'turn.completed'
    body = {'request_id': events[-1]['turn_id']}
    progress = await state(client, url, body)
    print(order, progress['layers']['operation'])
    for _ in range(2):
        history = (await client.get(url + '/snapshot')).json()['data']['history']
        assert history['messages'][-1]['content'] == answer
        assert '内部观察' not in str(history) + str(events)
        assert await state(client, url, body) == progress
    requests = [r['request'] for r in receipts]
    assert len(requests) == 7
    assert SOURCE in str(requests[1]['messages'])
    assert json.loads(requests[2]['messages'][-1]['content']) == DRAFT
    for offset, index in zip((3, 5), order):
        inner = requests[offset]
        assert inner['stream']
        assert list(images)[index] in str(inner)
        assert base64.b64encode(list(images.values())[index]).decode() in str(inner)
        assert base64.b64encode(list(images.values())[1-index]).decode() not in str(inner)
        assert requests[offset+1]['messages'][-1]['content'] == '内部观察' + colors[index]
    for layer in progress['layers'].values():
        assert layer['settled']['requests'] == 7 and layer['settled']['tools'] == 3
