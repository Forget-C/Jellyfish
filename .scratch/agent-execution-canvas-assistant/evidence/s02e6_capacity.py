"""R-09. Exercise the actual serialized graph limits via the provider boundary."""
import base64
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from random import Random
from time import sleep

import httpx
import pymysql
import pytest

from tests.agent_validation import lab_mysql_isolation
from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_background import _history
from tests.agent_validation.lab_mysql_admission import _wait
from tests.agent_validation.lab_mysql_answers import _tool, _windows
from tests.agent_validation.lab_reply import _events
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload

from app.models.llm import Model, ModelSettings, Provider
from tests.chat_events import canvas_chat_url, observe_canvas_turn, read_canvas_chat_snapshot
from tests.test_generation_canvas_api import canvas_client, canvas_file_store


BASE = '/api/v1/studio'


@pytest.mark.asyncio
@pytest.mark.parametrize('size', [8400, 7800, 32])
async def test_checkpoint_capacity(canvas_client, monkeypatch, size):
    sent = []
    original = httpx.AsyncClient.send
    content = base64.b64encode(Random(70).randbytes(size * 1024)).decode()

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        sent.append(json.loads(request.content))
        return httpx.Response(200, request=request, json={'id': 'limit', 'object': 'chat.completion', 'created': 1,
            'model': 'canvas-text', 'choices': [{'index': 0, 'finish_reason': 'stop',
            'message': {'role': 'assistant', 'content': content}}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'test-key'
        (await db.get(Model, 'canvas-text')).capability_profile = {'native_streaming': {'declaration': 'unsupported'}}
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
    canvas = (await canvas_client.post('/canvases', json={'name': '容量'})).json()['data']
    url = '/canvases/' + canvas['id']
    body = {'text': '给我建议', 'request_id': 'limit'}
    result = await observe_canvas_turn(canvas_client, url, json=body)
    assert result.receipt.status_code == 202
    replay = await canvas_client.post(canvas_chat_url(url) + '/turns', json=body)
    assert replay.json() == result.receipt.json()
    history = (await read_canvas_chat_snapshot(canvas_client, url)).json()['data']['history']
    assert len(sent) == 1
    if size == 8400:
        assert result.event['type'] == 'turn.interrupted'
        progress = history['pending_progress']
        assert '检查点容量' in progress['reply'][:200]
        assert not progress['streaming'] and not history['turns']
    else:
        assert result.event['type'] == 'turn.completed'
        turn, = history['turns']
        assert turn['reply'] == content


def _stream_tool(name, **arguments):
    calls, _ = _tool(name, **arguments)
    calls[0]['index'] = 0
    return [({'role': 'assistant', 'content': '分析中 '}, None), ({'tool_calls': calls}, None), ({}, 'tool_calls')], 'chunks'


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL 8')
def test_large_restart():
    tasks = [dict(id='a', role='storyboard-design', task='安排镜头', card_ids=['target']),
             dict(id='b', role='storyboard-design', task='优化镜头', card_ids=['target'], depends_on=['a'])]

    class Paced(list):
        def __iter__(self):
            for item in super().__iter__():
                sleep(.3)
                yield item

    def final(size):
        yield {'role': 'assistant', 'content': '维持'}, None
        yield {'content': '疏离。'}, None
        yield {'content': '\n```text\n' + base64.b64encode(Random(70).randbytes(size * 1024)).decode() + '\n```'}, None
        yield {}, 'stop'

    sizes = (32, 7800, 8400)
    cases = iter(item for size in sizes for item in [
        _stream_tool('read_canvas'),
        _stream_tool('delegate_canvas_tasks', tasks=tasks),
        *[([({'role': 'assistant', 'content': text}, None), ({}, 'stop')], 'chunks') for text in ('由远及近', '停在中景')],
        _stream_tool('ask_canvas_question', question='氛围如何？', options=['紧张逼近', '保持疏离']),
        (Paced(final(size)), 'chunks'),
    ])
    with workload(cases, mysql=True, provider_handler=provider) as (_, _, receipts, _), TemporaryDirectory() as root:
        target = isolated_mysql_url(os.environ[TARGET_ENV])
        module = lab_mysql_isolation.__name__
        (Path(root) / 'member').write_text('alice')
        with pymysql.connect(**target.translate_connect_args(username='user'), autocommit=True) as db, db.cursor() as cursor:
            cursor.execute('UPDATE models SET capability_profile=%s', (json.dumps({
                'native_streaming': {'declaration': 'supported'},
                'tool_calling': {'declaration': 'supported'},
            }),))
        pending = []
        with _windows(Path(root), application=module, worker_module=module) as client:
            for i, size in enumerate(sizes):
                canvas = client.post(BASE + '/generation-canvases', json={'name': 's02e6-70'}).raise_for_status().json()['data']
                url = BASE + '/chat/sessions/canvas/' + canvas['id']
                draft = dict(canvas['document'], cards=[dict(id='target', type='model.video'),
                    dict(id='notes', type='content.text', text='黄昏逆光' * 1400)])
                context = dict(revision=0, draft=draft, scope='canvas')
                body = dict(request_id='large', text='设计分镜并安排镜头', context=context, stream_reply=True)
                receipt = client.post(url + '/turns', json=body).raise_for_status().json()
                _wait(lambda: _history(client, url)['pending_question'])
                question = _history(client, url)['pending_question']
                assert len(receipts) == i * 6 + 5
                answer = dict(question_id=question['id'], answer='保持疏离')
                endpoint = url + '/turns/large/answer'
                accepted = client.post(endpoint, json=answer).raise_for_status().json()
                _wait(lambda: len(receipts) == i * 6 + 6)
                assert '保持疏离' in str(receipts[-1]['request']['messages'][-1])
                assert '黄昏逆光' in str(receipts[-5]['request']['messages'][-1])
                _wait(lambda: _events(client, url)[-1]['type'] in ('turn.completed', 'turn.interrupted'))
                pending.append((size, url, body, receipt, endpoint, answer, accepted))
                print(size, _events(client, url)[-1]['type'], len(receipts), flush=True)
        with _windows(Path(root), application=module, worker_module=module) as client:
            for size, url, body, receipt, endpoint, answer, accepted in pending:
                assert client.post(url + '/turns', json=body).json() == receipt
                assert client.post(endpoint, json=answer).json() == accepted
                state = _history(client, url)
                assert not state['pending_question']
                if size == 8400:
                    saved = state['pending_progress']
                    assert '检查点容量' in saved['reply'][-200:]
                    assert not state['turns']
                else:
                    saved, = state['turns']
                    assert saved['question_answers'] == [answer]
                assert '维持疏离。' in saved['reply']
                assert [t['id'] for t in saved['subtasks']] == ['a', 'b']
                events = _events(client, url)
                modes = [e['payload']['mode'] for e in events if e['type'] == 'message.updated']
                assert 'replace' in modes and 'append' in modes, modes
                assert sum(e['type'] == 'tool.completed' for e in events) == 3
                assert len(receipts) == 18
