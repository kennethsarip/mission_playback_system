"""Worker process: runs queued simulations. Start with `python -m worker`; scale by starting more.

The `runs` table is the queue. A worker claims the oldest queued run with
`SELECT … FOR UPDATE SKIP LOCKED`, so concurrent workers never take the same run and never wait on
each other. While it executes, a background thread refreshes `heartbeat_at`. If a worker dies, its
heartbeat goes stale and any worker puts the run back in the queue (or fails it after
MAX_ATTEMPTS). Only the worker that owns a run (`worker_id`) can finish it, so a worker that lost
its its run to a reclaim discards its results instead of overwriting the new owner's.

Frames stream out while the run computes: every FRAME_BATCH_SIZE steps the worker inserts the
batch and NOTIFYs the run's channel in one transaction, checking it still owns the run. A requeued
run's partial frames are deleted; the retry recomputes identical ones (the simulator is
deterministic).
"""

import logging
import os
import signal
import socket
import threading
import time
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager, nullcontext
from dataclasses import dataclass
from datetime import datetime
from types import FrameType
from typing import Any

import psycopg
from opentelemetry.instrumentation.utils import suppress_instrumentation
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.trace import (
    NoOpTracerProvider,
    Span,
    SpanKind,
    Status,
    StatusCode,
    Tracer,
    get_current_span,
)
from sqlalchemy import Engine, case, cast, delete, func, insert, select, update
from sqlalchemy.exc import SQLAlchemyError

from db import make_engine
from db.models import Frame, Run, RunStatus, run_status
from db.notify import RUNS_QUEUED, listen_url, notify
from modsim import initial_state
from settings import FRAME_BATCH_SIZE_DEFAULT, frame_batch_size
from simulator import OnFrame, Simulator
from stats import RunStats
from store import QRangeStore
from telemetry import (
    context_from_traceparent,
    instrument_engine,
    tracer_provider_from_env,
    unix_nanos,
)

log = logging.getLogger("worker")

HEARTBEAT_SECONDS = 5.0
STALE_AFTER_SECONDS = 30.0
MAX_ATTEMPTS = 3
# An idle worker waits for a `runs_queued` notification; the poll is only the fallback for runs
# nobody announced (a reclaimed run) or a missed notification.
POLL_SECONDS = 5.0
# How often an idle wait checks for stop(), so SIGTERM ends it promptly.
STOP_CHECK_SECONDS = 0.5


class RunLost(Exception):
    """This worker no longer owns the run (it was reclaimed); stop and discard."""


class RunCancelled(Exception):
    """The run was cancelled by a user; it is already marked cancelled. Stop simulating."""


@dataclass(frozen=True)
class ClaimedRun:
    id: uuid.UUID
    scenario: dict[str, Any]
    iterations: int
    seed: int
    created_at: datetime
    started_at: datetime
    traceparent: str | None  # the POST /runs request's trace, continued by the worker


class FrameBuffer:
    """Numbers frames run-wide and groups them into batches. Pure: no I/O.

    Starts with the initial state as step 0 of every agent: a point frame at t0
    (t_start = t_end), so playback starts at t0. Each later frame covers one committed step
    [t_start, t_end) and holds the agent's state at t_end.
    """

    def __init__(self, init: dict[str, dict], batch_steps: int):
        self._batch_frames = batch_steps * len(init)
        self._seq = 0
        self._steps = dict.fromkeys(init, 0)
        self._pending: list[dict[str, Any]] = []
        for agent_id in sorted(init):
            t0 = init[agent_id]["time"]
            self._append(agent_id, 0, t0, t0, init[agent_id])

    def _append(self, agent_id: str, step: int, t_start: float, t_end: float, state: dict) -> None:
        self._pending.append(
            {
                "seq": self._seq,
                "agent_id": agent_id,
                "step": step,
                "t_start": t_start,
                "t_end": t_end,
                "state": state,
            }
        )
        self._seq += 1

    def add(self, t_start: float, t_end: float, state: dict[str, dict]) -> None:
        for agent_id in sorted(state):
            self._steps[agent_id] += 1
            self._append(agent_id, self._steps[agent_id], t_start, t_end, state[agent_id])

    def full(self) -> bool:
        return len(self._pending) >= self._batch_frames

    def take(self) -> list[dict[str, Any]]:
        frames, self._pending = self._pending, []
        return frames


class RunSpans:
    """The spans inside one run's execution: `sim.build`, then per batch a `sim.step` (computing
    it) followed by a `db.frames.insert` (writing it, with its SQL nested). Each starts when the
    previous ends, so the trace reads as a timeline of where the run's time went."""

    def __init__(self, tracer: Tracer):
        self._tracer = tracer
        self._step: Span | None = None

    @contextmanager
    def build(self, agents: int) -> Iterator[None]:
        with self._tracer.start_as_current_span("sim.build", attributes={"agents": agents}):
            yield
        self._step = self._tracer.start_span("sim.step")

    @contextmanager
    def insert(self, frames: int, last: bool = False) -> Iterator[None]:
        self.close()
        with self._tracer.start_as_current_span("db.frames.insert", attributes={"frames": frames}):
            yield
        if not last:
            self._step = self._tracer.start_span("sim.step")

    def close(self) -> None:
        if self._step is not None:
            self._step.end()
            self._step = None


def simulate(
    scenario: dict[str, Any], iterations: int, on_frame: OnFrame, spans: RunSpans | None = None
) -> None:
    """Run a scenario, handing each committed step to `on_frame`. Deterministic for a given input.

    History isn't kept: memory stays constant however long the run.
    """
    agents = scenario["agents"]
    with spans.build(len(agents)) if spans else nullcontext():
        sim = Simulator(QRangeStore(), initial_state(agents), keep_history=False)
    sim.simulate(iterations, on_frame)


class Heartbeat:
    """Context manager that refreshes the run's `heartbeat_at` every `interval_seconds`."""

    def __init__(
        self,
        engine: Engine,
        run_id: uuid.UUID,
        worker_id: str,
        interval_seconds: float = HEARTBEAT_SECONDS,
        on_beat: Callable[[], None] | None = None,
    ):
        self.engine = engine
        self.run_id = run_id
        self.worker_id = worker_id
        self.interval_seconds = interval_seconds
        self.on_beat = on_beat
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._loop, name=f"heartbeat-{run_id}", daemon=True)

    def beat(self) -> bool:
        """Refresh the heartbeat. False if this worker no longer owns the run.

        Untraced: it runs every few seconds on its own thread, outside the run's trace, and each
        beat would otherwise be a one-span trace of its own."""
        with suppress_instrumentation(), self.engine.begin() as conn:
            updated = conn.execute(
                update(Run)
                .where(
                    Run.id == self.run_id,
                    Run.worker_id == self.worker_id,
                    Run.status == RunStatus.RUNNING,
                )
                .values(heartbeat_at=func.now())
            )
        return updated.rowcount == 1

    def _loop(self) -> None:
        while not self._stop.wait(self.interval_seconds):
            try:
                if not self.beat():
                    log.warning(
                        "run %s is no longer ours; its result will be discarded", self.run_id
                    )
                    return
            except SQLAlchemyError:
                # A DB blip shouldn't kill the run: the next beat retries, and the run is only
                # reclaimed if beats keep failing for STALE_AFTER_SECONDS.
                log.warning("heartbeat for run %s failed", self.run_id, exc_info=True)
            if self.on_beat:
                self.on_beat()

    def __enter__(self) -> "Heartbeat":
        self._thread.start()
        return self

    def __exit__(self, *exc: object) -> None:
        self._stop.set()
        self._thread.join()


class QueueListener:
    """A LISTEN connection on `runs_queued`, so an idle worker wakes the moment a run is queued.

    Optional by design: if the connection can't be opened or breaks, the error is logged and the
    worker polls instead, reconnecting on its next idle wait. A missed wake-up only delays a run
    until the next poll, because the runs table, not the notification, is the queue.
    """

    def __init__(self, url: str):
        self._url = url
        self._conn: psycopg.Connection | None = None

    def _connect(self) -> psycopg.Connection:
        if self._conn is None:
            conn = psycopg.connect(self._url, autocommit=True, connect_timeout=5)
            conn.execute(f"LISTEN {RUNS_QUEUED}")
            self._conn = conn
        return self._conn

    def open(self) -> None:
        """LISTEN before the first claim, so a run queued in between still wakes the worker."""
        try:
            self._connect()
        except psycopg.Error:
            log.warning("listening for queued runs failed; polling instead", exc_info=True)

    def wait(self, seconds: float, stopping: threading.Event) -> bool:
        """Block until a run is queued (True), `seconds` pass, or `stopping` is set (False)."""
        deadline = time.monotonic() + seconds
        while not stopping.is_set() and (left := deadline - time.monotonic()) > 0:
            timeout = min(left, STOP_CHECK_SECONDS)
            try:
                if list(self._connect().notifies(timeout=timeout, stop_after=1)):
                    return True
            except psycopg.Error:
                log.warning("listening for queued runs failed; polling instead", exc_info=True)
                self.close()
                stopping.wait(left)  # sleep out this poll, as a worker without a listener would
                return False
        return False

    def close(self) -> None:
        if self._conn is not None:
            self._conn.close()
            self._conn = None


class Worker:
    def __init__(
        self,
        engine: Engine,
        worker_id: str,
        *,
        heartbeat_seconds: float = HEARTBEAT_SECONDS,
        stale_after_seconds: float = STALE_AFTER_SECONDS,
        max_attempts: int = MAX_ATTEMPTS,
        poll_seconds: float = POLL_SECONDS,
        batch_steps: int = FRAME_BATCH_SIZE_DEFAULT,
        tracer_provider: TracerProvider | None = None,
        listen_url: str | None = None,
    ):
        """`listen_url` enables waking on `runs_queued`; without it the worker only polls."""
        self.engine = engine
        self.listen_url = listen_url
        self.tracer = (tracer_provider or NoOpTracerProvider()).get_tracer("sedaro-nano.worker")
        self.worker_id = worker_id
        self.heartbeat_seconds = heartbeat_seconds
        self.stale_after_seconds = stale_after_seconds
        self.max_attempts = max_attempts
        self.poll_seconds = poll_seconds
        self.batch_steps = batch_steps
        self._stop = threading.Event()

    @property
    def stopping(self) -> bool:
        return self._stop.is_set()

    def stop(self) -> None:
        """Ask the loop to exit after the current run. Safe to call from a signal handler."""
        self._stop.set()

    def reclaim_stale(self) -> int:
        """Requeue runs whose worker stopped heartbeating, or fail them after max_attempts.

        Uses the database clock on both sides (heartbeat and check), so worker clock skew can't
        cause a false reclaim.
        """
        give_up = Run.attempts >= self.max_attempts
        cancelled = Run.cancel_requested.is_(True)
        stale_before = func.now() - func.make_interval(0, 0, 0, 0, 0, 0, self.stale_after_seconds)
        with self.engine.begin() as conn:
            rows = conn.execute(
                update(Run)
                .where(Run.status == RunStatus.RUNNING, Run.heartbeat_at < stale_before)
                .values(
                    status=case(
                        (cancelled, cast(RunStatus.CANCELLED.value, run_status)),
                        (give_up, cast(RunStatus.FAILED.value, run_status)),
                        else_=cast(RunStatus.QUEUED.value, run_status),
                    ),
                    error=case(
                        (
                            give_up & ~cancelled,
                            f"worker stopped responding {self.max_attempts} times; giving up",
                        ),
                        else_=Run.error,
                    ),
                    finished_at=case((give_up | cancelled, func.now()), else_=None),
                    started_at=None,
                    worker_id=None,
                    heartbeat_at=None,
                )
                .returning(Run.id, Run.status)
            ).all()
            requeued = [run_id for run_id, status in rows if status is RunStatus.QUEUED]
            if requeued:
                # The retry recomputes from t0; the partial frames would collide with it.
                conn.execute(delete(Frame).where(Frame.run_id.in_(requeued)))
            for run_id, status in rows:
                notify(conn, run_id, status.value)
        for run_id, status in rows:
            log.warning("run %s: worker lost, now %s", run_id, status)
        return len(rows)

    def claim(self) -> ClaimedRun | None:
        """Atomically take the oldest queued run, skipping rows other workers are claiming."""
        oldest = (
            select(Run.id)
            .where(Run.status == RunStatus.QUEUED)
            .order_by(Run.created_at, Run.id)
            .limit(1)
            .with_for_update(skip_locked=True)
            .scalar_subquery()
        )
        with self.engine.begin() as conn:
            row = conn.execute(
                update(Run)
                # Re-checking status is defence in depth: if the row was claimed while we waited on
                # its lock, Postgres re-evaluates this WHERE: we get no row, not a double claim.
                .where(Run.id == oldest, Run.status == RunStatus.QUEUED)
                .values(
                    status=RunStatus.RUNNING,
                    started_at=func.now(),
                    heartbeat_at=func.now(),
                    worker_id=self.worker_id,
                    attempts=Run.attempts + 1,
                )
                .returning(
                    Run.id,
                    Run.scenario,
                    Run.iterations,
                    Run.seed,
                    Run.created_at,
                    Run.started_at,
                    Run.traceparent,
                )
            ).first()
            if row:
                notify(conn, row.id, RunStatus.RUNNING.value)
        return ClaimedRun(*row) if row else None

    def _commit(
        self,
        run_id: uuid.UUID,
        frames: list[dict[str, Any]],
        status: RunStatus | None = None,
        error: str | None = None,
        *,
        stats: RunStats | None = None,
    ) -> None:
        """Insert a batch of frames, optionally set the final status, and notify listeners: one
        transaction, only while this worker owns the run. A run that ends here (by `status` or a
        cancel) stores `stats` as of this batch, so they describe exactly the frames kept.

        The run row is locked first, so a concurrent reclaim either happens before (we see we
        lost the run and raise RunLost) or waits until this batch is in. A cancel request seen
        here keeps this batch, marks the run cancelled and raises RunCancelled. A final status
        wins over a cancel that arrived after the last step: the run did finish.
        """
        stop = False
        with self.engine.begin() as conn:
            owned = conn.execute(
                select(Run.cancel_requested)
                .where(
                    Run.id == run_id,
                    Run.worker_id == self.worker_id,
                    Run.status == RunStatus.RUNNING,
                )
                .with_for_update()
            ).first()
            if owned is None:
                raise RunLost(run_id)
            if frames:
                conn.execute(insert(Frame), [{"run_id": run_id, **f} for f in frames])
            if status is None and owned.cancel_requested:
                status, stop = RunStatus.CANCELLED, True
            if status is not None:
                conn.execute(
                    update(Run)
                    .where(Run.id == run_id)
                    .values(
                        status=status,
                        error=error,
                        finished_at=func.now(),
                        stats=stats.result() if stats else None,
                    )
                )
            notify(conn, run_id, status.value if status else str(frames[-1]["seq"]))
        if stop:
            raise RunCancelled(run_id)

    def execute(self, run: ClaimedRun) -> None:
        """Run a claimed run to the end, as part of the trace of the request that queued it."""
        log.info("run %s: started (%d iterations)", run.id, run.iterations)
        parent = context_from_traceparent(run.traceparent)
        attributes = {"run.id": str(run.id), "run.iterations": run.iterations}
        with self.tracer.start_as_current_span(
            "run.execute",
            context=parent,
            kind=SpanKind.CONSUMER,
            attributes={**attributes, "worker.id": self.worker_id},
            record_exception=False,
            set_status_on_exception=False,
        ) as span:
            # The wait sits beside the execution, under the POST that queued the run. With no trace
            # to continue, it goes under the execution, so the run is still one trace.
            continued = get_current_span(parent).get_span_context().is_valid
            self.tracer.start_span(
                "queue.wait",
                context=parent if continued else None,
                start_time=unix_nanos(run.created_at),
                attributes=attributes,
            ).end(end_time=unix_nanos(run.started_at))
            outcome = self._execute(run, span)
            span.set_attribute("run.status", outcome)

    def _execute(self, run: ClaimedRun, span: Span) -> str:
        """Simulate, streaming frames out in batches. Returns the outcome for the trace."""
        init = initial_state(run.scenario["agents"])
        buffer = FrameBuffer(init, self.batch_steps)
        # Accumulated while streaming, so the run is never read back to compute them.
        stats = RunStats(init)
        spans = RunSpans(self.tracer)

        def on_frame(t_start: float, t_end: float, state: dict) -> None:
            buffer.add(t_start, t_end, state)
            stats.add(state)
            if buffer.full():
                frames = buffer.take()
                with spans.insert(len(frames)):
                    self._commit(run.id, frames, stats=stats)

        def finish(status: RunStatus, error: str | None = None) -> None:
            # A failed run's stats would describe a run that broke partway: leave them null.
            frames = buffer.take()
            with spans.insert(len(frames), last=True):
                self._commit(
                    run.id,
                    frames,
                    status,
                    error,
                    stats=stats if status is RunStatus.SUCCEEDED else None,
                )

        with Heartbeat(self.engine, run.id, self.worker_id, self.heartbeat_seconds):
            try:
                simulate(run.scenario, run.iterations, on_frame, spans=spans)
                finish(RunStatus.SUCCEEDED)
                log.info("run %s: succeeded", run.id)
                return RunStatus.SUCCEEDED.value
            except RunCancelled:
                log.info("run %s: cancelled", run.id)
                return RunStatus.CANCELLED.value
            except RunLost:
                log.warning("run %s was reclaimed by another worker; stopped", run.id)
                return "lost"
            except Exception as err:
                # Any simulation error fails this run only; the worker keeps serving the queue.
                # Frames already written stay, so the failure can be inspected.
                log.exception("run %s: failed", run.id)
                span.record_exception(err)
                span.set_status(Status(StatusCode.ERROR, f"{type(err).__name__}: {err}"))
                try:
                    finish(RunStatus.FAILED, f"{type(err).__name__}: {err}")
                except RunLost:
                    log.warning("run %s was reclaimed before its failure was recorded", run.id)
                    return "lost"
                return RunStatus.FAILED.value
            finally:
                spans.close()

    def run_once(self) -> bool:
        """Reclaim stale runs, then execute one queued run. False if the queue was empty.

        The polling is untraced: an idle worker runs it every second, and the run's trace covers
        the wait as `queue.wait` instead."""
        with suppress_instrumentation():
            self.reclaim_stale()
            run = self.claim()
        if run is None:
            return False
        self.execute(run)
        return True

    def run_forever(self) -> None:
        listener = QueueListener(self.listen_url) if self.listen_url else None
        if listener:
            listener.open()
        try:
            while not self.stopping:
                if self.run_once():
                    continue
                if listener:
                    listener.wait(self.poll_seconds, self._stop)
                else:
                    self._stop.wait(self.poll_seconds)
        finally:
            if listener:
                listener.close()
        log.info("worker %s stopped", self.worker_id)


def install_signal_handlers(worker: Worker) -> dict[int, Any]:
    """SIGTERM (docker stop) and SIGINT (Ctrl-C) finish the current run, then exit.

    Returns the previous handlers so callers (tests) can restore them.
    """

    def handle(signum: int, _frame: FrameType | None) -> None:
        log.info("received %s: finishing the current run", signal.Signals(signum).name)
        worker.stop()

    return {sig: signal.signal(sig, handle) for sig in (signal.SIGTERM, signal.SIGINT)}


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    # Unique per process start: a restarted container keeps its hostname and PID 1, and must not
    # look like the owner of runs its previous incarnation claimed.
    worker_id = f"{socket.gethostname()}-{os.getpid()}-{uuid.uuid4().hex[:8]}"
    engine = make_engine()
    provider = tracer_provider_from_env("sedaro-nano-worker")
    if provider is not None:
        instrument_engine(engine, provider)
    worker = Worker(
        engine,
        worker_id,
        batch_steps=frame_batch_size(),
        tracer_provider=provider,
        listen_url=listen_url(engine),
    )
    install_signal_handlers(worker)
    log.info("worker %s waiting for runs", worker_id)
    try:
        worker.run_forever()
    finally:
        if provider is not None:
            provider.shutdown()  # flush the last spans before exiting
        engine.dispose()


if __name__ == "__main__":
    main()
