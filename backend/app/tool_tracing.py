"""Observe chat tool requests outside policy and projection middleware."""
from contextlib import contextmanager, suppress
from contextvars import ContextVar
from pathlib import Path
from time import monotonic

from langchain.agents.middleware import AgentMiddleware
from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.tracers.context import register_configure_hook
from opentelemetry import context, trace

from app.model_inputs import KNOWN_TOOLS, approved_call_id

_handler = ContextVar("chat_tool_handler", default=None)
register_configure_hook(_handler, inheritable=False)
_tracer = None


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

    def decide(self, outcome):
        self.outcome = outcome
        self.span.set_attribute("tool.outcome", outcome)

    def on_tool_end(self, output, **kwargs):
        if getattr(output, "tool_call_id", None) == self.call_id:
            self.span.set_attribute("openinference.span.kind", "TOOL")
            self.decide("executed")
            _output(self.span, output, "tool.output")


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
