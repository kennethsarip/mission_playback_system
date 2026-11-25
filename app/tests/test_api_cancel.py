"""POST /runs/{id}/cancel: queued runs cancel at once, running ones stop within one batch."""

import threading
import uuid

from sqlalchemy import Engine, func, select, update
from sqlalchemy.orm import Session

from db.models import Frame, Run, RunStatus
from modsim import DEFAULT_SCENARIO
from tests.test_api_stream import open_stream
from tests.test_jobs import stats_from_stored_frames
from worker import Worker

SCENARIO = {"agents": DEFAULT_SCENARIO}
AGENTS = len(DEFAULT_SCENARIO)


def queue_run(engine: Engine, iterations: int = 5) -> uuid.UUID:
    with Session(engine) as s:
        run = Run(scenario=SCENARIO, iterations=iterations, seed=0)
        s.add(run)
        s.commit()
        return run.id


def get_run(engine: Engine, run_id: uuid.UUID) -> Run:
    with Session(engine) as s:
        return s.get(Run, run_id)


def frame_count(engine: Engine, run_id: uuid.UUID) -> int:
    with Session(engine) as s:
        return s.scalar(select(func.count()).select_from(Frame).where(Frame.run_id == run_id))


def test_cancelling_a_queued_run_cancels_it_at_once(client, engine):
    run_id = queue_run(engine)
    resp = client.post(f"/runs/{run_id}/cancel")
    assert resp.status_code == 202
    assert resp.get_json()["status"] == "cancelled"
    run = get_run(engine, run_id)
    assert run.status is RunStatus.CANCELLED and run.finished_at is not None
    assert Worker(engine, "w1").run_once() is False  # nothing left to claim


def test_cancelling_a_running_run_stops_it_within_one_batch(client, engine, monkeypatch):
    run_id = queue_run(engine, iterations=1000)
    w = Worker(engine, "w1", batch_steps=2)
    real_commit = w._commit
    commits = []

    def cancel_after_first_batch(run_id, frames, status=None, error=None, **kwargs):
        commits.append(len(frames))  # before the call: the stopping commit raises RunCancelled
        real_commit(run_id, frames, status, error, **kwargs)
        if len(commits) == 1:
            resp = client.post(f"/runs/{run_id}/cancel")
            assert (resp.status_code, resp.get_json()["status"]) == (202, "running")

    monkeypatch.setattr(w, "_commit", cancel_after_first_batch)
    w.run_once()
    run = get_run(engine, run_id)
    assert run.status is RunStatus.CANCELLED
    assert run.cancel_requested and run.finished_at is not None and run.error is None
    # The batch that saw the flag is kept, then the run stops: 2 of 500 batches written.
    assert commits == [4, 4]
    assert frame_count(engine, run_id) == 8
    # The stats cover exactly the frames kept, so the partial run can still be judged.
    assert run.stats == stats_from_stored_frames(engine, run_id)


def test_cancelling_a_finished_run_changes_nothing(client, engine):
    run_id = queue_run(engine)
    Worker(engine, "w1").run_once()
    resp = client.post(f"/runs/{run_id}/cancel")
    assert resp.status_code == 202
    assert resp.get_json()["status"] == "succeeded"
    run = get_run(engine, run_id)
    assert run.status is RunStatus.SUCCEEDED and not run.cancel_requested


def test_cancelling_an_unknown_run_is_404(client):
    assert client.post(f"/runs/{uuid.uuid4()}/cancel").status_code == 404


def test_a_stale_run_with_a_cancel_request_is_cancelled_not_requeued(engine):
    run_id = queue_run(engine)
    Worker(engine, "dead").claim()
    with Session(engine) as s:
        s.execute(
            update(Run)
            .where(Run.id == run_id)
            .values(
                cancel_requested=True, heartbeat_at=func.now() - func.make_interval(0, 0, 0, 0, 1)
            )
        )
        s.commit()
    Worker(engine, "w2").reclaim_stale()
    run = get_run(engine, run_id)
    assert run.status is RunStatus.CANCELLED and run.finished_at is not None


def test_a_stream_watching_a_queued_run_ends_when_it_is_cancelled(app, client, engine):
    # A long keepalive: only the cancel's NOTIFY can wake the stream within the deadline below.
    app.config.update(SSE_KEEPALIVE_SECONDS=60)
    run_id = queue_run(engine)
    reader = open_stream(client, run_id)
    assert reader.next() == (None, "status", {"status": "queued"})
    events = []
    watcher = threading.Thread(target=lambda: events.extend(reader.until_end()), daemon=True)
    watcher.start()
    assert client.post(f"/runs/{run_id}/cancel").status_code == 202
    watcher.join(timeout=10)
    assert not watcher.is_alive(), "the stream wasn't woken by the cancellation"
    assert events == [
        (None, "status", {"status": "cancelled"}),
        (None, "done", {"status": "cancelled"}),
    ]
