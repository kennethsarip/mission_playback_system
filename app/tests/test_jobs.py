"""The worker: claiming runs from the Postgres queue, executing them, recovering from crashes."""

import threading
import uuid
from collections import Counter
from datetime import timedelta

import pytest
from sqlalchemy import Engine, func, select, update
from sqlalchemy.orm import Session

import worker as worker_module
from db.models import Frame, Run, RunStatus
from modsim import DEFAULT_SCENARIO
from worker import Heartbeat, Worker, store_to_frames

SCENARIO = {"agents": DEFAULT_SCENARIO}
ITERATIONS = 5
# The initial state (one frame per agent) plus one frame per agent per iteration.
FRAMES_PER_RUN = len(DEFAULT_SCENARIO) * (1 + ITERATIONS)


def make_worker(engine: Engine, worker_id: str = "w1", **kwargs) -> Worker:
    return Worker(engine, worker_id, poll_seconds=0.01, **kwargs)


def queue_runs(engine: Engine, n: int) -> list[uuid.UUID]:
    """Queue `n` runs, oldest first."""
    ids = []
    with Session(engine) as s:
        for _ in range(n):
            run = Run(scenario=SCENARIO, iterations=ITERATIONS, seed=0)
            s.add(run)
            s.commit()  # one transaction each, so created_at increases
            ids.append(run.id)
    return ids


def get_run(engine: Engine, run_id: uuid.UUID) -> Run:
    with Session(engine) as s:
        return s.get(Run, run_id)


def frame_count(engine: Engine, run_id: uuid.UUID) -> int:
    with Session(engine) as s:
        return s.scalar(select(func.count()).select_from(Frame).where(Frame.run_id == run_id))


def age_heartbeat(engine: Engine, run_id: uuid.UUID, by: timedelta = timedelta(hours=1)) -> None:
    """Pretend the run's worker stopped heartbeating `by` ago (as if it was killed)."""
    with Session(engine) as s:
        s.execute(update(Run).where(Run.id == run_id).values(heartbeat_at=func.now() - by))
        s.commit()


# store_to_frames (pure)


def test_store_to_frames_numbers_frames_run_wide_and_starts_at_t0():
    init = {
        "B": {"time": 0.0, "position": 1},
        "A": {"time": 0.0, "position": 2},
    }
    entries = [
        (-999999999, 0.0, init),
        (0.0, 0.5, {"A": {"time": 0.5, "position": 3}}),
        (0.0, 0.5, {"B": {"time": 0.5, "position": 4}}),
    ]
    assert store_to_frames(entries) == [
        {"seq": 0, "agent_id": "A", "t_start": 0.0, "t_end": 0.0, "state": init["A"]},
        {"seq": 1, "agent_id": "B", "t_start": 0.0, "t_end": 0.0, "state": init["B"]},
        {"seq": 2, "agent_id": "A", "t_start": 0.0, "t_end": 0.5, "state": entries[1][2]["A"]},
        {"seq": 3, "agent_id": "B", "t_start": 0.0, "t_end": 0.5, "state": entries[2][2]["B"]},
    ]


# Claiming


def test_claim_takes_the_oldest_queued_run(engine):
    oldest, _ = queue_runs(engine, 2)
    claimed = make_worker(engine).claim()
    assert claimed.id == oldest
    assert (claimed.scenario, claimed.iterations) == (SCENARIO, ITERATIONS)
    run = get_run(engine, oldest)
    assert run.status is RunStatus.RUNNING
    assert (run.worker_id, run.attempts) == ("w1", 1)
    assert run.started_at is not None and run.heartbeat_at is not None


def test_claim_returns_none_when_nothing_is_queued(engine):
    (run_id,) = queue_runs(engine, 1)
    assert make_worker(engine).claim().id == run_id
    assert make_worker(engine, "w2").claim() is None


def test_claim_skips_a_run_another_worker_has_locked(engine):
    locked, free = queue_runs(engine, 2)
    claimed = []
    with engine.connect() as conn, conn.begin():
        # Another worker is mid-claim on the oldest run and holds its row lock.
        conn.execute(select(Run).where(Run.id == locked).with_for_update())
        thread = threading.Thread(target=lambda: claimed.append(make_worker(engine).claim()))
        thread.start()
        thread.join(timeout=10)
        assert not thread.is_alive(), "claim blocked on a locked row instead of skipping it"
    assert claimed[0].id == free


# Executing


def test_run_once_executes_a_run_and_stores_its_frames(engine):
    (run_id,) = queue_runs(engine, 1)
    assert make_worker(engine).run_once() is True
    run = get_run(engine, run_id)
    assert run.status is RunStatus.SUCCEEDED
    assert run.error is None and run.finished_at is not None
    with Session(engine) as s:
        frames = s.scalars(select(Frame).where(Frame.run_id == run_id).order_by(Frame.seq)).all()
    assert [f.seq for f in frames] == list(range(FRAMES_PER_RUN))
    assert {f.agent_id for f in frames} == set(DEFAULT_SCENARIO)
    last = frames[-1]
    assert last.t_end == last.state["time"] > last.t_start >= 0
    assert set(last.state) == {"position", "velocity", "mass", "time", "timeStep"}


def test_run_once_returns_false_when_idle(engine):
    assert make_worker(engine).run_once() is False


def test_a_failing_simulation_marks_the_run_failed_with_the_error(engine, monkeypatch):
    def explode(scenario, iterations):
        raise RuntimeError("boom")

    monkeypatch.setattr(worker_module, "simulate_frames", explode)
    (run_id,) = queue_runs(engine, 1)
    make_worker(engine).run_once()
    run = get_run(engine, run_id)
    assert run.status is RunStatus.FAILED
    assert run.error == "RuntimeError: boom"
    assert run.finished_at is not None
    assert frame_count(engine, run_id) == 0


def test_results_are_discarded_if_the_run_was_taken_over(engine, monkeypatch):
    (run_id,) = queue_runs(engine, 1)
    w1 = make_worker(engine)
    claimed = w1.claim()
    real = worker_module.simulate_frames

    def taken_over_meanwhile(scenario, iterations):
        # While w1 computes, its run is reclaimed and handed to w2.
        with Session(engine) as s:
            s.execute(update(Run).where(Run.id == run_id).values(worker_id="w2"))
            s.commit()
        return real(scenario, iterations)

    monkeypatch.setattr(worker_module, "simulate_frames", taken_over_meanwhile)
    w1.execute(claimed)
    run = get_run(engine, run_id)
    assert (run.status, run.worker_id) == (RunStatus.RUNNING, "w2")
    assert frame_count(engine, run_id) == 0


# Crash recovery


def test_a_run_with_a_stale_heartbeat_is_requeued(engine):
    stale, fresh = queue_runs(engine, 2)
    make_worker(engine).claim()
    make_worker(engine, "w2").claim()
    age_heartbeat(engine, stale)
    assert make_worker(engine, "w3").reclaim_stale() == 1
    run = get_run(engine, stale)
    assert run.status is RunStatus.QUEUED
    assert (run.worker_id, run.heartbeat_at, run.started_at, run.attempts) == (None, None, None, 1)
    assert get_run(engine, fresh).status is RunStatus.RUNNING


def test_a_heartbeat_just_inside_the_window_is_not_stale(engine):
    (run_id,) = queue_runs(engine, 1)
    make_worker(engine).claim()
    age_heartbeat(engine, run_id, timedelta(seconds=20))
    assert make_worker(engine, "w2", stale_after_seconds=30).reclaim_stale() == 0
    assert get_run(engine, run_id).status is RunStatus.RUNNING


def test_a_run_fails_after_max_attempts(engine):
    (run_id,) = queue_runs(engine, 1)
    for attempt in range(1, 4):
        assert make_worker(engine, f"w{attempt}").claim().id == run_id
        age_heartbeat(engine, run_id)
        make_worker(engine, "reaper", max_attempts=3).reclaim_stale()
    run = get_run(engine, run_id)
    assert run.status is RunStatus.FAILED
    assert run.attempts == 3
    assert run.error == "worker stopped responding 3 times; giving up"
    assert run.finished_at is not None


def test_a_killed_workers_run_is_finished_by_another_worker(engine):
    (run_id,) = queue_runs(engine, 1)
    make_worker(engine, "killed").claim()  # claimed, then the process dies: no more heartbeats
    age_heartbeat(engine, run_id)
    assert make_worker(engine, "survivor").run_once() is True
    run = get_run(engine, run_id)
    assert (run.status, run.worker_id, run.attempts) == (RunStatus.SUCCEEDED, "survivor", 2)
    assert frame_count(engine, run_id) == FRAMES_PER_RUN


def test_heartbeat_keeps_the_claim_fresh(engine):
    (run_id,) = queue_runs(engine, 1)
    make_worker(engine).claim()
    age_heartbeat(engine, run_id)
    before = get_run(engine, run_id).heartbeat_at
    beat = threading.Event()
    with Heartbeat(engine, run_id, "w1", interval_seconds=0.01, on_beat=beat.set):
        assert beat.wait(timeout=10)
    assert get_run(engine, run_id).heartbeat_at > before


def test_heartbeat_does_not_touch_a_run_owned_by_another_worker(engine):
    (run_id,) = queue_runs(engine, 1)
    make_worker(engine, "owner").claim()
    age_heartbeat(engine, run_id)
    before = get_run(engine, run_id).heartbeat_at
    assert Heartbeat(engine, run_id, "impostor", interval_seconds=1).beat() is False
    assert get_run(engine, run_id).heartbeat_at == before


# Concurrency and shutdown


def test_two_workers_run_ten_runs_each_exactly_once(engine, monkeypatch):
    run_ids = queue_runs(engine, 10)
    executions: Counter[str] = Counter()
    real = worker_module.simulate_frames
    lock = threading.Lock()

    def counting(scenario, iterations):
        with lock:
            executions[threading.current_thread().name] += 1
        return real(scenario, iterations)

    monkeypatch.setattr(worker_module, "simulate_frames", counting)
    workers = [make_worker(engine, f"w{i}") for i in range(2)]
    threads = [
        threading.Thread(
            target=lambda w=w: [None for _ in iter(w.run_once, False)], name=w.worker_id
        )
        for w in workers
    ]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=120)
    assert sum(executions.values()) == 10
    with Session(engine) as s:
        runs = s.scalars(select(Run).where(Run.id.in_(run_ids))).all()
    assert {r.status for r in runs} == {RunStatus.SUCCEEDED}
    assert {r.attempts for r in runs} == {1}
    assert all(frame_count(engine, r.id) == FRAMES_PER_RUN for r in runs)


def test_stop_finishes_the_current_run_then_exits(engine, monkeypatch):
    current, waiting = queue_runs(engine, 2)
    w = make_worker(engine)
    real = worker_module.simulate_frames

    def stop_mid_run(scenario, iterations):
        w.stop()  # SIGTERM arrives while a run is executing
        return real(scenario, iterations)

    monkeypatch.setattr(worker_module, "simulate_frames", stop_mid_run)
    w.run_forever()
    assert get_run(engine, current).status is RunStatus.SUCCEEDED
    assert get_run(engine, waiting).status is RunStatus.QUEUED


@pytest.mark.parametrize("signum", ["SIGTERM", "SIGINT"])
def test_signals_request_a_graceful_stop(engine, signum):
    import signal

    w = make_worker(engine)
    previous = worker_module.install_signal_handlers(w)
    try:
        signal.raise_signal(getattr(signal, signum))
        assert w.stopping
    finally:
        for sig, handler in previous.items():
            signal.signal(sig, handler)
