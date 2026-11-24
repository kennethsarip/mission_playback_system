"""Worker process: runs queued simulations. Start with `python -m worker`; scale by starting more.

The `runs` table is the queue. A worker claims the oldest queued run with
`SELECT … FOR UPDATE SKIP LOCKED`, so concurrent workers never take the same run and never wait on
each other. While it executes, a background thread refreshes `heartbeat_at`. If a worker dies, its
heartbeat goes stale and any worker puts the run back in the queue (or fails it after
MAX_ATTEMPTS). Only the worker that owns a run (`worker_id`) can finish it, so a worker that lost
its run to a reclaim discards its results instead of overwriting the new owner's.
"""

import logging
import os
import signal
import socket
import threading
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from types import FrameType
from typing import Any

from sqlalchemy import Engine, case, cast, func, insert, select, update
from sqlalchemy.exc import SQLAlchemyError

from db import make_engine
from db.models import Frame, Run, RunStatus, run_status
from modsim import initial_state
from simulator import Simulator
from store import QRangeStore

log = logging.getLogger("worker")

HEARTBEAT_SECONDS = 5.0
STALE_AFTER_SECONDS = 30.0
MAX_ATTEMPTS = 3
POLL_SECONDS = 1.0


@dataclass(frozen=True)
class ClaimedRun:
    id: uuid.UUID
    scenario: dict[str, Any]
    iterations: int
    seed: int


def store_to_frames(entries: list[tuple[float, float, dict]]) -> list[dict[str, Any]]:
    """Flatten simulator store entries into frame rows: one per agent per step, numbered run-wide.

    The first entry is the initial state, which the simulator files under a sentinel range
    (-999999999, t0). It becomes a point frame at t0 (t_start = t_end) so playback starts at t0.
    """
    frames = []
    for index, (t_start, t_end, state) in enumerate(entries):
        start = t_end if index == 0 else t_start
        for agent_id in sorted(state):
            frames.append(
                {
                    "seq": len(frames),
                    "agent_id": agent_id,
                    "t_start": start,
                    "t_end": t_end,
                    "state": state[agent_id],
                }
            )
    return frames


def simulate_frames(scenario: dict[str, Any], iterations: int) -> list[dict[str, Any]]:
    """Run the simulator on a scenario and return its frames. Deterministic for a given input."""
    store = QRangeStore()
    Simulator(store=store, init=initial_state(scenario["agents"])).simulate(iterations)
    return store_to_frames(store.store)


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
        """Refresh the heartbeat. False if this worker no longer owns the run."""
        with self.engine.begin() as conn:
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
    ):
        self.engine = engine
        self.worker_id = worker_id
        self.heartbeat_seconds = heartbeat_seconds
        self.stale_after_seconds = stale_after_seconds
        self.max_attempts = max_attempts
        self.poll_seconds = poll_seconds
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
        stale_before = func.now() - func.make_interval(0, 0, 0, 0, 0, 0, self.stale_after_seconds)
        with self.engine.begin() as conn:
            rows = conn.execute(
                update(Run)
                .where(Run.status == RunStatus.RUNNING, Run.heartbeat_at < stale_before)
                .values(
                    status=case(
                        (give_up, cast(RunStatus.FAILED.value, run_status)),
                        else_=cast(RunStatus.QUEUED.value, run_status),
                    ),
                    error=case(
                        (
                            give_up,
                            f"worker stopped responding {self.max_attempts} times; giving up",
                        ),
                        else_=Run.error,
                    ),
                    finished_at=case((give_up, func.now()), else_=None),
                    started_at=None,
                    worker_id=None,
                    heartbeat_at=None,
                )
                .returning(Run.id, Run.status)
            ).all()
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
                .returning(Run.id, Run.scenario, Run.iterations, Run.seed)
            ).first()
        return ClaimedRun(*row) if row else None

    def _finish(
        self,
        run_id: uuid.UUID,
        status: RunStatus,
        *,
        frames: list[dict[str, Any]] | None = None,
        error: str | None = None,
    ) -> bool:
        """Record the outcome and the frames in one transaction, only if we still own the run."""
        with self.engine.begin() as conn:
            owned = conn.execute(
                update(Run)
                .where(
                    Run.id == run_id,
                    Run.worker_id == self.worker_id,
                    Run.status == RunStatus.RUNNING,
                )
                .values(status=status, error=error, finished_at=func.now())
                .returning(Run.id)
            ).first()
            if owned is None:
                log.warning("run %s was reclaimed by another worker; discarding result", run_id)
                return False
            if frames:
                conn.execute(insert(Frame), [{"run_id": run_id, **f} for f in frames])
        return True

    def execute(self, run: ClaimedRun) -> None:
        log.info("run %s: started (%d iterations)", run.id, run.iterations)
        with Heartbeat(self.engine, run.id, self.worker_id, self.heartbeat_seconds):
            try:
                frames = simulate_frames(run.scenario, run.iterations)
            except Exception as err:
                # Any simulation error fails this run only; the worker keeps serving the queue.
                log.exception("run %s: failed", run.id)
                self._finish(run.id, RunStatus.FAILED, error=f"{type(err).__name__}: {err}")
                return
            if self._finish(run.id, RunStatus.SUCCEEDED, frames=frames):
                log.info("run %s: succeeded (%d frames)", run.id, len(frames))

    def run_once(self) -> bool:
        """Reclaim stale runs, then execute one queued run. False if the queue was empty."""
        self.reclaim_stale()
        run = self.claim()
        if run is None:
            return False
        self.execute(run)
        return True

    def run_forever(self) -> None:
        while not self.stopping:
            if not self.run_once():
                self._stop.wait(self.poll_seconds)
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
    worker = Worker(engine, worker_id)
    install_signal_handlers(worker)
    log.info("worker %s waiting for runs", worker_id)
    try:
        worker.run_forever()
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
