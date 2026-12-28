"""独立运行，使用合成文本、本机实收与进程内原生导出。"""

import json
from http.server import ThreadingHTTPServer
from threading import Thread

import httpx
from opentelemetry.instrumentation.httpx import HTTPXClientInstrumentor
from opentelemetry.instrumentation.threading import ThreadingInstrumentor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
from opentelemetry.trace import SpanKind
import pytest

from app.core.contracts.model_provider import ModelProviderConfig
from app.core.integrations.openai.chat import OpenAICompatibleChat
from app.observability import instrument_worker
from tests.agent_validation.controlled import provider
from tests.simplification_baseline import TEXT, RESULT, USAGE


@pytest.fixture
def setup():
    sink = InMemorySpanExporter()
    sdk = instrument_worker(sink)
    receipts, replies = [], []
    class LocalProvider(provider(receipts, iter(replies), usage=USAGE)):
        def do_POST(self):
            self.path = self.path.partition("?")[0]
            super().do_POST()

        def log_message(self, format, *args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), LocalProvider) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            config = ModelProviderConfig("openai", "private-marker", f"http://127.0.0.1:{server.server_port}")
            yield sdk, sink, receipts, replies, config
        finally:
            server.shutdown()
            thread.join()
            sdk.shutdown()
            HTTPXClientInstrumentor().uninstrument()
            ThreadingInstrumentor().uninstrument()


@pytest.mark.asyncio
async def test_direct(setup):
    sdk, sink, receipts, replies, config = setup
    replies.append((json.dumps(RESULT), "stop"))
    model = OpenAICompatibleChat(config, "gpt-4o-mini", {"temperature": 0.1}, httpx.AsyncClient)
    result = await model.invoke([{"role": "user", "content": TEXT}], options={"temperature": 0.3})
    assert json.loads(result.choices[0].text) == RESULT
    receipt, = receipts
    assert receipt["request"]["messages"][0]["content"] == TEXT
    sdk.force_flush()
    spans = sink.get_finished_spans()
    call, = [s for s in spans if s.attributes.get("openinference.span.kind") == "LLM"]
    post, = [s for s in spans if s.kind == SpanKind.CLIENT]
    assert post.parent.span_id == call.context.span_id
    assert post.attributes["http.response.status_code"] == 200
    assert call.attributes["llm.model_name"] == receipt["request"]["model"]
    assert call.attributes["gen_ai.response.model"] == receipt["response"]["model"]
    assert json.loads(call.attributes["llm.invocation_parameters"])["temperature"] == receipt["request"]["temperature"]
    assert call.attributes["gen_ai.response.finish_reasons"] == ("stop",)


@pytest.mark.asyncio
@pytest.mark.parametrize("delivery, error, status", [(400, httpx.HTTPStatusError, 400),
                                                     ("cut_body", httpx.RemoteProtocolError, 200)])
async def test_failure(setup, delivery, error, status):
    sdk, sink, receipts, replies, config = setup
    replies.append(("private-marker", delivery))
    model = OpenAICompatibleChat(config, "gpt-4o", {}, httpx.AsyncClient)
    with pytest.raises(error):
        await model.invoke([{"role": "user", "content": TEXT}])
    assert len(receipts) == 1
    sdk.force_flush()
    spans = sink.get_finished_spans()
    call, = [s for s in spans if s.attributes.get("openinference.span.kind") == "LLM"]
    post, = [s for s in spans if s.kind == SpanKind.CLIENT]
    assert post.attributes["http.response.status_code"] == status
    assert call.status.status_code.name == "ERROR"
    assert "gen_ai.response.finish_reasons" not in call.attributes
    assert "gen_ai.response.model" not in call.attributes
    assert all("private-marker" not in span.to_json() for span in spans)


@pytest.mark.asyncio
@pytest.mark.parametrize("host", ["simplify", "harness"])
async def test_agent(setup, host, monkeypatch):
    import asyncio
    from langchain_core.messages import HumanMessage, SystemMessage
    from app.core.integrations.langchain_chat import LangChainChatModelAdapter
    from app.services.directing.storyboard_harness import StoryboardHarness
    from app.services.one_shot_agents import SCRIPT_SIMPLIFICATION
    from app.worker_tracing import execute_thread

    sdk, sink, receipts, replies, config = setup
    replies.append((json.dumps(RESULT), "stop"))
    model = OpenAICompatibleChat(config, "gpt-4o-mini", {}, httpx.AsyncClient)
    adapter = LangChainChatModelAdapter(provider=model, model_name="gpt-4o-mini")
    if host == "simplify":
        from app.chains.agents.script_simplifier_agent import ScriptSimplifierAgent

        replies.append((json.dumps(RESULT), "stop"))
        with monkeypatch.context() as disabled:
            disabled.setattr(model.__class__, "observe_call", None)
            disabled.setattr(ScriptSimplifierAgent, "observe_render", None)
            baseline = await asyncio.to_thread(SCRIPT_SIMPLIFICATION.invoke, adapter, {"script_text": TEXT})
        before, = receipts
        receipts.clear()
        result = await asyncio.to_thread(execute_thread, sdk, SCRIPT_SIMPLIFICATION.invoke, adapter, {"script_text": TEXT})
        assert result == baseline
        assert receipts[0]["request"] == before["request"]
        assert result.simplified_script_text == RESULT["simplified_script_text"]
    else:
        harness = StoryboardHarness(adapter, 10)
        result = await asyncio.to_thread(harness.invoke, [SystemMessage("Summarize"), HumanMessage(TEXT)])
        assert json.loads(result.text) == RESULT
    receipt, = receipts
    assert TEXT in receipt["request"]["messages"][-1]["content"]
    sdk.force_flush()
    spans = sink.get_finished_spans()
    call, = [s for s in spans if s.attributes.get("openinference.span.kind") == "LLM"]
    post, = [s for s in spans if s.kind == SpanKind.CLIENT]
    assert post.parent.span_id == call.context.span_id
    assert call.attributes["llm.model_name"] == receipt["request"]["model"]
    if host == "simplify":
        from app.chains.agents.script_simplifier_agent import SCRIPT_SIMPLIFIER_PROMPT
        rendered, = [s for s in spans if s.attributes.get("openinference.span.kind") == "PROMPT"]
        assert rendered.attributes["llm.prompt_template.template"] == SCRIPT_SIMPLIFIER_PROMPT.template
        assert json.loads(rendered.attributes["llm.prompt_template.variables"]) == {"script_text": TEXT}
        assert rendered.attributes["output.value"] == receipt["request"]["messages"][-1]["content"]
        assert json.loads(call.attributes["framework.messages"])[-1]["content"] == rendered.attributes["output.value"]
        assert not any(s.attributes.get("openinference.span.kind") == "TOOL" for s in spans)



@pytest.mark.asyncio
async def test_responses_retry(setup):
    from app.core.integrations.openai.responses import OpenAIResponses

    sdk, sink, receipts, replies, config = setup
    replies.extend([("", 503), ("private-marker", "stop")])
    params = {"max_retries": 1, "max_tokens": 20, "default_query": {"sig": "private-marker"},
              "default_headers": {"Cookie": "private-marker"}, "metadata": {"password": "private-marker"},
              "reasoning": {"summary": "private-marker"}}
    model = OpenAIResponses(config, "private-marker", params, httpx.AsyncClient)
    result = await model.invoke([{"role": "user", "content": [
        {"type": "text", "text": TEXT},
        {"type": "image_url", "image_url": {"url": "data:image/png;base64,private-marker"}},
    ]}])
    assert result.choices[0].text == "private-marker"
    first, second = receipts
    assert first["request"] == second["request"]
    assert "private-marker" in first["request"]["input"][0]["content"][1]["image_url"]
    sdk.force_flush()
    spans = sink.get_finished_spans()
    call, = [s for s in spans if s.attributes.get("openinference.span.kind") == "LLM"]
    attempts = [s for s in spans if s.kind == SpanKind.CLIENT and s.parent.span_id == call.context.span_id]
    assert [s.attributes["http.response.status_code"] for s in attempts] == [503, 200]
    assert "gen_ai.response.model" not in call.attributes and "llm.model_name" not in call.attributes
    assert json.loads(call.attributes["llm.invocation_parameters"]) == {"max_output_tokens": 20, "stream": False}
    assert all("private-marker" not in span.to_json() for span in spans)


def test_input_layers(setup, monkeypatch):
    from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage
    from app.core.integrations.langchain_chat import LangChainChatModelAdapter
    from app.core.integrations.openai.responses import OpenAIResponses
    from app.worker_tracing import execute_thread

    sdk, sink, receipts, replies, config = setup
    replies.extend([("完成", "stop")] * 2)
    model = OpenAIResponses(config, "gpt-4o", {}, httpx.AsyncClient)
    adapter = LangChainChatModelAdapter(provider=model, model_name="gpt-4o", tools_available=True)
    tool = {"name": "event_progress", "description": "查当前事件。", "parameters": {"type": "object", "properties": {}}}
    bound = adapter.bind_tools([tool], response_format={"type": "json_object"})
    messages = [
        SystemMessage("你是场记。"), HumanMessage("事实是昨夜下雨。"), AIMessage("前次已记录。"),
        HumanMessage(TEXT), AIMessage("", tool_calls=[{"name": "event_progress", "args": {}, "id": "call_42"}]),
        ToolMessage("事件已完成。", tool_call_id="call_42"),
    ]
    with monkeypatch.context() as disabled:
        disabled.setattr(model.__class__, "observe_call", None)
        assert bound.invoke(messages).content == "完成"
    assert execute_thread(sdk, bound.invoke, messages).content == "完成"
    before, after = receipts
    request = after["request"]
    assert request == before["request"]
    assert request["input"][-1] == {"type": "function_call_output", "call_id": "call_42", "output": "事件已完成。"}
    sdk.force_flush()
    call, = [s for s in sink.get_finished_spans() if s.attributes.get("openinference.span.kind") == "LLM"]
    attrs = call.attributes
    assert json.loads(attrs["framework.messages"]) == [
        {"role": m.type, "content": m.content} for m in messages
    ]
    assert json.loads(attrs["input.value"]) == request["input"]
    assert json.loads(attrs["llm.tools.0.tool.json_schema"]) == request["tools"][0]
    assert attrs["model.output_format"] == request["text"]["format"]["type"]


@pytest.mark.asyncio
async def test_chat_projection(setup):
    sdk, sink, receipts, replies, config = setup
    replies.append(("完成", "stop"))
    model = OpenAICompatibleChat(config, "gpt-4o", {}, httpx.AsyncClient)
    messages = [
        {"role": "user", "content": "混合 https://private-marker/?sig=private-marker"},
        {"role": "assistant", "content": "", "tool_calls": [
            {"id": "call_1", "type": "function", "function": {"name": "read_canvas", "arguments": "{}"}},
        ]},
        {"role": "tool", "tool_call_id": "call_1", "content": "场景已读取。"},
        {"role": "user", "content": "长" * 131073},
    ]
    await model.invoke(messages)
    receipt, = receipts
    assert receipt["request"]["messages"] == messages
    sdk.force_flush()
    spans = sink.get_finished_spans()
    call, = [s for s in spans if s.attributes.get("openinference.span.kind") == "LLM"]
    projected = json.loads(call.attributes["input.value"])
    assert projected[1:3] == messages[1:3]
    assert projected[0] == projected[3] == {"role": "user"}
    assert call.attributes["input.omitted"]
    assert all("private-marker" not in span.to_json() for span in spans)
