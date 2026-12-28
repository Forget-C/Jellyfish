"""独立运行，合成画布、公开会话回执、回环实收与原生导出。"""
import json

import pytest

from app.models.llm import Model, ModelSettings, Provider
from tests.chat_events import observe_canvas_turn, read_canvas_events
from tests.model_tracing import setup  # pylint: disable=unused-import
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # pylint: disable=unused-import


def read(call_id, limit=1):
    return ([{'id': call_id, 'type': 'function', 'function': {
        'name': 'read_canvas', 'arguments': json.dumps({'limit': limit, 'card_type': 'content.text'})}}], 'tool_calls')


async def configure_model(client, config):
    async with client.canvas_sessions.begin() as db:
        provider = await db.get(Provider, 'canvas-provider')
        provider.api_key = config.api_key
        provider.base_url = config.base_url
        db.add(Model(id='tool-model', name='tool-model', category='text', provider_id=provider.id,
                     capability_profile={'tool_calling': {'declaration': 'supported'}, 'max_input_tokens': 16000}))
        db.add(ModelSettings(id=1, default_text_model_id='tool-model'))


async def run_turn(client, config, text="先分析笔记", *, request_id="tool-turn"):
    await configure_model(client, config)
    canvas = (await client.post('/canvases', json={'name': '工具依据'})).json()['data']
    draft = dict(canvas['document'], cards=[
        {'id': 'notes', 'type': 'content.text', 'text': 'private-marker' * 1200},
        {'id': 'later', 'type': 'content.text', 'text': '稍后读取'},
    ])
    turn = await observe_canvas_turn(client, f"/canvases/{canvas['id']}/assistant", json={
        'request_id': request_id, 'text': text,
        'context': {'draft': draft, 'revision': canvas['revision'], 'scope': 'canvas'},
    })
    assert turn.event['type'] == 'turn.completed', turn.detail
    return await read_canvas_events(client, f"/canvases/{canvas['id']}/assistant")


@pytest.mark.asyncio
async def test_page(canvas_client, setup):
    sdk, sink, receipts, replies, config = setup
    replies.extend([read('call_1'), ('已分析', 'stop')])
    await run_turn(canvas_client, config)
    first, second = receipts
    assert 'read_canvas' in {t['function']['name'] for t in first['request']['tools']}
    result = second['request']['messages'][-1]
    assert result['tool_call_id'] == 'call_1'
    page = json.loads(result['content'])
    assert page['summarized'] and page['next_offset'] == 1
    sdk.force_flush()
    spans = sink.get_finished_spans()
    actual, = [s.attributes for s in spans if s.attributes.get('openinference.span.kind') == 'TOOL']
    assert actual['tool.call.id'] == 'call_1' and actual['tool.name'] == 'read_canvas'
    assert actual['tool.output.characters'] == len(result['content'])
    assert actual["tool.feedback.characters"] == len(result["content"])
    assert "output.value" not in actual
    models = [s.attributes for s in spans if s.attributes.get("openinference.span.kind") == "LLM"]
    assert any(json.loads(value)["function"]["name"] == "read_canvas"
               for key, value in models[0].items() if key.startswith("llm.tools."))
    messages = json.loads(models[-1]["input.value"])
    assert messages[-2]["tool_calls"][0]["id"] == messages[-1]["tool_call_id"] == "call_1"
    assert messages[-2]["tool_calls"][0]["function"] == {"name": "read_canvas"}
    assert all('private-marker' not in s.to_json() for s in spans)


@pytest.mark.asyncio
async def test_repeated_reads(canvas_client, setup):
    sdk, sink, receipts, replies, config = setup
    replies.extend([read('call_1'), read('call_2'), read('call_1'), read('call_1', 2), ('完成', 'stop')])
    events = await run_turn(canvas_client, config)
    assert [e['payload']['tool_call_id'] for e in events if e['type'] == 'tool.started'] == ['call_1', 'call_2']
    feedback = [r['request']['messages'][-1]['content'] for r in receipts[1:]]
    assert feedback[0] == feedback[2] and '调用编号已使用' in feedback[3]
    sdk.force_flush()
    calls = [s.attributes for s in sink.get_finished_spans() if s.name == 'tool.request']
    assert [c['tool.call.id'] for c in calls if c['openinference.span.kind'] == 'TOOL'] == ['call_1', 'call_2']
    assert [c.get('tool.outcome') for c in calls] == ['executed', 'executed', 'reused', 'rejected']


@pytest.mark.asyncio
async def test_invalid_arguments(canvas_client, setup):
    sdk, sink, receipts, replies, config = setup
    replies.extend([read('call_1', -1), ('结束', 'stop')])
    events = await run_turn(canvas_client, config)
    assert [e['payload']['tool_call_id'] for e in events if e['type'] == 'tool.failed'] == ['call_1']
    _, second = receipts
    assert second['request']['messages'][-1]['tool_call_id'] == 'call_1'
    sdk.force_flush()
    failed, = [s for s in sink.get_finished_spans() if s.name == 'tool.request']
    assert failed.attributes['openinference.span.kind'] == 'CHAIN'
    assert failed.attributes['tool.outcome'] == 'failed'
    assert failed.status.status_code.name == 'ERROR'


@pytest.mark.asyncio
async def test_concurrent_turns(setup):
    import asyncio
    import httpx
    from langchain.agents import create_agent
    from app.core.integrations.langchain_chat import LangChainChatModelAdapter
    from app.core.integrations.openai.chat import OpenAICompatibleChat
    from app.tool_tracing import TraceChatTool
    from app.turn_context import reply_turn

    sdk, sink, receipts, replies, config = setup

    def request_read(request):
        limit = {'甲': 1, '乙': 2}[request['messages'][0]['content']]
        return read('call_1', limit)[0]

    replies.extend([(request_read, 'tool_calls')] * 2 + [('完成', 'stop')] * 2)
    both = asyncio.Barrier(2)

    async def read_canvas(limit: int, card_type: str) -> str:
        """读取画布内容。"""
        await asyncio.wait_for(both.wait(), timeout=5)
        return {1: '窗外下着雨。', 2: '远处升起朝阳。'}[limit]

    model = OpenAICompatibleChat(config, 'gpt-4o', {}, httpx.AsyncClient)
    adapter = LangChainChatModelAdapter(provider=model, model_name='gpt-4o', tools_available=True)
    agent = create_agent(adapter, tools=[read_canvas], middleware=[TraceChatTool()])

    async def run(turn, question):
        async with reply_turn(turn):
            result = await agent.ainvoke({'messages': [{'role': 'user', 'content': question}]})
            assert result['messages'][-1].content == '完成'

    await asyncio.gather(run('a' * 32, '甲'), run('b' * 32, '乙'))
    sent = [r['request']['messages'] for r in receipts if r['request']['messages'][-1]['role'] == 'tool']
    assert sorted((m[0]['content'], m[-1]['tool_call_id'], m[-1]['content']) for m in sent) == [
        ('乙', 'call_1', '远处升起朝阳。'), ('甲', 'call_1', '窗外下着雨。'),
    ]
    sdk.force_flush()
    spans = sink.get_finished_spans()
    expected = [('a' * 32, 'call_1', '窗外下着雨。'), ('b' * 32, 'call_1', '远处升起朝阳。')]
    tools = [s.attributes for s in spans if s.name == 'tool.request']
    assert sorted((t['turn.id'], t['tool.call.id'], t['output.value']) for t in tools) == expected
    delivered = [(s.attributes['turn.id'], json.loads(s.attributes['input.value'])[-1])
                 for s in spans if s.name == 'model.invoke']
    assert sorted((turn, m['tool_call_id'], m['content']) for turn, m in delivered if m['role'] == 'tool') == expected
