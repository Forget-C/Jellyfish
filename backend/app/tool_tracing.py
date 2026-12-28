"""Observe chat tool requests outside policy and projection middleware."""
from contextlib import contextmanager, suppress
from contextvars import ContextVar
from pathlib import Path
from time import monotonic

from langchain.agents.middleware import AgentMiddleware
from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.tracers.context import register_configure_hook
from opentelemetry import context, trace

from app.trace_ids import safe_id
from app.turn_context import current_turn
from app.model_inputs import KNOWN_TOOLS, approved_call_id, approved_prose

_handler = ContextVar("chat_tool_handler", default=None)
register_configure_hook(_handler, inheritable=False)
_tracer = None
_specialist_index = ContextVar("specialist_index", default=None)


def install(provider):
    global _tracer
    _tracer = provider.get_tracer(__name__)


def _output(span, response, prefix):
    content = getattr(response, "content", None)
    if isinstance(content, str):
        span.set_attribute(prefix + ".characters", len(content))
    if getattr(response, "status", None) == "error":
        span.set_status(trace.StatusCode.ERROR)


class ToolCall(BaseCallbackHandler):
    """Native completion observes the tool output before result middleware."""

    run_inline = True

    def __init__(self, span, call_id):
        self.span = span
        self.call_id = call_id
        self.outcome = None
        self.specialists = {}
        self.reused = set()

    def decide(self, outcome):
        self.outcome = outcome
        self.span.set_attribute("tool.outcome", outcome)

    def on_tool_end(self, output, **kwargs):
        if getattr(output, "tool_call_id", None) == self.call_id:
            self.span.set_attribute("openinference.span.kind", "TOOL")
            self.decide("executed")
            _output(self.span, output, "tool.output")
            content = getattr(output, "content", None)
            if getattr(output, "status", None) == "success" and content and approved_prose(content):
                self.span.set_attribute("output.value", content)


@contextmanager
def _observe_tool(request):
    call = request.tool_call
    span = None
    with suppress(Exception):
        span = _tracer.start_span("tool.request", attributes={"openinference.span.kind": "CHAIN"})
    if span is None:
        yield None
        return
    current = ToolCall(span, call.get("id"))
    token = _handler.set(current)
    parent = None
    try:
        with suppress(Exception):
            parent = context.attach(trace.set_span_in_context(span))
            if safe_id(turn := current_turn.get()):
                span.set_attribute("turn.id", turn)
            if approved_call_id(call["id"]):
                span.set_attribute("tool.call.id", call["id"])
            if call["name"] in KNOWN_TOOLS:
                span.set_attribute("tool.name", call["name"])
        yield current
    finally:
        _handler.reset(token)
        if parent is not None:
            with suppress(Exception):
                context.detach(parent)
        with suppress(Exception):
            span.end()


def _feedback(current, response):
    if current is not None:
        with suppress(Exception):
            if current.outcome is None and getattr(response, "status", None) == "error":
                current.decide("failed")
            _output(current.span, response, "tool.feedback")
    return response


class TraceChatTool(AgentMiddleware):
    """Preserve each host's synchronous or asynchronous execution mode."""

    def wrap_tool_call(self, request, handler):
        with _observe_tool(request) as current:
            return _feedback(current, handler(request))

    async def awrap_tool_call(self, request, handler):
        with _observe_tool(request) as current:
            return _feedback(current, await handler(request))


def observe_tools(layers):
    if _tracer is not None:
        layers.append(TraceChatTool())


def tool_decision(outcome):
    """Only the policy or receipt owner knows whether this call was skipped."""
    current = _handler.get()
    if current and outcome in ("rejected", "reused"):
        with suppress(Exception):
            current.decide(outcome)


@contextmanager
def specialist_scope(task_id):
    """Associate concurrent preparation and invocation without timing skipped work."""
    current = _handler.get()
    token = _specialist_index.set(current.specialists.get(task_id) if current else None)
    try:
        yield
    finally:
        _specialist_index.reset(token)


@contextmanager
def specialist_call(result, prerequisites, selected):
    """Only the actual specialist invocation owns time, never preparation or replay."""
    with _operation("canvas.specialist", {"openinference.span.kind": "AGENT"}) as span:
        if span is not None:
            with suppress(Exception):
                span.set_attributes({
                    "specialist.role": result.role, "specialist.cards": len(result.card_ids),
                    "specialist.attachments": len(selected), "specialist.prerequisites": len(prerequisites),
                })
                if _specialist_index.get() is not None:
                    span.set_attribute("specialist.index", _specialist_index.get())
        yield span


@contextmanager
def _operation(name, attributes):
    if _tracer is None:
        yield None
        return
    span = token = None
    with suppress(Exception):
        span = _tracer.start_span(name, attributes=attributes)
        token = context.attach(trace.set_span_in_context(span))
    try:
        yield span
    except BaseException:
        with suppress(Exception):
            span.set_status(trace.StatusCode.ERROR)
        raise
    finally:
        if token is not None:
            with suppress(Exception):
                context.detach(token)
        if span is not None:
            with suppress(Exception):
                span.end()


def specialist_answer(span, answer):
    """Project only plain prose from the agent return, before business checks."""
    if span is not None:
        with suppress(Exception):
            content = answer["messages"][-1].content
            if approved_prose(content):
                span.set_attribute("output.value", content)


def specialist_batch(tasks, completed):
    """Keep arbitrary model-selected IDs local. Export only position in the tool batch."""
    current = _handler.get()
    if current:
        with suppress(Exception):
            current.specialists = {item.id: index for index, item in enumerate(tasks)}
            current.reused = current.specialists.keys() & completed.keys()


def specialist_results(results):
    current = _handler.get()
    if current:
        with suppress(Exception):
            current.span.set_attribute("specialist.outcomes", [
                "reused" if item.id in current.reused else item.status for item in results
            ])


@contextmanager
def observe_skill(skill, origin):
    """Only project metadata of product packages. Never pass the body to the tracer."""
    current = _handler.get() if origin == "tool" else None
    span = current.span if current else None
    with suppress(Exception):
        if span is None and _tracer is not None:
            span = _tracer.start_span("skill.load", attributes={"openinference.span.kind": "CHAIN"})
    if span is None:
        yield lambda: None
        return
    outcome = "failed" if skill else "rejected"
    start = monotonic()

    def completed():
        nonlocal outcome
        outcome = "completed"

    try:
        with suppress(Exception):
            if origin in ("storyboard-design", "footage-continuity-review"):
                span.set_attribute("skill.source", "delegated")
                span.set_attribute("skill.role", origin)
                if _specialist_index.get() is not None:
                    span.set_attribute("specialist.index", _specialist_index.get())
            else:
                span.set_attribute("skill.source", origin if origin in ("preload", "tool") else "direct")
            root = Path(__file__).parent
            if skill and skill.path.parent.parent in (root / "assistant_skills", root / "services/chapters/skills"):
                span.set_attribute("skill.id", skill.id)
                span.set_attribute("skill.name", skill.name)
                span.set_attribute("skill.version", skill.version)
        yield completed
    finally:
        with suppress(Exception):
            span.set_attribute("skill.outcome", outcome)
            if current:
                span.set_attribute("skill.duration_ms", (monotonic() - start) * 1000)
            if outcome != "completed":
                span.set_status(trace.StatusCode.ERROR)
        if not current:
            with suppress(Exception):
                span.end()


def project_lookup(queries, rows):
    """只记实际返回的项目查询类别与状态，不携带检索词、候选或出处。"""
    current = _handler.get()
    if not current or not current.span.is_recording():
        return
    with suppress(Exception):
        allowed = ('完整', '已提供', '资料未建立', '仍有剩余', '触限', '查询失败', '读取受限',
                   '范围内无匹配', '无权访问', '引用失效', '批次已确认依据', '超出批次范围')
        outcomes = []
        for index, (query, row) in enumerate(zip(queries, rows), 1):
            if query.project:
                kind = 'chapter' if query.summary_index or query.chapter_indices else 'project'
                status = row.get('project', {}).get('status')
                outcomes.append(f"{index}:{kind}:{status if status in allowed else '未知'}")
        if outcomes:
            current.span.set_attribute('project.lookup', ','.join(outcomes))


_approval = ContextVar("canvas_approval", default=None)


@contextmanager
def approval_call(source, automatic):
    """Align verdicts, decisions and receipts by service group order without exporting group IDs."""
    if not automatic or _tracer is None:
        yield
        return
    attributes = {"openinference.span.kind": "CHAIN"}
    if safe_id(source):
        attributes["turn.id"] = source
    with _operation("canvas.approval", attributes) as span:
        records = {}
        token = _approval.set(records)
        try:
            yield
        finally:
            _approval.reset(token)
            with suppress(Exception):
                for field in ("opinions", "results", "receipts"):
                    if any(field in row for row in records.values()):
                        span.set_attribute("approval." + field, [row.get(field, "absent") for row in records.values()])


def approval_group(group, **fields):
    records = _approval.get()
    if records is not None:
        with suppress(Exception):
            records.setdefault(group, {}).update(fields)
