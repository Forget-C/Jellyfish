"""Observe chat tool requests outside policy and projection middleware."""
from contextlib import suppress
from contextvars import ContextVar

from langchain.agents.middleware import wrap_tool_call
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


@wrap_tool_call
async def trace_chat_tool(request, handler):
    call = request.tool_call
    span = None
    with suppress(Exception):
        span = _tracer.start_span("tool.request", attributes={"openinference.span.kind": "CHAIN"})
    if span is None:
        return await handler(request)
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
        response = await handler(request)
        with suppress(Exception):
            if current.outcome is None and getattr(response, "status", None) == "error":
                current.decide("failed")
            _output(span, response, "tool.feedback")
        return response
    finally:
        _handler.reset(token)
        if parent is not None:
            with suppress(Exception):
                context.detach(parent)
        with suppress(Exception):
            span.end()


def observe_tools(layers):
    if _tracer is not None:
        layers.append(trace_chat_tool)


def tool_decision(outcome):
    """Only the policy or receipt owner knows whether this call was skipped."""
    current = _handler.get()
    if current and outcome in ("rejected", "reused"):
        with suppress(Exception):
            current.decide(outcome)
