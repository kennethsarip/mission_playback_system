"""POST /runs, GET /runs, GET /runs/{id} against a real Postgres (CLAUDE.md §8)."""

import json
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from db.models import Frame, Run, RunStatus, Sweep
from modsim import DEFAULT_SCENARIO
from worker import Worker

BODY = {"position": {"x": 1, "y": 0, "z": 0}, "velocity": {"x": 0, "y": 1, "z": 0}, "mass": 1}
SCENARIO = {"agents": {"Moon": BODY, "Earth": BODY}}
T0 = datetime(2026, 1, 1, tzinfo=UTC)


def add_runs(engine: Engine, n: int, **fields) -> list[uuid.UUID]:
    """Insert `n` runs one second apart (oldest first), with fixed timestamps, not the clock."""
    with Session(engine) as s:
        runs = [
            Run(scenario=SCENARIO, iterations=10, seed=0, created_at=T0 + timedelta(seconds=i))
            for i in range(n)
        ]
        for run in runs:
            for key, value in fields.items():
                setattr(run, key, value)
        s.add_all(runs)
        s.commit()
        return [r.id for r in runs]


# POST /runs


def test_post_queues_a_run_and_returns_202_with_location(client, engine):
    # Sent as raw JSON: the test client's `json=` would sort the keys and hide the ordering issue.
    payload = json.dumps({"scenario": SCENARIO, "iterations": 42, "seed": 7})
    resp = client.post("/runs", data=payload, content_type="application/json")
    assert resp.status_code == 202
    body = resp.get_json()
    assert resp.headers["Location"] == f"/runs/{body['id']}"
    assert body["status"] == "queued"
    assert (body["iterations"], body["seed"], body["sweep_id"]) == (42, 7, None)
    assert body["agent_ids"] == ["Earth", "Moon"]  # sorted: JSONB doesn't keep key order
    assert body["started_at"] is None and body["finished_at"] is None
    assert body["progress"] == {"frames_written": 0, "t_max": None}
    datetime.fromisoformat(body["created_at"])

    with Session(engine) as s:
        run = s.get(Run, uuid.UUID(body["id"]))
        assert run.status is RunStatus.QUEUED
        assert run.scenario == SCENARIO and run.attempts == 0


def test_post_applies_defaults(client):
    body = client.post("/runs", json={"scenario": SCENARIO}).get_json()
    assert (body["iterations"], body["seed"]) == (500, 0)


def test_post_invalid_scenario_is_422_naming_the_field(client, engine):
    bad = {"agents": {"Moon": {**BODY, "mass": 0}}}
    resp = client.post("/runs", json={"scenario": bad})
    assert resp.status_code == 422
    problem = resp.get_json()
    assert problem["error"] == "validation failed"
    assert [d["path"] for d in problem["detail"]] == ["scenario.agents.Moon.mass"]
    with Session(engine) as s:
        assert s.scalars(select(Run)).all() == []


def test_post_malformed_json_is_400(client):
    resp = client.post("/runs", data="{not json", content_type="application/json")
    assert resp.status_code == 400
    assert resp.get_json() == {"error": "request body is not valid JSON"}


def test_post_non_object_body_is_422(client):
    resp = client.post("/runs", json=[1, 2])
    assert resp.status_code == 422
    assert [d["path"] for d in resp.get_json()["detail"]] == [""]


# GET /runs/{id}


def test_get_run_returns_the_full_run(client):
    run_id = client.post("/runs", json={"scenario": SCENARIO}).get_json()["id"]
    resp = client.get(f"/runs/{run_id}")
    assert resp.status_code == 200
    run = resp.get_json()
    assert run["id"] == run_id
    assert run["scenario"] == SCENARIO
    assert run["error"] is None and run["stats"] is None


def test_list_items_carry_each_runs_stats(client, engine):
    agents = {"Earth": DEFAULT_SCENARIO["Body1"], "Moon": DEFAULT_SCENARIO["Body2"]}
    done = client.post("/runs", json={"scenario": {"agents": agents}, "iterations": 3}).get_json()
    Worker(engine, "w1").run_once()
    queued = client.post("/runs", json={"scenario": {"agents": agents}}).get_json()
    assert queued["stats"] is None  # the POST response is a summary too
    items = {r["id"]: r for r in client.get("/runs").get_json()["items"]}
    assert items[queued["id"]]["stats"] is None
    assert items[done["id"]]["stats"] == client.get(f"/runs/{done['id']}").get_json()["stats"]
    assert items[done["id"]]["stats"]["closest_approach"]["agents"] == ["Earth", "Moon"]


def test_get_run_returns_the_stats_of_a_finished_run(client, engine):
    agents = {"Earth": DEFAULT_SCENARIO["Body1"], "Moon": DEFAULT_SCENARIO["Body2"]}
    body = {"scenario": {"agents": agents}, "iterations": 3}
    run_id = client.post("/runs", json=body).get_json()["id"]
    Worker(engine, "w1").run_once()
    stats = client.get(f"/runs/{run_id}").get_json()["stats"]
    assert set(stats) == {"energy_drift_rel", "closest_approach"}
    assert isinstance(stats["energy_drift_rel"], float)
    closest = stats["closest_approach"]
    assert closest["agents"] == ["Earth", "Moon"]
    assert closest["distance"] > 0 and closest["t"] >= 0


def add_frames(engine: Engine, run_id: uuid.UUID, n: int) -> None:
    with Session(engine) as s:
        s.add_all(
            Frame(
                run_id=run_id, agent_id="Earth", seq=i, step=i, t_start=i, t_end=i + 0.5, state={}
            )
            for i in range(n)
        )
        s.commit()


def test_get_run_reports_progress_from_its_own_frames(client, engine):
    run_id, other_id = add_runs(engine, 2, status=RunStatus.SUCCEEDED)
    add_frames(engine, run_id, 3)
    add_frames(engine, other_id, 5)
    run = client.get(f"/runs/{run_id}").get_json()
    assert run["progress"] == {"frames_written": 3, "t_max": 2.5}
    assert run["status"] == "succeeded"


def test_list_reports_progress_per_run(client, engine):
    with_frames, without = add_runs(engine, 2)
    add_frames(engine, with_frames, 4)
    progress = {r["id"]: r["progress"] for r in client.get("/runs").get_json()["items"]}
    assert progress == {
        str(with_frames): {"frames_written": 4, "t_max": 3.5},
        str(without): {"frames_written": 0, "t_max": None},
    }


@pytest.mark.parametrize("run_id", [str(uuid.uuid4()), "not-a-uuid"])
def test_get_unknown_run_is_404(client, run_id):
    resp = client.get(f"/runs/{run_id}")
    assert resp.status_code == 404
    assert resp.get_json()["error"] == "not found"


# GET /runs


def ids(page: dict) -> list[str]:
    return [r["id"] for r in page["items"]]


def test_list_is_newest_first_and_paginates_without_gaps_or_overlap(client, engine):
    created = [str(i) for i in add_runs(engine, 5)]
    seen, cursor, pages = [], None, 0
    while True:
        query = "/runs?limit=2" + (f"&cursor={cursor}" if cursor else "")
        page = client.get(query).get_json()
        seen += ids(page)
        pages += 1
        cursor = page["next_cursor"]
        if cursor is None:
            break
    assert seen == created[::-1]
    assert pages == 3


def test_list_breaks_created_at_ties_by_id(client, engine):
    same_time = add_runs(engine, 1) + add_runs(engine, 1) + add_runs(engine, 1)
    first = client.get("/runs?limit=2").get_json()
    rest = client.get(f"/runs?limit=2&cursor={first['next_cursor']}").get_json()
    assert ids(first) + ids(rest) == sorted((str(i) for i in same_time), reverse=True)


def test_list_default_limit_is_20(client, engine):
    add_runs(engine, 21)
    page = client.get("/runs").get_json()
    assert len(page["items"]) == 20 and page["next_cursor"] is not None


def test_list_last_page_exactly_full_has_no_cursor(client, engine):
    add_runs(engine, 2)
    assert client.get("/runs?limit=2").get_json()["next_cursor"] is None


def test_list_empty(client):
    assert client.get("/runs").get_json() == {"items": [], "next_cursor": None}


def test_list_filters_by_sweep(client, engine):
    with Session(engine) as s:
        sweep = Sweep(base_scenario=SCENARIO, param_path="agents.Moon.mass", values=[1, 2])
        s.add(sweep)
        s.commit()
        sweep_id = sweep.id
    in_sweep = add_runs(engine, 2, sweep_id=sweep_id)
    add_runs(engine, 1)
    page = client.get(f"/runs?sweep_id={sweep_id}").get_json()
    assert sorted(ids(page)) == sorted(str(i) for i in in_sweep)
    assert {r["sweep_id"] for r in page["items"]} == {str(sweep_id)}


@pytest.mark.parametrize(
    ("query", "path"),
    [
        ("limit=0", "limit"),
        ("limit=101", "limit"),
        ("limit=ten", "limit"),
        ("sweep_id=nope", "sweep_id"),
        ("cursor=garbage", "cursor"),
        ("cursor=WzFd", "cursor"),  # valid base64 JSON ([1]) but not a cursor
    ],
)
def test_list_rejects_bad_query_params(client, query, path):
    resp = client.get(f"/runs?{query}")
    assert resp.status_code == 422
    assert [d["path"] for d in resp.get_json()["detail"]] == [path]


def test_list_accepts_limit_bounds(client, engine):
    add_runs(engine, 2)
    assert len(client.get("/runs?limit=1").get_json()["items"]) == 1
    assert client.get("/runs?limit=100").status_code == 200
