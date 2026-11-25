"""One trace per run (M6.2): POST /runs → queue wait → simulation → frame inserts, end to end.

The API stores the request's W3C `traceparent` on the run row. The worker continues that trace,
so a run's whole life is one trace in Jaeger, however long it queued and whichever worker ran it.
"""

from collections.abc import Iterator

import pytest
from flask import Flask
from opentelemetry.sdk.trace import ReadableSpan, TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
from opentelemetry.trace import SpanKind, StatusCode
from sqlalchemy import Engine, update
from sqlalchemy.orm import Session

import worker as worker_module
from app import create_app
from db import make_engine
from db.models import Run
from telemetry import instrument_engine
from tests.test_jobs import ITERATIONS, SCENARIO, get_run, make_worker, queue_runs
from worker import Heartbeat

# A batch holds BATCH_STEPS steps' worth of frames, and the buffer starts with the initial
# state (one frame per agent), so the 5 steps go out as [t0 + step 1], [2, 3], [4, 5], then the
# final status commit with no frames left.
BATCH_STEPS = 2
BATCHES = 4


@pytest.fixture
def exporter() -> InMemorySpanExporter:
    return InMemorySpanExporter()


@pytest.fixture
def provider(exporter: InMemorySpanExporter) -> Iterator[TracerProvider]:
    provider = TracerProvider()
    provider.add_span_processor(SimpleSpanProcessor(exporter))
    yield provider
    provider.shutdown()


@pytest.fixture
def traced_app(pg_url: str, engine: Engine, provider: TracerProvider) -> Flask:
    app = create_app(pg_url, tracer_provider=provider)
    app.config.update(TESTING=True)
    return app


@pytest.fixture
def traced_engine(pg_url: str, engine: Engine, provider: TracerProvider) -> Iterator[Engine]:
    """The worker's own engine with SQL tracing, as worker.main() sets it up. Separate from the
    shared test engine so its event listeners don't outlive the test."""
    worker_engine = make_engine(pg_url)
    instrument_engine(worker_engine, provider)
    yield worker_engine
    worker_engine.dispose()


def by_name(spans: tuple[ReadableSpan, ...], name: str) -> list[ReadableSpan]:
    return [s for s in spans if s.name == name]


def one(spans: tuple[ReadableSpan, ...], name: str) -> ReadableSpan:
    (span,) = by_name(spans, name)
    return span


def parent_id(span: ReadableSpan) -> int | None:
    return span.parent.span_id if span.parent else None


def post_run(app: Flask) -> str:
    resp = app.test_client().post("/runs", json={"scenario": SCENARIO, "iterations": ITERATIONS})
    assert resp.status_code == 202
    return resp.get_json()["id"]


def test_post_runs_stores_the_requests_trace_context_on_the_run(traced_app, exporter, engine):
    run_id = post_run(traced_app)
    request = one(exporter.get_finished_spans(), "POST /runs")
    version, trace_id, span_id, flags = get_run(engine, run_id).traceparent.split("-")
    assert version == "00"
    assert int(flags, 16) & 0x01  # sampled: the worker's spans are recorded too
    assert int(trace_id, 16) == request.context.trace_id
    assert int(span_id, 16) == request.context.span_id


def test_without_tracing_a_run_has_no_trace_context(client, engine):
    resp = client.post("/runs", json={"scenario": SCENARIO, "iterations": ITERATIONS})
    assert get_run(engine, resp.get_json()["id"]).traceparent is None


def test_a_run_is_one_trace_from_the_post_to_the_last_insert(
    traced_app, traced_engine, provider, exporter, engine
):
    run_id = post_run(traced_app)
    request = one(exporter.get_finished_spans(), "POST /runs")
    exporter.clear()

    worker = make_worker(traced_engine, tracer_provider=provider, batch_steps=BATCH_STEPS)
    assert worker.run_once()
    spans = exporter.get_finished_spans()
    assert {s.context.trace_id for s in spans} == {request.context.trace_id}

    # The queue wait and the execution hang off the POST that queued the run.
    queued, execute = one(spans, "queue.wait"), one(spans, "run.execute")
    assert parent_id(queued) == parent_id(execute) == request.context.span_id
    assert execute.kind is SpanKind.CONSUMER
    assert execute.attributes["run.id"] == run_id
    assert execute.attributes["run.status"] == "succeeded"

    # The queue wait spans exactly created_at → started_at, as the database recorded them
    # (Postgres keeps microseconds; spans count nanoseconds).
    run = get_run(engine, run_id)
    assert queued.start_time == round(run.created_at.timestamp() * 1e6) * 1000
    assert queued.end_time == round(run.started_at.timestamp() * 1e6) * 1000

    # Inside the execution: one build, then alternating compute and insert, one pair per batch.
    build = one(spans, "sim.build")
    steps, inserts = by_name(spans, "sim.step"), by_name(spans, "db.frames.insert")
    assert len(steps) == len(inserts) == BATCHES
    for span in (build, *steps, *inserts):
        assert parent_id(span) == execute.context.span_id
    timeline = sorted((build, *steps, *inserts), key=lambda s: s.start_time)
    assert [s.name for s in timeline] == ["sim.build"] + ["sim.step", "db.frames.insert"] * BATCHES
    frames_per_batch = BATCH_STEPS * len(SCENARIO["agents"])
    assert [s.attributes["frames"] for s in inserts] == [frames_per_batch] * 3 + [0]

    # The SQL of each insert is nested under it (the final, empty one inserts no frames).
    frame_sql = [
        s for s in spans if "INSERT INTO frames" in (s.attributes or {}).get("db.statement", "")
    ]
    assert [parent_id(s) for s in frame_sql] == [s.context.span_id for s in inserts[:3]]


def test_a_run_queued_without_tracing_starts_its_own_trace(engine, provider, exporter):
    queue_runs(engine, 1)
    assert make_worker(engine, tracer_provider=provider).run_once()
    spans = exporter.get_finished_spans()
    execute = one(spans, "run.execute")
    assert execute.parent is None
    assert {s.context.trace_id for s in spans} == {execute.context.trace_id}


def test_a_malformed_trace_context_starts_a_fresh_trace(engine, provider, exporter):
    """The column crosses a process boundary: garbage in it must not break the run."""
    (run_id,) = queue_runs(engine, 1)
    with Session(engine) as s:
        s.execute(update(Run).where(Run.id == run_id).values(traceparent="not-a-traceparent"))
        s.commit()
    assert make_worker(engine, tracer_provider=provider).run_once()
    assert one(exporter.get_finished_spans(), "run.execute").parent is None
    assert get_run(engine, run_id).status.value == "succeeded"


def test_a_failed_run_is_an_error_span_with_the_exception(engine, provider, exporter, monkeypatch):
    def explode(scenario, iterations, on_frame, **_):
        raise RuntimeError("diverged")

    monkeypatch.setattr(worker_module, "simulate", explode)
    queue_runs(engine, 1)
    make_worker(engine, tracer_provider=provider).run_once()
    execute = one(exporter.get_finished_spans(), "run.execute")
    assert execute.status.status_code is StatusCode.ERROR
    assert execute.attributes["run.status"] == "failed"
    (event,) = [e for e in execute.events if e.name == "exception"]
    assert event.attributes["exception.message"] == "diverged"


def test_without_a_tracer_provider_the_worker_records_nothing(engine, exporter):
    queue_runs(engine, 1)
    assert make_worker(engine).run_once()
    assert exporter.get_finished_spans() == ()


def test_an_idle_workers_polling_is_not_traced(traced_engine, provider, exporter):
    """An idle worker polls every second; each poll's SQL would otherwise be a trace of its own."""
    assert not make_worker(traced_engine, tracer_provider=provider).run_once()
    assert exporter.get_finished_spans() == ()


def test_heartbeats_are_not_traced(traced_engine, engine, exporter):
    queue_runs(engine, 1)
    claimed = make_worker(engine).claim()
    assert Heartbeat(traced_engine, claimed.id, "w1").beat()
    assert exporter.get_finished_spans() == ()
