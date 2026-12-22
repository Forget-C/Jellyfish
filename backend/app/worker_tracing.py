"""Trace synchronous text work and its LangChain calls, without serializing messages."""

from contextvars import ContextVar

from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.tracers.context import register_configure_hook
from opentelemetry import context, trace
from opentelemetry.instrumentation.httpx import HTTPXClientInstrumentor
from opentelemetry.instrumentation.threading import ThreadingInstrumentor

_handler = ContextVar("worker_model_handler", default=None)


class ModelCalls(BaseCallbackHandler):
    """Scope one native callback handler to one synchronous executor submission."""

    run_inline = True

    def __init__(self, tracer):
        self.tracer = tracer
        self.calls = {}

    def on_chat_model_start(self, serialized, messages, *, run_id, **kwargs):
        span = self.tracer.start_span("model.invoke", attributes={"openinference.span.kind": "LLM"})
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
    register_configure_hook(_handler, inheritable=True)
    ThreadingInstrumentor().instrument()
    HTTPXClientInstrumentor().instrument(tracer_provider=provider)


def in_model_call():
    handler = _handler.get()
    return handler is not None and bool(handler.calls)
