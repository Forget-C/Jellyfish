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
async def test_agent(setup, host):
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
        result = await asyncio.to_thread(execute_thread, sdk, SCRIPT_SIMPLIFICATION.invoke, adapter, {"script_text": TEXT})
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
