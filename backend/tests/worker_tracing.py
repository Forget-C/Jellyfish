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
@pytest.mark.parametrize("sampled", [1, 2])
async def test_thread_isolation(request, sampled):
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

        snapshot = {"operation_root": f"{number:032x}"}
        if number <= 2:
            flag = "01" if number == sampled else "00"
            snapshot["_traceparent"] = f"00-{number + 10:032x}-{'b'*16}-{flag}"
        elif number == 3:
            snapshot["_traceparent"] = f"00-{'0'*32}-{'b'*16}-01"
        task = SimpleNamespace(id=number, kind="script_simplify", input_snapshot=snapshot)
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
    jobs = {s.attributes["task.id"]: s for s in spans if s.name == "task.execute"}
    assert set(jobs) == {sampled, 3, 4}
    assert jobs[sampled].context.trace_id == sampled + 10
    assert jobs[sampled].parent.span_id == int("b"*16, 16)
    assert jobs[3].parent is jobs[4].parent is None
    assert jobs[3].context.trace_id != jobs[4].context.trace_id
    assert max(jobs[i].start_time for i in (3, 4)) < min(jobs[i].end_time for i in (3, 4))
    assert {s.context.trace_id for s in spans} == {job.context.trace_id for job in jobs.values()}
    for number, job in jobs.items():
        assert job.attributes["operation.id"] == f"{number:032x}"
        assert not job.links
        branch = {s.context.span_id: s for s in spans if s.context.trace_id == job.context.trace_id}
        call, = [s for s in branch.values() if s.attributes.get("openinference.span.kind") == "LLM"]
        assert job.start_time <= call.start_time < call.end_time <= job.end_time
        ancestors = []
        while call is not job:
            call = branch.pop(call.parent.span_id)
            ancestors.append(call.name)
        assert "thread.execute" in ancestors
