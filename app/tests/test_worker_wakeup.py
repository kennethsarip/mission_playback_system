"""An idle worker wakes as soon as a run is queued (M6.6), instead of on its next poll.

POST /runs NOTIFYs `runs_queued` in its insert transaction, and idle workers LISTEN for it. The
poll stays as a slow fallback (reclaimed runs, a missed notification, a broken listen
connection), so these tests use a 60 s poll: only the notification can wake the worker in time.
"""

import threading
import time
from collections.abc import Callable, Iterator

import psycopg
import pytest
from sqlalchemy import Engine

from db.models import RunStatus
from db.notify import RUNS_QUEUED, listen_url
from tests.test_jobs import ITERATIONS, SCENARIO, get_run, make_worker, queue_runs
from worker import Worker

SLOW_POLL = 60.0
DEADLINE = 10.0  # far below SLOW_POLL: passing within it proves the notification woke the worker


def wait_for(condition: Callable[[], bool], deadline: float = DEADLINE) -> bool:
    end = time.monotonic() + deadline
    while time.monotonic() < end:
        if condition():
            return True
        time.sleep(0.02)
    return False


@pytest.fixture
def running_worker(engine: Engine) -> Iterator[Callable[..., Worker]]:
    """Start a worker's run_forever on a thread; stopped and joined after the test."""
    started: list[tuple[Worker, threading.Thread]] = []

    def start(**kwargs) -> Worker:
        w = make_worker(engine, **{"poll_seconds": SLOW_POLL, **kwargs})
        thread = threading.Thread(target=w.run_forever, daemon=True)
        thread.start()
        started.append((w, thread))
        return w

    yield start
    for w, thread in started:
        w.stop()
        thread.join(timeout=DEADLINE)
        assert not thread.is_alive(), "the worker must notice stop() while idle, not after its poll"


def test_post_runs_notifies_runs_queued(client, engine):
    with psycopg.connect(listen_url(engine), autocommit=True) as listener:
        listener.execute(f"LISTEN {RUNS_QUEUED}")
        resp = client.post("/runs", json={"scenario": SCENARIO, "iterations": ITERATIONS})
        assert resp.status_code == 202
        assert [n.channel for n in listener.notifies(timeout=5, stop_after=1)] == [RUNS_QUEUED]


def test_an_invalid_run_notifies_nobody(client, engine):
    with psycopg.connect(listen_url(engine), autocommit=True) as listener:
        listener.execute(f"LISTEN {RUNS_QUEUED}")
        assert client.post("/runs", json={"scenario": {"agents": {}}}).status_code == 422
        assert list(listener.notifies(timeout=0.5)) == []


def test_an_idle_worker_starts_a_queued_run_at_once(client, engine, running_worker):
    running_worker(listen_url=listen_url(engine))
    time.sleep(0.2)  # let it go idle: the claim it made on start found nothing
    run_id = client.post("/runs", json={"scenario": SCENARIO, "iterations": ITERATIONS}).get_json()[
        "id"
    ]
    assert wait_for(lambda: get_run(engine, run_id).status is RunStatus.SUCCEEDED)


def test_runs_queued_while_busy_are_picked_up_after_the_current_one(client, engine, running_worker):
    running_worker(listen_url=listen_url(engine))
    ids = [
        client.post("/runs", json={"scenario": SCENARIO, "iterations": ITERATIONS}).get_json()["id"]
        for _ in range(3)
    ]
    assert wait_for(lambda: all(get_run(engine, i).status is RunStatus.SUCCEEDED for i in ids))


def test_without_a_listener_the_worker_still_polls(engine, running_worker):
    """The fallback: a run queued with no notification (as a reclaim requeues one) still runs."""
    running_worker(poll_seconds=0.05)
    time.sleep(0.2)  # idle first: a run queued before the first claim proves nothing
    (run_id,) = queue_runs(engine, 1)
    assert wait_for(lambda: get_run(engine, run_id).status is RunStatus.SUCCEEDED)


def test_a_broken_listen_connection_falls_back_to_polling(engine, running_worker, caplog):
    running_worker(listen_url="postgresql://nobody@127.0.0.1:1/none", poll_seconds=0.05)
    time.sleep(0.2)  # idle first: a run queued before the first claim proves nothing
    (run_id,) = queue_runs(engine, 1)
    assert wait_for(lambda: get_run(engine, run_id).status is RunStatus.SUCCEEDED)
    assert "listening for queued runs failed" in caplog.text


def test_stop_ends_an_idle_wait_promptly(engine):
    """docker stop sends SIGTERM to an idle worker: it must exit well before its 60 s poll."""
    w = make_worker(engine, poll_seconds=SLOW_POLL, listen_url=listen_url(engine))
    thread = threading.Thread(target=w.run_forever, daemon=True)
    thread.start()
    time.sleep(0.2)
    w.stop()
    thread.join(timeout=2.0)
    assert not thread.is_alive()
