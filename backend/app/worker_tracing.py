"""Observe text adapter calls and existing synchronous callbacks."""

from contextlib import contextmanager, nullcontext
from contextvars import ContextVar
from functools import partial
import json
import math
import re

from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.tracers.context import register_configure_hook
from opentelemetry import context, trace
from opentelemetry.instrumentation.httpx import HTTPXClientInstrumentor
from opentelemetry.instrumentation.threading import ThreadingInstrumentor

from app.model_inputs import adapted_inputs, approved_prose, framework_inputs

_handler = ContextVar("worker_model_handler", default=None)
_active = ContextVar("provider_model_active", default=False)


def _render(prompt, variables):
    handler = _handler.get()
    if handler is None:
        return prompt.format(**variables)
    with handler.tracer.start_as_current_span(
        "prompt.render", attributes={"openinference.span.kind": "PROMPT"}, record_exception=False,
    ) as span:
        rendered = prompt.format(**variables)
        if span.is_recording():
            span.set_attribute("llm.prompt_template.template", prompt.template)
            source = variables.get("script_text")
            if approved_prose(source) and approved_prose(rendered):
                span.set_attribute("llm.prompt_template.variables", json.dumps({"script_text": source}, ensure_ascii=False))
                span.set_attribute("output.value", rendered)
            else:
                span.set_attribute("input.omitted", True)
        return rendered


def _model(span, key, value):
    # Opaque deployment aliases can contain credentials. Keep only known public model forms.
    if isinstance(value, str) and re.fullmatch(
        r"(?:gpt-[345](?:[.]\d{1,2}|o)?|o[134])(?:-mini|-nano|-turbo|-pro)?(?:-\d{4}-\d{2}-\d{2})?", value,
    ):
        span.set_attribute(key, value)


def _observe(span, *, body=None, response=None, result=None):
    if body is not None:
        adapted_inputs(span, body)
        _model(span, "llm.model_name", body.get("model"))
        params = {"stream": body["stream"] is True}
        for key in ("temperature", "top_p", "max_tokens", "max_completion_tokens", "max_output_tokens", "n"):
            value = body.get(key)
            if isinstance(value, bool):
                continue
            if isinstance(value, (int, float)) and abs(value) < 2**63 and math.isfinite(value):
                params[key] = value
        span.set_attribute("llm.invocation_parameters", json.dumps(params))
    if result is not None:
        _model(span, "gen_ai.response.model", response.get("model"))
        reasons = [choice.finish_reason for choice in result.choices[:16]]
        if reasons and all(reason in ("stop", "length", "tool_calls", "content_filter", "refusal",
                                      "failed", "cancelled", "incomplete") for reason in reasons):
            span.set_attribute("gen_ai.response.finish_reasons", reasons)


@contextmanager
def observe_call(tracer, endpoint):
    """Reuse the synchronous callback only when its span is current in this context."""
    current = trace.get_current_span()
    handler = _handler.get()
    reuse = handler and any(span is current for span, _ in tuple(handler.calls.values()))
    scope = nullcontext(current) if reuse else tracer.start_as_current_span(
        "model.invoke", attributes={"openinference.span.kind": "LLM"},
        record_exception=False, set_status_on_exception=False,
    )
    with scope as span:
        token = _active.set(True)
        try:
            span.set_attribute("model.protocol", endpoint)
            yield partial(_observe, span) if span.is_recording() else None
        except BaseException:
            span.set_status(trace.StatusCode.ERROR)
            raise
        finally:
            _active.reset(token)


class ModelCalls(BaseCallbackHandler):
    """Scope one native callback handler to one synchronous executor submission."""

    run_inline = True

    def __init__(self, tracer):
        self.tracer = tracer
        self.calls = {}

    def on_chat_model_start(self, serialized, messages, *, run_id, **kwargs):
        span = self.tracer.start_span("model.invoke", attributes={"openinference.span.kind": "LLM"})
        if span.is_recording():
            framework_inputs(span, messages)
        self.calls[run_id] = span, context.attach(trace.set_span_in_context(span))

    def on_llm_end(self, response, *, run_id, **kwargs):
        span, token = self.calls.pop(run_id)
        try:
            # Only optional cache details preserve absence in normalized usage metadata.
            usage = (response.llm_output or {}).get("token_usage")
            if isinstance(usage, dict):
                counts = {key: usage.get(key + "_tokens") for key in ("prompt", "completion", "total")}
                try:
                    from langchain_openai.chat_models.base import _create_usage_metadata
                    details = _create_usage_metadata(usage).get("input_token_details")
                except (ImportError, AttributeError, TypeError, ValueError):
                    # A changed adapter or malformed details must not discard valid totals.
                    details = None
                if isinstance(details, dict):
                    counts["prompt_details.cache_read"] = details.get("cache_read")
                for name, value in counts.items():
                    if isinstance(value, int) and not isinstance(value, bool) and 0 <= value < 2**63:
                        span.set_attribute("llm.token_count." + name, value)
        finally:
            context.detach(token)
            span.end()

    def on_llm_error(self, error, *, run_id, **kwargs):
        span, token = self.calls.pop(run_id)
        context.detach(token)
        span.set_status(trace.StatusCode.ERROR)
        span.end()


def execute_thread(provider, function, *args):
    """Threading instrumentation restores the submitting task's context."""
    tracer = provider.get_tracer(__name__)
    with tracer.start_as_current_span(
        "thread.execute", attributes={"openinference.span.kind": "CHAIN"}, record_exception=False,
    ):
        token = _handler.set(ModelCalls(tracer))
        try:
            return function(*args)
        finally:
            _handler.reset(token)


def install_hooks(provider):
    from app.core.integrations.openai.chat import OpenAIConnection

    from app.tool_tracing import install
    from app.chains.agents.script_simplifier_agent import ScriptSimplifierAgent

    install(provider)
    ScriptSimplifierAgent.observe_render = staticmethod(_render)
    OpenAIConnection.observe_call = staticmethod(partial(observe_call, provider.get_tracer(__name__)))
    register_configure_hook(_handler, inheritable=True)
    ThreadingInstrumentor().instrument()
    HTTPXClientInstrumentor().instrument(tracer_provider=provider)


def in_model_call():
    handler = _handler.get()
    return _active.get() or (handler is not None and bool(handler.calls))
