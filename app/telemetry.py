"""OpenTelemetry tracing for the API and the worker, exported to Jaeger over OTLP/HTTP.

Off by default: with OTEL_EXPORTER_OTLP_ENDPOINT unset nothing is set up and no spans are recorded.
`make obs` (compose's `obs` profile) starts Jaeger and points the endpoint at it.

Every app and worker gets its own TracerProvider, passed explicitly to the instrumentation, rather
than the process-global one. Tests can then capture spans in memory per app. It's also why SQL
tracing attaches an EngineTracer to our one engine instead of calling
SQLAlchemyInstrumentor().instrument(), which patches create_engine process-wide and only works
once per process.
"""

import os
from datetime import UTC, datetime, timedelta
from urllib.parse import urlparse

from flask import Flask
from opentelemetry.context import Context
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.instrumentation.flask import FlaskInstrumentor
from opentelemetry.instrumentation.sqlalchemy.engine import EngineTracer
from opentelemetry.metrics import NoOpMeter
from opentelemetry.sdk.resources import SERVICE_NAME, Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.trace.propagation.tracecontext import TraceContextTextMapPropagator
from sqlalchemy import Engine

ENDPOINT_ENV = "OTEL_EXPORTER_OTLP_ENDPOINT"
_W3C = TraceContextTextMapPropagator()
_EPOCH = datetime(1970, 1, 1, tzinfo=UTC)


def otlp_endpoint() -> str | None:
    """The collector's base URL (the exporter appends /v1/traces), or None when tracing is off."""
    endpoint = os.environ.get(ENDPOINT_ENV, "").strip()
    if not endpoint:
        return None
    url = urlparse(endpoint)
    if url.scheme not in ("http", "https") or not url.netloc:
        raise ValueError(
            f"{ENDPOINT_ENV} must be an http(s) URL like http://jaeger:4318, got {endpoint!r}"
        )
    return endpoint


def tracer_provider_from_env(service_name: str) -> TracerProvider | None:
    """A provider exporting `service_name`'s spans in batches, or None when tracing is off."""
    endpoint = otlp_endpoint()
    if endpoint is None:
        return None
    provider = TracerProvider(resource=Resource.create({SERVICE_NAME: service_name}))
    provider.add_span_processor(
        BatchSpanProcessor(OTLPSpanExporter(endpoint=f"{endpoint.rstrip('/')}/v1/traces"))
    )
    return provider


def instrument_flask(app: Flask, provider: TracerProvider) -> None:
    """One server span per request. Health checks are excluded: containers poll them every few
    seconds, and those traces would bury real traffic."""
    FlaskInstrumentor.instrument_app(app, tracer_provider=provider, excluded_urls="healthz")


def instrument_engine(engine: Engine, provider: TracerProvider) -> EngineTracer:
    """One client span per SQL statement, as a child of whatever span is current."""
    tracer = provider.get_tracer("opentelemetry.instrumentation.sqlalchemy")
    # The tracer also counts pool connections as a metric; metrics aren't exported here.
    connections = NoOpMeter("sedaro-nano").create_up_down_counter("db.client.connections.usage")
    return EngineTracer(tracer, engine, connections)


def current_traceparent() -> str | None:
    """The current span as a W3C `traceparent` header value, or None outside a recorded trace.

    Stored on a run so the worker can continue the trace of the request that queued it.
    """
    carrier: dict[str, str] = {}
    _W3C.inject(carrier)
    return carrier.get("traceparent")


def context_from_traceparent(traceparent: str | None) -> Context:
    """The trace context to continue. Missing or malformed (it comes from a database column) gives
    an empty context, so the run starts a fresh trace instead of failing."""
    return _W3C.extract({"traceparent": traceparent}) if traceparent else Context()


def unix_nanos(moment: datetime) -> int:
    """A timezone-aware datetime as integer Unix nanoseconds (spans' clock), without float error."""
    return (moment - _EPOCH) // timedelta(microseconds=1) * 1_000
