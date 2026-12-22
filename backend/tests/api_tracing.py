"""Explicit SDK checks for HTTP sampling and sensitive fields."""

from fastapi import FastAPI
from fastapi.testclient import TestClient
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

from app.observability import instrument_api

PATH = "/api/v1/text/simplification/tasks"


def test_parent_decision():
    app = FastAPI()
    app.post(PATH)(lambda: {})
    sink = InMemorySpanExporter()
    provider = instrument_api(app, sink)
    with TestClient(app) as client:
        for flag in ("00", "01"):
            parent = f"00-{'a'*32}-{'b'*16}-{flag}"
            assert client.post(PATH, headers={"traceparent": parent}).is_success
            assert provider.force_flush()
            spans = sink.get_finished_spans()
            if flag == "00":
                assert not spans
            else:
                assert spans[0].parent.span_id == int("b"*16, 16)
                assert spans[0].context.trace_id == int("a"*32, 16)
        sink.clear()
        assert client.post(PATH, headers={"traceparent": "broken"}).is_success
        assert provider.force_flush()
        assert sink.get_finished_spans()[0].parent is None
    provider.shutdown()


def test_private_request():
    app = FastAPI()

    @app.post(PATH)
    def fail():
        raise RuntimeError("private-marker")

    sink = InMemorySpanExporter()
    provider = instrument_api(app, sink)
    with TestClient(app, raise_server_exceptions=False) as client:
        assert client.post(PATH + "?token=private-marker", headers={
            "authorization": "private-marker", "user-agent": "private-marker",
            "tracestate": "a=private-marker", "traceparent": f"00-{'a'*32}-{'b'*16}-01",
        }).status_code == 500
        client.get("/health")
    provider.shutdown()
    spans = sink.get_finished_spans()
    assert spans
    for span in spans:
        assert span.attributes["http.route"] == PATH
        assert "private-marker" not in span.to_json() + str(span.parent)


def test_untrusted_exception_event(caplog):
    from opentelemetry import trace

    app = FastAPI()

    @app.post(PATH)
    def fail():
        span = trace.get_current_span()
        span.add_event("exception", {"exception.type": "private-marker", "exception.stacktrace": "private-marker"})
        raise RuntimeError("private-marker")

    sink = InMemorySpanExporter()
    provider = instrument_api(app, sink)
    with TestClient(app, raise_server_exceptions=False) as client:
        assert client.post(PATH, headers={"cookie": "session=private-marker"}, content=b"private-marker").status_code == 500
    provider.shutdown()
    span, = sink.get_finished_spans()
    assert span.attributes["http.route"] == PATH
    assert "private-marker" not in span.to_json() + caplog.text


def test_native_capacity(monkeypatch):
    from opentelemetry.sdk.trace.export import SimpleSpanProcessor

    monkeypatch.setenv("OTEL_SPAN_EVENT_COUNT_LIMIT", "256")
    provider = instrument_api(FastAPI(), InMemorySpanExporter())
    # Inspect synthetic SDK output before the application drops non-public fields.
    sink = InMemorySpanExporter()
    provider.add_span_processor(SimpleSpanProcessor(sink))
    for extra in (0, 1):
        text = "文" * (131072 + extra)
        with provider.get_tracer(__name__).start_as_current_span("capacity") as span:
            span.set_attribute("text", text)
            for i in range(511 + extra):
                span.set_attribute(str(i), i)
            for _ in range(128 + extra):
                span.add_event("event")
        record, = sink.get_finished_spans()
        assert len(record.attributes) == 512
        assert record.attributes["text"] == "文" * 131072
        assert len(record.events) == 128
        sink.clear()
    provider.shutdown()
