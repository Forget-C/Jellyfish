"""Observe text adapter calls and existing synchronous callbacks."""

from contextlib import aclosing, contextmanager, nullcontext, suppress
from contextvars import ContextVar
from functools import partial
import asyncio
import json
import math
import re
from time import monotonic_ns

from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.tracers.context import register_configure_hook
from opentelemetry import context, trace
from opentelemetry.instrumentation.httpx import HTTPXClientInstrumentor
from opentelemetry.instrumentation.threading import ThreadingInstrumentor

from app.turn_context import current_turn, lab_purpose
from app.trace_ids import safe_id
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


_FINISH_REASONS = (
    "stop", "length", "tool_calls", "content_filter", "refusal", "failed", "cancelled", "incomplete",
)


def _reported_usage(span, endpoint, usage):
    """Only adapter receipts preserve absent counts. Framework summaries can repeat or infer them."""
    if not isinstance(usage, dict) or not span.is_recording():
        return
    counts = {key: usage.get(key + "_tokens") for key in ("prompt", "completion", "total")}
    try:
        from langchain_openai.chat_models.base import _create_usage_metadata, _create_usage_metadata_responses
        # Normalize optional cache details alone. Invalid sibling counts must not hide a valid cache read.
        if endpoint == "responses":
            metadata = _create_usage_metadata_responses({"input_tokens_details": usage.get("input_tokens_details")})
        else:
            metadata = _create_usage_metadata({"prompt_tokens_details": usage.get("prompt_tokens_details")})
        counts["prompt_details.cache_read"] = metadata.get("input_token_details", {}).get("cache_read")
    except (ImportError, AttributeError, TypeError, ValueError):
        pass
    for name, value in counts.items():
        if isinstance(value, int) and not isinstance(value, bool) and 0 <= value < 2**63:
            span.set_attribute("llm.token_count." + name, value)


def _observe(span, endpoint, *, body=None, response=None, result=None):
    if body is not None:
        turn = current_turn.get()
        if (purpose := lab_purpose.get()) in ("history_compaction", "runtime_summary"):
            span.set_attribute("lab.purpose", purpose)
        if safe_id(turn):
            span.set_attribute("turn.id", turn)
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
        _reported_usage(span, endpoint, result.usage)
        if len(result.choices) == 1 and approved_prose(result.choices[0].text) and result.choices[0].text:
            span.set_attribute("output.value", result.choices[0].text)
        else:
            span.set_attribute("output.omitted", True)
        _model(span, "gen_ai.response.model", response.get("model"))
        reasons = [choice.finish_reason for choice in result.choices[:16]]
        if reasons and all(reason in _FINISH_REASONS for reason in reasons):
            span.set_attribute("gen_ai.response.finish_reasons", reasons)


def _callback_span():
    current = trace.get_current_span()
    handler = _handler.get()
    if handler and any(span is current for span, _ in tuple(handler.calls.values())):
        return current
    return None


@contextmanager
def observe_call(tracer, endpoint):
    """Reuse the synchronous callback only when its span is current in this context."""
    current = _callback_span()
    scope = nullcontext(current) if current else tracer.start_as_current_span(
        "model.invoke", attributes={"openinference.span.kind": "LLM"},
        record_exception=False, set_status_on_exception=False,
    )
    with scope as span:
        token = _active.set(True)
        try:
            span.set_attribute("model.protocol", endpoint)
            yield partial(_observe, span, endpoint) if span.is_recording() else None
        except BaseException:
            span.set_status(trace.StatusCode.ERROR)
            raise
        finally:
            _active.reset(token)


async def observe_stream(tracer, endpoint, stream, messages, options):
    """Only activate the model during a pull. The consumer can resume in a different task."""
    started = monotonic_ns()
    current = span = None
    with suppress(Exception):
        current = _callback_span()
        span = current or tracer.start_span("model.invoke", attributes={"openinference.span.kind": "LLM"})
        span.set_attribute("model.protocol", endpoint)
    reported = None
    outcome = None

    def report(*, body=None, timeout=False, usage=None):
        nonlocal outcome, reported
        if usage is not None:
            reported = usage
        elif timeout:
            outcome = "timeout"
        else:
            _observe(span, endpoint, body=body)

    observe = None
    with suppress(Exception):
        observe = report if span is not None and span.is_recording() else None
    reasons = []
    first_text = first_tool = False
    try:
        async with aclosing(stream(messages, options, observe)) as events:
            if span is None:
                async for event in events:
                    yield event
                return
            while True:
                parent = None
                with suppress(Exception):
                    parent = context.attach(trace.set_span_in_context(span))
                token = _active.set(True)
                try:
                    event = await anext(events, None)
                finally:
                    _active.reset(token)
                    if parent is not None:
                        with suppress(Exception):
                            context.detach(parent)
                if event is None:
                    break
                if event.kind == "completed":
                    if outcome != "completed":
                        reported = event.usage or reported
                    outcome = "completed"
                elif event.kind == "error":
                    outcome = outcome or "interrupted"
                with suppress(Exception):
                    if event.text and not first_text:
                        first_text = True
                        span.set_attribute("stream.first_text_ms", (monotonic_ns() - started) / 1e6)
                    if event.tool_calls and not first_tool:
                        first_tool = True
                        span.set_attribute("stream.first_tool_ms", (monotonic_ns() - started) / 1e6)
                    if event.kind == "completed" and len(reasons) < 16:
                        reasons.append(event.finish_reason)
                yield event
    except (asyncio.CancelledError, GeneratorExit):
        outcome = outcome or "cancelled"
        raise
    finally:
        if span is not None:
            with suppress(Exception):
                span.set_attribute("stream.outcome", outcome or "interrupted")
                if outcome != "completed":
                    span.set_status(trace.StatusCode.ERROR)
                _reported_usage(span, endpoint, reported)
                if reasons and all(reason in _FINISH_REASONS for reason in reasons):
                    span.set_attribute("gen_ai.response.finish_reasons", reasons)
            if current is None:
                with suppress(Exception):
                    span.end()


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
        context.detach(token)
        span.end()

    def on_llm_error(self, error, *, run_id, **kwargs):
        span, token = self.calls.pop(run_id)
        context.detach(token)
        span.set_status(trace.StatusCode.ERROR)
        span.end()


def execute_thread(provider, function, *args, storyboard_stage=None):
    """Threading instrumentation restores the submitting task's context."""
    tracer = provider.get_tracer(__name__)
    with tracer.start_as_current_span(
        "thread.execute", attributes={"openinference.span.kind": "CHAIN"}, record_exception=False,
    ) as span:
        if storyboard_stage:
            span.set_attribute("storyboard.stage", storyboard_stage)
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
    OpenAIConnection.observe_stream = staticmethod(partial(observe_stream, provider.get_tracer(__name__)))
    register_configure_hook(_handler, inheritable=True)
    ThreadingInstrumentor().instrument()
    HTTPXClientInstrumentor().instrument(tracer_provider=provider)


def in_model_call():
    handler = _handler.get()
    return _active.get() or (handler is not None and bool(handler.calls))
