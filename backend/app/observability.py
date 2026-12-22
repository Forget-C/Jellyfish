"""Optional development tracing, loaded only by serving processes."""

from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import ReadableSpan, SpanLimits, TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.sdk.trace.sampling import DEFAULT_ON
from opentelemetry.trace import SpanContext, Status

ROUTE = "/text/simplification/tasks"


def _identity(context):
    if context is None:
        return None
    return SpanContext(context.trace_id, context.span_id, context.is_remote, context.trace_flags)


class RequestBatch(BatchSpanProcessor):
    """Only enqueue the static acceptance route and safe HTTP metadata."""

    def on_end(self, span):
        attributes = span.attributes
        route = attributes.get("http.route", "")
        method = attributes.get("http.request.method", attributes.get("http.method"))
        if not route.endswith(ROUTE) or method != "POST":
            return
        safe = {"http.route": route, "http.request.method": method}
        code = attributes.get("http.response.status_code", attributes.get("http.status_code"))
        if isinstance(code, int):
            safe["http.response.status_code"] = code
        for event in span.events:
            if event.name == "exception":
                safe["error.type"] = event.attributes.get("exception.type", "Exception")
                break
        super().on_end(ReadableSpan(
            name=f"POST {route}", context=_identity(span.context), parent=_identity(span.parent),
            resource=span.resource, attributes=safe, kind=span.kind,
            start_time=span.start_time, end_time=span.end_time, status=Status(span.status.status_code),
            instrumentation_scope=span.instrumentation_scope,
        ))


def instrument_api(app, exporter):
    """Use an application-local provider so the SDK owns sampling decisions."""
    provider = TracerProvider(
        sampler=DEFAULT_ON,
        span_limits=SpanLimits(max_span_attributes=512, max_attribute_length=131072),
        resource=Resource({
            "service.name": "jellyfish-api",
            "deployment.environment.name": "development",
            "openinference.project.name": "jellyfish",
        }),
    )
    provider.add_span_processor(RequestBatch(exporter))
    FastAPIInstrumentor.instrument_app(app, tracer_provider=provider, exclude_spans=["receive", "send"])
    return provider


def start_api(app, endpoint):
    """Install once during ASGI startup, after the reload supervisor has forked."""
    import re
    import requests
    from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter

    if getattr(app.state, "tracing", None):
        return
    if not re.fullmatch(r"http://127\.0\.0\.1:[0-9]{1,5}/v1/traces", endpoint):
        raise ValueError("Invalid local trace endpoint")
    session = requests.Session()
    session.trust_env = False
    session.max_redirects = 0
    exporter = OTLPSpanExporter(endpoint=endpoint, session=session, timeout=2)
    app.state.tracing = instrument_api(app, exporter)
    # Starlette has already built the stack to dispatch the lifespan event.
    app.middleware_stack = app.build_middleware_stack()
