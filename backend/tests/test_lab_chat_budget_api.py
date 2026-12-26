"""Observe bounded tool rereads and partial delivery through laboratory chat."""

import json

import httpx
import pytest
from sqlalchemy import select

from app.models.llm import Model
from app.models.task import TaskOutput
from app.services.studio.experiment_messages import LAB_TOOL_RESULTS_KEY, ExperimentMessageDraft, append_experiment_messages
from tests.agent_validation.lab_safety import archived_media
from tests.chat_events import wait_for_chat_event
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # pylint: disable=unused-import
from tests.test_lab_chat_compaction_api import lab, reply  # pylint: disable=unused-import


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_lab_reread_shrinks_and_delivers_partial_reply_at_input_limit(lab, monkeypatch):
    client, url = lab
    session_id = url.rsplit('/', 1)[-1]
    window = 8192
    original = '冻结的原始画面观察。' * 8000
    file_id = await archived_media(client, url, 'image')
    async with client.canvas_sessions.begin() as db:
        output = await db.scalar(select(TaskOutput).where(TaskOutput.file_id == file_id))
        (await db.get(Model, 'lab-text')).capability_profile = {
            'tool_calling': True, 'native_streaming': False, 'max_input_tokens': window,
        }
        await append_experiment_messages(db, session_id=session_id, drafts=[ExperimentMessageDraft(
            role='user', content='查阅参考图', payload={'turn_id': 'analysis', LAB_TOOL_RESULTS_KEY: {
                'inspect': {'tool': 'inspect_artifact', 'status': 'success', 'content': '历史摘要', 'original': original,
                            'file_id': file_id, 'archive': [output.task_id, output.ordinal, 'image']},
            }},
        )])

    pages = []
    rejected = []
    summary = '已核对部分依据。'
    original_send = httpx.AsyncClient.send

    async def provider(http, request, **kwargs):
        if request.url.host != 'example.test':
            return await original_send(http, request, **kwargs)
        body = json.loads(request.content)
        tool_messages = [message['content'] for message in body['messages'] if message['role'] == 'tool']
        if sum(len(text) for text in tool_messages) // 2 > window:
            rejected.append(len(tool_messages))
            return httpx.Response(400, request=request, json={'error': {
                'type': 'invalid_request_error', 'code': 'context_length_exceeded',
                'message': 'This model maximum context length is 8192 tokens.',
            }})
        if tool_messages:
            page = json.loads(tool_messages[-1])
            pages.append(page)
            if page['status'] != 'available' or page['next_offset'] is None:
                return reply(request, body, '已收到最后一页。')
        offset = pages[-1]['next_offset'] if pages else 0
        return reply(request, body, None if pages else summary, call=(f'page-{len(pages)}', 'read_tool_result', {
            'turn_id': 'analysis', 'tool_call_id': 'inspect', 'offset': offset,
        }))

    monkeypatch.setattr(httpx.AsyncClient, 'send', provider)
    # 合法归档还会声明解读和修订工具。附上核对清单，使最后一页只剩部分空间。
    question = '完整回读画面观察，逐项核实：' + '。'.join(f'第{i}个镜头的色调' for i in range(60))
    accepted = await client.post(url + '/turns', json={'request_id': 'read', 'text': question})
    assert accepted.status_code == 202, accepted.text
    terminal = await wait_for_chat_event(client, url, 'read', 'turn.completed', 'turn.failed')
    assert not rejected, rejected
    available = [page for page in pages if page['status'] == 'available']
    assert len(available) >= 2 and len(available[-1]['content']) < len(available[0]['content'])
    offset = 0
    for page in available:
        assert page['content'] == original[offset:page['next_offset']]
        offset += len(page['content'])
        assert page['next_offset'] == offset
    assert terminal['type'] == 'turn.failed'
    assert terminal['payload']['error'] == 'ASSISTANT_CONTEXT_LIMIT_EXCEEDED'
    assert summary in terminal['payload']['text'] and f'字符偏移量 {offset}' in terminal['payload']['text']
    snapshot = (await client.get(url + '/snapshot')).json()['data']['history']
    assert snapshot['active_turn'] is None
    assert snapshot['messages'][-1]['content'] == terminal['payload']['text']
    assert snapshot['tool_calls']['read'][0]['state'] == 'completed'
