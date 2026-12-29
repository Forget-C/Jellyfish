"""Independent stream acceptance with a gated loopback provider."""
import json

import httpx
from opentelemetry import trace
import pytest

from app.core.contracts.model_provider import ModelProviderConfig
from app.core.integrations.openai.chat import OpenAICompatibleChat
from app.core.integrations.openai.responses import OpenAIResponses
# pylint: disable=unused-import
from tests.test_lab_stream_execution import segments
from tests.model_tracing import setup
from tests.test_lab_chat_compaction_api import lab, canvas_client, canvas_file_store
# pylint: enable=unused-import


def provider(server, adapter, timeout=5):
    config = ModelProviderConfig("openai", "private-marker", f"http://127.0.0.1:{server.server_port}")
    return adapter(config, "gpt-4o", {}, lambda: httpx.AsyncClient(timeout=timeout))


@pytest.mark.parametrize("adapter,reason", [(OpenAICompatibleChat, "tool_calls"), (OpenAIResponses, "incomplete")])
async def test_segments(setup, segments, adapter, reason):
    sdk, sink, *_ = setup
    server, requests, release = segments
    server.reason = reason
    model = provider(server, adapter)
    messages = [{"role": "user", "content": [{"type": "image_url", "image_url": {"url": "data:image/png;base64,private-marker"}}]}]
    events = model.stream(messages)
    parent = trace.get_current_span()
    assert (await anext(events)).text == "阵"
    assert trace.get_current_span() is parent
    release.set()
    delta, end = [event async for event in events]
    if reason == "tool_calls":
        assert delta.tool_calls[0]["id"] == "late-image"
    else:
        assert delta.text == "雨"
    assert end.finish_reason == reason
    request, = requests
    assert "private-marker" in json.dumps(request)
    sdk.force_flush()
    spans = sink.get_finished_spans()
    call, = [s for s in spans if s.attributes.get("openinference.span.kind") == "LLM"]
    post, = [s for s in spans if s.kind == trace.SpanKind.CLIENT]
    assert post.parent.span_id == call.context.span_id
    assert call.attributes["gen_ai.response.finish_reasons"] == (reason,)
    assert call.attributes["stream.first_text_ms"] >= 0
    assert ("stream.first_tool_ms" in call.attributes) == (reason == "tool_calls")
    assert json.loads(call.attributes["input.value"]) == [{"role": "user"}]
    assert all("private-marker" not in span.to_json() for span in spans)


@pytest.mark.parametrize("outcome", ["timeout", "cancelled", "interrupted"])
async def test_interruption(setup, segments, outcome):
    sdk, sink, *_ = setup
    server, requests, release = segments
    server.reason = "eof"
    model = provider(server, OpenAICompatibleChat, timeout=0.3)
    events = model.stream([{"role": "user", "content": "天气"}])
    assert (await anext(events)).text == "阵"
    if outcome == "cancelled":
        await events.aclose()
    else:
        if outcome == "interrupted":
            release.set()
        error, = [event async for event in events]
        assert error.kind == "error"
    release.set()
    server.reason = "stop"
    reply = [event async for event in model.stream([{"role": "user", "content": "下一轮"}])]
    assert reply[-1].finish_reason == "stop"
    assert len(requests) == 2
    sdk.force_flush()
    failed, success = [s for s in sink.get_finished_spans() if s.attributes.get("openinference.span.kind") == "LLM"]
    assert failed.attributes["stream.outcome"] == outcome
    assert failed.status.status_code == trace.StatusCode.ERROR
    assert success.attributes["stream.outcome"] == "completed"
    assert failed.context.trace_id != success.context.trace_id


@pytest.mark.parametrize("canvas_client", ["app-handler-file"], indirect=True)
@pytest.mark.parametrize("mode", ["sync", "stream", "trial", "opaque"])
async def test_lab_turn(setup, lab, mode):
    from app.models.llm import Model, Provider
    from tests.chat_events import wait_for_chat_event

    sdk, sink, receipts, replies, config = setup
    client, url = lab
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, "canvas-provider")).base_url = config.base_url
        if mode != "sync":
            (await db.get(Model, "lab-text")).capability_profile = {}
    body = {"request_id": "12345678-1234-4234-8234-123456789abc", "text": "天气"}
    if mode == "opaque":
        body["request_id"] = "private-marker"
    if mode == "trial":
        session = await client.post("/api/v1/studio/experiment-sessions", json={"lab_type": "text"})
        url = "/api/v1/studio/chat/sessions/text/" + session.json()["data"]["id"]
        body = {"model_id": "lab-text", "content": "天气"}
    replies.append(("阵雨", "stop") if mode == "sync" else (
        [({"content": "阵"}, None), ({"content": "雨"}, "stop")], "chunks"))
    response = await client.post(url + "/turns", json=body, headers={"Idempotency-Key": "trial"})
    assert response.status_code == 202, response.text
    turn = response.json()["data"]["turn_id"]
    end = await wait_for_chat_event(client, url, turn, "turn.completed", "turn.failed")
    assert end["type"] == "turn.completed"
    snapshot = (await client.get(url + "/snapshot")).json()["data"]
    assert all(row["role"] != "task" for row in snapshot["history"]["messages"])
    assert snapshot["history"]["messages"][-1]["content"] == "阵雨"
    receipt, = receipts
    assert "天气" in str(receipt["request"]["messages"][-1])
    sdk.force_flush()
    spans = sink.get_finished_spans()
    call, = [s for s in spans if s.attributes.get("openinference.span.kind") == "LLM"]
    assert ("stream.first_text_ms" in call.attributes) == (mode != "sync")
    if mode == "opaque":
        assert "turn.id" not in call.attributes
        assert all("private-marker" not in span.to_json() for span in spans)
    else:
        assert call.attributes["turn.id"] == turn
    assert all(s.kind != trace.SpanKind.CONSUMER for s in spans)


def test_synchronous_agent_stream(setup):
    from app.core.integrations.langchain_chat import LangChainChatModelAdapter
    from app.worker_tracing import execute_thread

    sdk, sink, receipts, replies, config = setup
    replies.append(([({"content": "阵"}, None), ({"content": "雨"}, "stop")], "chunks"))
    model = OpenAICompatibleChat(config, "gpt-4o", {}, httpx.AsyncClient)
    adapter = LangChainChatModelAdapter(provider=model, model_name="gpt-4o", streaming=True)
    assert execute_thread(sdk, adapter.invoke, "天气").text == "阵雨"
    assert len(receipts) == 1
    sdk.force_flush()
    call, = [s for s in sink.get_finished_spans() if s.attributes.get("openinference.span.kind") == "LLM"]
    assert call.attributes["stream.outcome"] == "completed"


@pytest.mark.parametrize("outcome", ["interrupted", "cancelled", "completed"])
async def test_usage_before_close(setup, segments, outcome):
    from tests.model_tracing import usage_reports

    sdk, sink, *_ = setup
    server, requests, release = segments
    server.reason = "stop" if outcome == "completed" else "eof"
    server.usage = {"prompt_tokens": 7, "completion_tokens": 0}
    model = provider(server, OpenAICompatibleChat)
    events = model.stream([{"role": "user", "content": "天气"}])
    assert (await anext(events)).text == "阵"
    if outcome == "cancelled":
        await events.aclose()
        release.set()
    else:
        release.set()
        tail = [event async for event in events]
        assert tail[-1].kind == ("completed" if outcome == "completed" else "error")
    assert len(requests) == 1
    sdk.force_flush()
    spans = sink.get_finished_spans()
    assert usage_reports(spans) == [{"prompt": 7, "completion": 0}]
    call, = [s for s in spans if s.name == "model.invoke"]
    assert call.attributes["stream.outcome"] == outcome


@pytest.mark.parametrize("count", [2, 17])
async def test_multiple_finishes(setup, segments, count):
    from tests.model_tracing import usage_reports

    sdk, sink, *_ = setup
    server, requests, release = segments
    server.reason = "stop"
    server.extra_choices = [{"index": i, "delta": {"content": "晴"}, "finish_reason": "length"}
                            for i in range(1, count)]
    server.usage = {"prompt_tokens": 7, "completion_tokens": 3, "total_tokens": 10}
    release.set()
    model = provider(server, OpenAICompatibleChat)
    events = [event async for event in model.stream([{"role": "user", "content": "天气"}], options={"n": count})]
    assert len(requests) == 1 and requests[0]["n"] == count
    reasons = tuple(event.finish_reason for event in events if event.kind == "completed")
    assert reasons == ("stop",) + ("length",) * (count - 1)
    sdk.force_flush()
    spans = sink.get_finished_spans()
    assert usage_reports(spans) == [{"prompt": 7, "completion": 3, "total": 10}]
    call, = [s for s in spans if s.name == "model.invoke"]
    assert call.attributes["gen_ai.response.finish_reasons"] == reasons[:16]
