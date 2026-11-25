"""POST /sweeps and GET /sweeps/{id}: one run per value of one scenario parameter (CLAUDE.md §8)."""

import threading
import uuid

import psycopg
import pytest
from sqlalchemy import Engine, func, select
from sqlalchemy.orm import Session

import api.sweeps
import worker as worker_module
from db.models import Run, RunStatus, Sweep
from db.notify import RUNS_QUEUED, listen_url
from tests.test_api_stream import EventReader
from worker import Worker

EARTH = {"position": {"x": 0, "y": 0, "z": 0}, "velocity": {"x": 0, "y": 0, "z": 0}, "mass": 1}
MOON = {
    "position": {"x": 60, "y": 0, "z": 0},
    "velocity": {"x": 0, "y": 0.13, "z": 0},
    "mass": 0.01,
}
BASE = {"agents": {"Earth": EARTH, "Moon": MOON}}
VALUES = [0.11, 0.12, 0.13, 0.14, 0.15]


def sweep_body(**overrides) -> dict:
    return {"base": BASE, "param_path": "agents.Moon.velocity.y", "values": VALUES, **overrides}


def counts(engine: Engine) -> tuple[int, int]:
    with Session(engine) as s:
        runs = s.scalar(select(func.count()).select_from(Run))
        sweeps = s.scalar(select(func.count()).select_from(Sweep))
    return runs, sweeps


def stored_runs(engine: Engine, run_ids: list[str]) -> list[Run]:
    with Session(engine) as s:
        by_id = {str(r.id): r for r in s.scalars(select(Run))}
    return [by_id[i] for i in run_ids]


# POST /sweeps: happy path


def test_post_creates_one_queued_run_per_value_and_returns_202(client, engine):
    resp = client.post("/sweeps", json=sweep_body(iterations=42, seed=7))
    assert resp.status_code == 202
    body = resp.get_json()
    assert resp.headers["Location"] == f"/sweeps/{body['id']}"
    assert len(body["run_ids"]) == len(set(body["run_ids"])) == len(VALUES)

    runs = stored_runs(engine, body["run_ids"])
    # Run i has value i at the swept path; nothing else in the scenario changes.
    for run, value in zip(runs, VALUES, strict=True):
        assert run.status is RunStatus.QUEUED
        assert str(run.sweep_id) == body["id"]
        assert (run.iterations, run.seed) == (42, 7)
        assert run.scenario["agents"]["Moon"]["velocity"] == {"x": 0, "y": value, "z": 0}
        assert run.scenario["agents"]["Moon"]["position"] == MOON["position"]
        assert run.scenario["agents"]["Earth"] == EARTH

    with Session(engine) as s:
        sweep = s.get(Sweep, uuid.UUID(body["id"]))
    assert sweep.base_scenario == BASE
    assert (sweep.param_path, sweep.values) == ("agents.Moon.velocity.y", VALUES)


def test_post_applies_the_run_defaults(client, engine):
    run_ids = client.post("/sweeps", json=sweep_body()).get_json()["run_ids"]
    assert {(r.iterations, r.seed) for r in stored_runs(engine, run_ids)} == {(500, 0)}


@pytest.mark.parametrize(
    ("path", "value", "read"),
    [
        ("agents.Earth.position.x", -3.5, lambda a: a["Earth"]["position"]["x"]),
        ("agents.Earth.position.z", 2.0, lambda a: a["Earth"]["position"]["z"]),
        ("agents.Moon.velocity.x", 0.5, lambda a: a["Moon"]["velocity"]["x"]),
        ("agents.Moon.mass", 0.5, lambda a: a["Moon"]["mass"]),
    ],
)
def test_every_kind_of_numeric_field_can_be_swept(client, engine, path, value, read):
    resp = client.post("/sweeps", json=sweep_body(param_path=path, values=[value, value + 1]))
    assert resp.status_code == 202
    runs = stored_runs(engine, resp.get_json()["run_ids"])
    assert [read(r.scenario["agents"]) for r in runs] == [value, value + 1]


@pytest.mark.parametrize("n", [2, 20])
def test_the_number_of_values_may_be_anywhere_from_2_to_20(client, engine, n):
    resp = client.post("/sweeps", json=sweep_body(values=[0.1 + i / 100 for i in range(n)]))
    assert resp.status_code == 202
    assert counts(engine) == (n, 1)


def test_post_wakes_idle_workers_once(client, engine):
    with psycopg.connect(listen_url(engine), autocommit=True) as listener:
        listener.execute(f"LISTEN {RUNS_QUEUED}")
        assert client.post("/sweeps", json=sweep_body()).status_code == 202
        # NOTIFY reaches every listening worker, and each drains the queue: one is enough.
        assert [n.channel for n in listener.notifies(timeout=5, stop_after=1)] == [RUNS_QUEUED]
        assert list(listener.notifies(timeout=0.3)) == []


# POST /sweeps: validation, all or nothing


def assert_rejected(client, engine, body, path: str, status: int = 422) -> list[dict]:
    resp = client.post("/sweeps", json=body)
    assert resp.status_code == status, resp.get_json()
    detail = resp.get_json()["detail"]
    assert path in [d["path"] for d in detail], detail
    assert counts(engine) == (0, 0), "a rejected sweep must create nothing"
    return detail


@pytest.mark.parametrize(
    "param_path",
    [
        "agents.Mars.velocity.y",  # no such agent
        "agents.Moon.colour",  # no such field
        "agents.Moon.velocity.w",  # no such component
        "agents.Moon.velocity",  # a vector, not a number
        "agents.Moon",
        "agents.Moon.mass.x",  # too deep
        "agents.Moon.velocity.y.z",
        "agents",
        "iterations",  # not part of the scenario
        "",
        "agents..velocity.y",
        "agents.Moon.velocity.y ",
    ],
)
def test_an_unknown_parameter_path_is_422_and_creates_no_runs(client, engine, param_path):
    detail = assert_rejected(client, engine, sweep_body(param_path=param_path), "param_path")
    assert "agents.<id>." in detail[0]["message"]  # it says what is accepted


@pytest.mark.parametrize("values", [[], [0.1], [0.1 + i / 100 for i in range(21)]])
def test_fewer_than_2_or_more_than_20_values_is_422(client, engine, values):
    assert_rejected(client, engine, sweep_body(values=values), "values")


@pytest.mark.parametrize("bad", ["0.1", None, True, [0.1]])
def test_a_non_numeric_value_is_422(client, engine, bad):
    assert_rejected(client, engine, sweep_body(values=[0.1, bad]), "values.1")


def test_repeated_values_are_422(client, engine):
    detail = assert_rejected(client, engine, sweep_body(values=[0.1, 0.2, 0.1]), "values")
    assert "distinct" in detail[0]["message"]


def test_a_value_that_makes_an_invalid_scenario_is_422_naming_the_value(client, engine):
    # Masses must be > 0: the value at index 1 would make a run POST /runs rejects.
    body = sweep_body(param_path="agents.Moon.mass", values=[0.5, 0.0, 1.0, -2.0])
    detail = assert_rejected(client, engine, body, "values.1")
    assert [d["path"] for d in detail] == ["values.1", "values.3"]
    assert "agents.Moon.mass" in detail[0]["message"]


def test_an_invalid_base_scenario_is_422_naming_its_field(client, engine):
    base = {"agents": {"Earth": EARTH, "Moon": {**MOON, "mass": -1}}}
    assert_rejected(client, engine, sweep_body(base=base), "base.agents.Moon.mass")


@pytest.mark.parametrize(
    ("field", "value"),
    [("iterations", 0), ("iterations", 20_001), ("seed", -1), ("extra", 1)],
)
def test_out_of_range_run_options_and_unknown_fields_are_422(client, engine, field, value):
    assert_rejected(client, engine, sweep_body(**{field: value}), field)


def test_missing_required_fields_are_422(client, engine):
    resp = client.post("/sweeps", json={})
    assert resp.status_code == 422
    assert {d["path"] for d in resp.get_json()["detail"]} == {"base", "param_path", "values"}


def test_malformed_json_is_400(client, engine):
    resp = client.post("/sweeps", data="{nope", content_type="application/json")
    assert resp.status_code == 400
    assert "detail" not in resp.get_json()
    assert counts(engine) == (0, 0)


def test_a_failure_partway_through_creates_nothing(client, engine, monkeypatch):
    # The runs are already added when the notify fails: the transaction must roll them all back.
    def fail(_session):
        raise RuntimeError("database went away")

    monkeypatch.setattr(api.sweeps, "notify_queued", fail)
    assert client.post("/sweeps", json=sweep_body()).status_code == 500
    assert counts(engine) == (0, 0)


# GET /sweeps/{id}


def test_get_returns_the_sweep_with_its_runs_in_value_order(client):
    created = client.post("/sweeps", json=sweep_body()).get_json()
    resp = client.get(f"/sweeps/{created['id']}")
    assert resp.status_code == 200
    sweep = resp.get_json()
    assert sweep["id"] == created["id"]
    assert (sweep["param_path"], sweep["values"]) == ("agents.Moon.velocity.y", VALUES)
    assert [r["id"] for r in sweep["runs"]] == created["run_ids"]
    run = sweep["runs"][0]
    assert (run["status"], run["sweep_id"]) == ("queued", created["id"])
    assert run["agent_ids"] == ["Earth", "Moon"]
    assert run["progress"] == {"frames_written": 0, "t_max": None}


def test_runs_of_a_sweep_are_listed_by_get_runs(client):
    created = client.post("/sweeps", json=sweep_body()).get_json()
    client.post("/runs", json={"scenario": BASE})  # not part of it
    page = client.get(f"/runs?sweep_id={created['id']}").get_json()
    assert sorted(r["id"] for r in page["items"]) == sorted(created["run_ids"])


def test_get_an_unknown_sweep_is_404(client):
    resp = client.get(f"/sweeps/{uuid.uuid4()}")
    assert resp.status_code == 404
    assert resp.get_json() == {"error": "not found"}


# GET /sweeps/{id}/stream


def open_sweep_stream(client, sweep_id: str) -> EventReader:
    resp = client.get(f"/sweeps/{sweep_id}/stream", buffered=False)
    assert resp.status_code == 200
    assert resp.mimetype == "text/event-stream"
    return EventReader(resp)


def statuses(event: tuple) -> list[str]:
    _, name, data = event
    assert name == "runs"
    return [r["status"] for r in data["runs"]]


def small_sweep(client, n: int = 2) -> dict:
    body = sweep_body(values=VALUES[:n], iterations=3)
    return client.post("/sweeps", json=body).get_json()


def drain_queue(engine: Engine, batch_steps: int = 100) -> None:
    w = Worker(engine, "w1", batch_steps=batch_steps)
    while w.run_once():
        pass


def test_the_stream_of_a_finished_sweep_sends_its_runs_then_done(client, engine):
    created = small_sweep(client)
    drain_queue(engine)
    events = open_sweep_stream(client, created["id"]).until_end()
    assert [e[1] for e in events] == ["runs", "done"]
    runs = events[0][2]["runs"]
    assert [r["id"] for r in runs] == created["run_ids"]  # value order, as GET /sweeps/{id}
    assert statuses(events[0]) == ["succeeded", "succeeded"]
    assert all(r["stats"] is not None for r in runs)  # summaries carry the stats


def test_the_stream_follows_every_status_change_until_all_runs_finish(client, engine):
    created = small_sweep(client)
    reader = open_sweep_stream(client, created["id"])
    assert statuses(reader.next()) == ["queued", "queued"]
    # One step per batch: every step notifies, and a frames-only notification must send nothing.
    worker = threading.Thread(target=drain_queue, args=(engine, 1))
    worker.start()
    events = reader.until_end()
    worker.join()
    updates = [statuses(e) for e in events if e[1] == "runs"]
    assert updates[-1] == ["succeeded", "succeeded"]
    assert events[-1][1:] == ("done", {})
    # Only changes are sent, and a run never goes backwards.
    assert all(a != b for a, b in zip(updates, updates[1:], strict=False))
    order = ["queued", "running", "succeeded"]
    for i in range(2):
        seen = [u[i] for u in [["queued", "queued"], *updates]]
        assert seen == sorted(seen, key=order.index)


def test_a_status_change_wakes_the_stream_at_once(app, client, engine):
    # A long keepalive: only a run's NOTIFY can wake the stream within the deadline below.
    app.config.update(SSE_KEEPALIVE_SECONDS=60)
    created = small_sweep(client)
    reader = open_sweep_stream(client, created["id"])
    assert statuses(reader.next()) == ["queued", "queued"]
    events = []
    watcher = threading.Thread(target=lambda: events.extend(reader.until_end()), daemon=True)
    watcher.start()
    for run_id in created["run_ids"]:
        assert client.post(f"/runs/{run_id}/cancel").status_code == 202
    watcher.join(timeout=10)
    assert not watcher.is_alive(), "the stream wasn't woken by the runs' notifications"
    assert statuses(events[-2]) == ["cancelled", "cancelled"]


def test_cancelled_runs_count_as_finished(client, engine):
    created = small_sweep(client)
    for run_id in created["run_ids"]:
        client.post(f"/runs/{run_id}/cancel")
    events = open_sweep_stream(client, created["id"]).until_end()
    assert statuses(events[0]) == ["cancelled", "cancelled"]
    assert events[-1][1] == "done"


def test_a_failed_run_counts_as_finished(client, engine, monkeypatch):
    def explode(scenario, iterations, on_frame, **_):
        raise RuntimeError("boom")

    monkeypatch.setattr(worker_module, "simulate", explode)
    created = small_sweep(client)
    drain_queue(engine)
    events = open_sweep_stream(client, created["id"]).until_end()
    assert statuses(events[0]) == ["failed", "failed"]
    assert events[-1][1] == "done"


def test_the_stream_of_an_unknown_sweep_is_404(client):
    resp = client.get(f"/sweeps/{uuid.uuid4()}/stream")
    assert resp.status_code == 404
