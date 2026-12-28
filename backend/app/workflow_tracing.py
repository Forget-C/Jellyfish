"""Observe deterministic workflow runs through synchronous LangGraph callbacks."""

from contextlib import contextmanager, suppress
from contextvars import ContextVar
import re

from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.tracers.context import register_configure_hook
from opentelemetry import context, trace

from app.standard_workflows import current_origin
from app.standard_workflows.carriers import NodeFacts, call_observer, node_facts

_handler = ContextVar("workflow_handler", default=None)
register_configure_hook(_handler, inheritable=True)


class WorkflowCalls(BaseCallbackHandler):
    """Never inspect graph inputs, outputs, dynamic names or exception contents."""

    run_inline = True

    def __init__(self, tracer, nodes):
        self.tracer = tracer
        self.nodes = frozenset(nodes)
        self.calls = {}

    @contextmanager
    def boundary(self, kind):
        """Do not export payloads, errors or arbitrary decision text."""
        span = token = None
        facts = {}
        with suppress(Exception):
            category = "TOOL" if kind == "restricted" else "CHAIN"
            span = self.tracer.start_span(f"workflow.{kind}", attributes={"openinference.span.kind": category})
            token = context.attach(trace.set_span_in_context(span))
        try:
            yield facts
        finally:
            with suppress(Exception):
                if token is not None:
                    context.detach(token)
            if span is not None:
                with suppress(Exception):
                    self._decision(span, kind, facts)
                with suppress(Exception):
                    span.end()

    @staticmethod
    def _decision(span, kind, facts):
        if "action" not in facts:
            span.set_status(trace.StatusCode.ERROR)
            return
        action = facts["action"]
        if kind == "decision":
            if facts["reason"] in {"goal_met", "no_progress", "protected", "exhausted", "verify",
                                    "received", "unresolved"}:
                span.set_attribute("workflow.reason", facts["reason"])
            if facts.get("capacity"):
                _limits(span, facts["capacity"])
        elif kind == "restricted":
            entry = action if action in ("lookup", "reject") else "submit"
            if facts["reason"] == "recursive_workflow":
                entry = "recursive_workflow"
            span.set_attribute("workflow.entry", entry)
        elif kind == "resume" and facts["reason"] == "verify_effect":
            span.set_attribute("workflow.recovery", "verify_effect")
        elif kind == "lookup":
            span.set_attribute("workflow.checkpoint", "lookup" if action == "lookup" else "rejected")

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
                if facts.references:
                    span.set_attribute("workflow.references", facts.references)
                if facts.specialist:
                    span.set_attribute("workflow.specialist", facts.specialist)
                if facts.received:
                    span.set_attribute("workflow.received", facts.received)
                if facts.dependencies:
                    span.set_attribute("workflow.dependencies", facts.dependencies)
        finally:
            span.end()


@contextmanager
def observe(provider, nodes):
    """Scope the callback to the current synchronous execution and its branches."""
    handler = WorkflowCalls(provider.get_tracer(__name__), nodes)
    token = _handler.set(handler)
    calls = call_observer.set(handler.boundary)
    try:
        yield
    finally:
        call_observer.reset(calls)
        _handler.reset(token)


def _limits(span, capacity):
    """只读本次裁决已有的限制和必要预留，不导出委派对象。"""
    limits, planned = [], []
    for (layer, unit), check in capacity.checks.items():
        if layer not in {"task", "operation", "model"} and not re.fullmatch(r"delegation:[0-9]{1,3}", layer):
            continue
        if unit not in {
            "requests", "tools", "corrections", "input", "output", "seconds",
        }:
            continue
        if check.reason in {"verify", "protected", "exhausted"}:
            limits.append(f"{layer}.{unit}.{check.reason}")
        if check.planned:
            planned.append(f"{layer}.{unit}={check.planned}")
    if limits:
        span.set_attribute("workflow.limits", sorted(limits))
    if planned:
        span.set_attribute("workflow.planned", sorted(planned))
