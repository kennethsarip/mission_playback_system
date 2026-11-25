"""Tracing (M6.1): every API request is one trace with its SQL as child spans; off by default.

Spans are captured in memory through an explicit TracerProvider handed to create_app, so no test
touches the process-global provider or a real collector.
"""

from collections.abc import Iterator

import pytest
from flask import Flask
from opentelemetry.sdk.trace import ReadableSpan, TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
from opentelemetry.trace import SpanKind

from app import create_app
from telemetry import tracer_provider_from_env


@pytest.fixture
def exporter() -> InMemorySpanExporter:
    return InMemorySpanExporter()


@pytest.fixture
def traced_app(pg_url: str, engine, exporter: InMemorySpanExporter) -> Iterator[Flask]:
    provider = TracerProvider()
    provider.add_span_processor(SimpleSpanProcessor(exporter))
    app = create_app(pg_url, tracer_provider=provider)
    app.config.update(TESTING=True)
    yield app
    provider.shutdown()


def server_span(spans: list[ReadableSpan]) -> ReadableSpan:
    (span,) = [s for s in spans if s.kind is SpanKind.SERVER]
    return span


def test_a_request_is_one_trace_with_its_sql_as_child_spans(traced_app, exporter):
    assert traced_app.test_client().get("/runs").status_code == 200
    spans = exporter.get_finished_spans()
    request = server_span(spans)
    assert request.name == "GET /runs"
    assert request.attributes["http.status_code"] == 200
    sql = [s for s in spans if "db.statement" in (s.attributes or {})]
    assert any("FROM runs" in s.attributes["db.statement"] for s in sql)
    for span in sql:
        assert span.context.trace_id == request.context.trace_id
        assert span.parent is not None and span.parent.span_id == request.context.span_id


def test_a_failed_request_is_traced_with_its_status(traced_app, exporter):
    resp = traced_app.test_client().get("/runs/00000000-0000-0000-0000-000000000000")
    assert resp.status_code == 404
    assert server_span(exporter.get_finished_spans()).attributes["http.status_code"] == 404


def test_health_checks_are_not_traced(traced_app, exporter):
    """Containers poll /healthz every few seconds: neither it nor its SQL may become traces."""
    assert traced_app.test_client().get("/healthz").status_code == 200
    assert exporter.get_finished_spans() == ()


def test_tracing_is_off_without_an_endpoint(monkeypatch, pg_url, engine):
    monkeypatch.delenv("OTEL_EXPORTER_OTLP_ENDPOINT", raising=False)
    assert tracer_provider_from_env("sedaro-nano-api") is None
    assert "tracer_provider" not in create_app(pg_url).extensions


def test_an_endpoint_turns_tracing_on_under_the_service_name(monkeypatch):
    monkeypatch.setenv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://jaeger:4318")
    provider = tracer_provider_from_env("sedaro-nano-api")
    try:
        assert provider is not None
        assert provider.resource.attributes["service.name"] == "sedaro-nano-api"
    finally:
        provider.shutdown()


@pytest.mark.parametrize("endpoint", ["jaeger:4318", "ftp://jaeger:4318", "http://"])
def test_a_malformed_endpoint_is_rejected(monkeypatch, endpoint):
    monkeypatch.setenv("OTEL_EXPORTER_OTLP_ENDPOINT", endpoint)
    with pytest.raises(ValueError, match="OTEL_EXPORTER_OTLP_ENDPOINT"):
        tracer_provider_from_env("sedaro-nano-api")
