"""Observe deterministic workflow runs through synchronous LangGraph callbacks."""

from contextlib import contextmanager
from contextvars import ContextVar

from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.tracers.context import register_configure_hook
from opentelemetry import context, trace

from app.standard_workflows import current_origin
from app.standard_workflows.carriers import NodeFacts, node_facts

_handler = ContextVar("workflow_handler", default=None)
register_configure_hook(_handler, inheritable=True)


class WorkflowCalls(BaseCallbackHandler):
    """Never inspect graph inputs, outputs, dynamic names or exception contents."""

    run_inline = True

    def __init__(self, tracer, nodes):
        self.tracer = tracer
        self.nodes = frozenset(nodes)
        self.calls = {}

    def on_chain_start(self, serialized, inputs, *, run_id, parent_run_id=None, metadata=None, name=None, **kwargs):
        if not current_origin():
            return
        attributes = {"openinference.span.kind": "CHAIN"}
        if parent_run_id is not None:
            if name not in self.nodes or (metadata or {}).get("langgraph_node") != name:
                return
            attributes["workflow.node"] = name
        span = self.tracer.start_span("workflow.node" if parent_run_id else "workflow.run", attributes=attributes)
        token = context.attach(trace.set_span_in_context(span))
        self.calls[run_id] = span, token, node_facts.set(NodeFacts() if parent_run_id else None)

    def on_chain_end(self, outputs, *, run_id, **kwargs):
        self._finish(run_id)

    def on_chain_error(self, error, *, run_id, **kwargs):
        self._finish(run_id, failed=True)

    def _finish(self, run_id, failed=False):
        call = self.calls.pop(run_id, None)
        if not call:
            return
        span, token, facts_token = call
        facts = node_facts.get()
        node_facts.reset(facts_token)
        context.detach(token)
        try:
            if failed:
                span.set_status(trace.StatusCode.ERROR)
            if facts:
                if facts.received:
                    span.set_attribute("workflow.received", facts.received)
                if facts.dependencies:
                    span.set_attribute("workflow.dependencies", facts.dependencies)
        finally:
            span.end()


@contextmanager
def observe(provider, nodes):
    """Scope the callback to the current synchronous execution and its branches."""
    token = _handler.set(WorkflowCalls(provider.get_tracer(__name__), nodes))
    try:
        yield
    finally:
        _handler.reset(token)
