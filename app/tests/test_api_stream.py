"""GET /runs/{id}/stream: Server-Sent Events that replay stored frames, then tail the live run."""

import json
import threading
import uuid

import pytest
from sqlalchemy import Engine
from sqlalchemy.orm import Session

import worker as worker_module
from db.models import Run
from modsim import DEFAULT_SCENARIO
from worker import Worker

SCENARIO = {"agents": DEFAULT_SCENARIO}
AGENTS = len(DEFAULT_SCENARIO)
BATCH = 2  # steps per batch, in the worker and in the stream


# A broken stream must fail the test, not hang it: idle streams wake every 50 ms in tests (see
# conftest), and a reader gives up after this many events without the stream ending.
MAX_EVENTS = 400


@pytest.fixture
def app(app):
    app.config.update(FRAME_BATCH_SIZE=BATCH)
    return app


def queue_run(engine: Engine, iterations: int) -> uuid.UUID:
    with Session(engine) as s:
        run = Run(scenario=SCENARIO, iterations=iterations, seed=0)
        s.add(run)
        s.commit()
        return run.id


def run_to_completion(engine: Engine) -> None:
    assert Worker(engine, "w1", batch_steps=BATCH).run_once()


class EventReader:
    """Parses an SSE response body incrementally into (id, event, data) tuples."""

    def __init__(self, response):
        self.response = response
        self.chunks = iter(response.response)
        self.buffer = ""

    def next(self) -> tuple[str | None, str | None, object]:
        while "\n\n" not in self.buffer:
            chunk = next(self.chunks)
            self.buffer += chunk.decode() if isinstance(chunk, bytes) else chunk
        raw, self.buffer = self.buffer.split("\n\n", 1)
        fields: dict[str, str] = {}
        for line in raw.split("\n"):
            if line.startswith(":"):
                return None, "comment", line[1:].strip()
            key, _, value = line.partition(": ")
            fields[key] = value
        data = json.loads(fields["data"]) if "data" in fields else None
        return fields.get("id"), fields.get("event"), data

    def until_end(self) -> list[tuple]:
        events = []
        while True:
            assert len(events) < MAX_EVENTS, "the stream never ended"
            event = self.next()
            events.append(event)
            if event[1] in ("done", "error"):
                with pytest.raises(StopIteration):  # the server closes the stream
                    self.next()
                return events


def open_stream(client, run_id, last_event_id: str | None = None) -> EventReader:
    headers = {"Last-Event-ID": last_event_id} if last_event_id is not None else {}
    resp = client.get(f"/runs/{run_id}/stream", headers=headers, buffered=False)
    assert resp.status_code == 200
    assert resp.mimetype == "text/event-stream"
    assert resp.headers["Cache-Control"] == "no-cache"
    return EventReader(resp)


def frame_seqs(events) -> list[int]:
    return [f["seq"] for _, kind, data in events if kind == "frames" for f in data["frames"]]


def test_a_finished_run_is_replayed_then_done(client, engine):
    run_id = queue_run(engine, iterations=5)
    run_to_completion(engine)
    events = open_stream(client, run_id).until_end()
    assert events[0] == (None, "status", {"status": "succeeded"})
    assert events[-1] == (None, "done", {"status": "succeeded"})
    assert frame_seqs(events) == list(range(AGENTS * 6))
    for event_id, kind, data in events:
        if kind == "frames":
            assert int(event_id) == data["frames"][-1]["seq"]  # resume point
            assert len(data["frames"]) <= BATCH * AGENTS
            assert set(data["frames"][0]) == {
                "seq",
                "agent_id",
                "step",
                "t_start",
                "t_end",
                "state",
            }


def test_last_event_id_resumes_after_that_frame(client, engine):
    run_id = queue_run(engine, iterations=5)
    run_to_completion(engine)
    events = open_stream(client, run_id, last_event_id="6").until_end()
    assert frame_seqs(events) == list(range(7, AGENTS * 6))


def test_a_failed_run_ends_with_an_error_event(client, engine, monkeypatch):
    def explode(scenario, iterations, on_frame, **_):
        raise RuntimeError("boom")

    monkeypatch.setattr(worker_module, "simulate", explode)
    run_id = queue_run(engine, iterations=5)
    run_to_completion(engine)
    events = open_stream(client, run_id).until_end()
    assert events[-1] == (None, "error", {"status": "failed", "error": "RuntimeError: boom"})


def test_a_live_run_streams_every_frame_once_as_it_is_computed(client, engine):
    run_id = queue_run(engine, iterations=20)
    reader = open_stream(client, run_id)
    assert reader.next() == (None, "status", {"status": "queued"})  # nothing computed yet
    worker = threading.Thread(target=run_to_completion, args=(engine,))
    worker.start()
    events = reader.until_end()
    worker.join(timeout=30)
    statuses = [data["status"] for _, kind, data in events if kind == "status"]
    assert statuses[0] == "running" and statuses[-1] == "succeeded"
    assert frame_seqs(events) == list(range(AGENTS * 21))


def test_reconnecting_with_last_event_id_mid_run_has_no_gaps_or_duplicates(
    client, engine, monkeypatch
):
    run_id = queue_run(engine, iterations=20)
    paused, resume = threading.Event(), threading.Event()
    w = Worker(engine, "w1", batch_steps=BATCH)
    real_commit = w._commit

    def pause_after_two_batches(run_id, frames, status=None, error=None, **kwargs):
        real_commit(run_id, frames, status, error, **kwargs)
        # The initial frames fill the first batch together with step 1, so batch 2 ends here.
        if frames and frames[-1]["seq"] == 2 * BATCH * AGENTS - 1:
            paused.set()
            assert resume.wait(timeout=30)

    monkeypatch.setattr(w, "_commit", pause_after_two_batches)
    worker = threading.Thread(target=w.run_once)
    worker.start()
    assert paused.wait(timeout=30)

    first = open_stream(client, run_id)
    received, last_id = [], None
    while len(received) < 2:  # read the two batches written so far, then drop the connection
        event_id, kind, data = first.next()
        if kind == "frames":
            received.append(data)
            last_id = event_id
    first.response.close()

    resume.set()
    second = open_stream(client, run_id, last_event_id=last_id)
    events = second.until_end()
    worker.join(timeout=30)
    seqs = [f["seq"] for batch in received for f in batch["frames"]] + frame_seqs(events)
    assert seqs == list(range(AGENTS * 21))


def test_an_idle_stream_sends_keepalive_comments(client, engine):
    run_id = queue_run(engine, iterations=5)  # queued, and no worker will run it
    reader = open_stream(client, run_id)
    assert reader.next() == (None, "status", {"status": "queued"})
    received = []
    # Read on a helper thread so a stream that never sends anything fails instead of hanging.
    thread = threading.Thread(target=lambda: received.extend([reader.next(), reader.next()]))
    thread.daemon = True
    thread.start()
    thread.join(timeout=10)
    assert received == [(None, "comment", "keepalive")] * 2


@pytest.mark.parametrize("bad", ["abc", "-1", "1.5"])
def test_a_malformed_last_event_id_is_400(client, engine, bad):
    run_id = queue_run(engine, iterations=1)
    resp = client.get(f"/runs/{run_id}/stream", headers={"Last-Event-ID": bad})
    assert resp.status_code == 400
    assert resp.get_json() == {"error": "Last-Event-ID must be a non-negative integer"}


def test_an_unknown_run_is_404(client):
    assert client.get(f"/runs/{uuid.uuid4()}/stream").status_code == 404


def test_new_batches_wake_the_stream_without_polling(app, client, engine):
    """With a 60 s keepalive, only the worker's NOTIFYs can deliver the run within the deadline."""
    app.config.update(SSE_KEEPALIVE_SECONDS=60)
    run_id = queue_run(engine, iterations=20)
    reader = open_stream(client, run_id)
    assert reader.next() == (None, "status", {"status": "queued"})
    events = []
    watcher = threading.Thread(target=lambda: events.extend(reader.until_end()), daemon=True)
    watcher.start()
    run_to_completion(engine)
    watcher.join(timeout=10)
    assert not watcher.is_alive(), "the stream wasn't woken by the worker's notifications"
    assert frame_seqs(events) == list(range(AGENTS * 21))
