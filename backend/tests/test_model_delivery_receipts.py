"""核对实际模型协议回执及受控代理的外发边界。"""
import asyncio
import json

import httpx
import pytest
from sqlalchemy.exc import SQLAlchemyError

from app.core.contracts.model_provider import ModelProviderConfig
from app.core.integrations.langchain_chat import LangChainChatModelAdapter
from app.core.integrations.openai.chat import OpenAICompatibleChat
from app.core.integrations.openai.responses import OpenAIResponses
from app.services.llm.task_dispatch import on_dispatch_loop
from app.services.one_shot_agents import SCRIPT_SIMPLIFICATION


async def test_storage_failure_cannot_trigger_an_implicit_plain_request():
    attempts = []

    async def authorize(body):
        attempts.append(body)
        raise SQLAlchemyError('reservation interrupted')

    config = ModelProviderConfig('openai', 'synthetic', 'http://localhost/v1', on_dispatch_loop(authorize))
    provider = OpenAICompatibleChat(config, 'sample', {}, lambda: httpx.AsyncClient(
        transport=httpx.MockTransport(lambda _request: pytest.fail('预占失败后不得发送'))))
    client = LangChainChatModelAdapter(provider=provider, model_name='sample', tools_available=True)
    with pytest.raises(SQLAlchemyError):
        await asyncio.to_thread(SCRIPT_SIMPLIFICATION.invoke, client, {'script_text': '天亮时雨停了。'})
    assert len(attempts) == 1 and attempts[0]['tools']


def model(adapter, content, receipts):
    async def authorize(_body):
        async def record(response):
            receipts.append(response)
        return record

    def transport(_request):
        return httpx.Response(200, content=content, headers={'content-type': 'text/event-stream'})

    config = ModelProviderConfig('openai', 'synthetic', 'http://localhost/v1', authorize)
    return adapter(config, 'sample', {}, lambda: httpx.AsyncClient(transport=httpx.MockTransport(transport)))


@pytest.mark.parametrize('adapter', [OpenAICompatibleChat, OpenAIResponses])
@pytest.mark.parametrize('body', [b'{', b'{"status":"completed"}'])
async def test_invalid_response_records_one_sent_request(adapter, body):
    receipts = []
    with pytest.raises((ValueError, KeyError)):
        await model(adapter, body, receipts).invoke([{'role': 'user', 'content': 'test'}])
    assert receipts == ['failed']


async def test_stream_keeps_raw_usage_when_framework_fills_missing_output():
    chunk = {'choices': [{'index': 0, 'delta': {'content': '收到'}, 'finish_reason': 'stop'}],
             'usage': {'prompt_tokens': 17}}
    body = ('data: ' + json.dumps(chunk) + '\n\ndata: [DONE]\n\n').encode()
    receipts = []
    client = LangChainChatModelAdapter(provider=model(OpenAICompatibleChat, body, receipts),
                                       model_name='sample', streaming=True)
    message = await client.ainvoke('测试')
    assert message.response_metadata['token_usage'] == receipts[0].usage == {'prompt_tokens': 17}
    assert message.usage_metadata['output_tokens'] == 0


@pytest.mark.parametrize('reason', ['stop', 'tool_calls', None])
async def test_stream_with_tool_calls_never_settles_as_plain_reply(reason):
    receipts = []
    parts = [{'content': '检查中'}, {'tool_calls': [
        {'index': 0, 'id': 'job', 'type': 'function', 'function': {'name': 'inspect_artifact', 'arguments': '{"file_id":'}},
    ]}, {'tool_calls': [{'index': 0, 'function': {'arguments': '"x"}'}}]}]
    events = []
    for i, part in enumerate(parts):
        choice = {'index': 0, 'delta': part}
        if reason and i == 2:
            choice['finish_reason'] = reason
        events.append('data: ' + json.dumps({'choices': [choice]}) + '\n\n')
    content = (''.join(events) + 'data: [DONE]\n\n').encode()
    provider = model(OpenAICompatibleChat, content, receipts)
    assert [event async for event in provider.stream([{'role': 'user', 'content': 'test'}])]
    receipt, = receipts
    choice, = receipt.choices
    assert choice.text == '检查中'
    call, = choice.tool_calls
    assert call['id'] == 'job' and json.loads(call['function']['arguments']) == {'file_id': 'x'}


async def test_responses_stream_keeps_call_and_response_identity():
    events = [
        {'type': 'response.output_item.added', 'output_index': 1,
         'item': {'type': 'function_call', 'call_id': 'job', 'name': 'inspect_artifact'}},
        {'type': 'response.function_call_arguments.delta', 'output_index': 1, 'delta': '{"file_id":"x"}'},
        {'type': 'response.completed', 'response': {'id': 'resp_test', 'status': 'completed'}},
    ]
    receipts = []
    wire = ''.join('data: ' + json.dumps(event) + '\n\n' for event in events).encode()
    provider = model(OpenAIResponses, wire, receipts)
    assert [event async for event in provider.stream([{'role': 'user', 'content': 'test'}])]
    receipt, = receipts
    choice, = receipt.choices
    assert choice.response_id == 'resp_test' and choice.finish_reason == 'tool_calls'
    call, = choice.tool_calls
    assert call['id'] == 'job' and json.loads(call['function']['arguments']) == {'file_id': 'x'}


@pytest.mark.parametrize('adapter,chunk', [
    (OpenAICompatibleChat, {'choices': [{'index': 0, 'delta': {'content': '片段'}}]}),
    (OpenAIResponses, {'type': 'response.output_text.delta', 'delta': '片段'}),
])
async def test_stream_cancel_after_first_delta_retains_one_partial_receipt(adapter, chunk):
    receipts = []
    waiting = asyncio.Event()

    async def content():
        yield ('data: ' + json.dumps(chunk) + '\n\n').encode()
        waiting.set()
        await asyncio.Event().wait()

    provider = model(adapter, content(), receipts)
    stream = provider.stream([{'role': 'user', 'content': '测试'}])
    assert (await anext(stream)).text == '片段'
    read = asyncio.create_task(anext(stream))
    await asyncio.wait_for(waiting.wait(), 2)
    read.cancel()
    with pytest.raises(asyncio.CancelledError):
        await read
    assert receipts == ['partial']
