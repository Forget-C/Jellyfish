"""Explicit SDK check for overlapping, failed and reused executor work."""

import asyncio
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from types import SimpleNamespace

from langchain_core.language_models.fake_chat_models import FakeListChatModel
from opentelemetry import trace
from opentelemetry.instrumentation.httpx import HTTPXClientInstrumentor
from opentelemetry.instrumentation.threading import ThreadingInstrumentor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
import pytest

from app.observability import instrument_worker, task_execution
from app.worker_tracing import execute_thread


@pytest.mark.asyncio
async def test_thread_isolation(request):
    sink = InMemorySpanExporter()
    provider = instrument_worker(sink)
    request.addfinalizer(HTTPXClientInstrumentor().uninstrument)
    request.addfinalizer(ThreadingInstrumentor().uninstrument)
    gate = Barrier(2, timeout=5)

    def invoke(fail):
        gate.wait()
        FakeListChatModel(responses=["private-marker"]).invoke(
            "private-marker", config={"metadata": {"password": "private-marker", "media": b"private-marker"}}
        )
        if fail:
            raise ValueError("private-marker")

    async def run(number):
        async def execute(task_id):
            work = pool.submit(execute_thread, provider, invoke, task_id == 1)
            await asyncio.wrap_future(work)

        task = SimpleNamespace(id=number, kind="script_simplify", input_snapshot={})
        with task_execution(provider, task):
            await execute(task.id)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = await asyncio.gather(run(1), run(2), return_exceptions=True)
        assert isinstance(results[0], ValueError)
        assert results[1] is None
        await asyncio.gather(run(3), run(4))
        assert not trace.get_current_span().get_span_context().is_valid
    provider.shutdown()
    spans = sink.get_finished_spans()
    assert all("private-marker" not in span.to_json() for span in spans)
    for number in range(1, 5):
        job, = [s for s in spans if s.attributes.get("task.id") == number]
        assert job.parent is None
        thread, = [s for s in spans if s.parent and s.parent.span_id == job.context.span_id]
        call, = [s for s in spans if s.parent and s.parent.span_id == thread.context.span_id]
        assert call.attributes["openinference.span.kind"] == "LLM"
