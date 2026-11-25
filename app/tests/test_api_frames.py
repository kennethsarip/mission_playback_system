"""GET /runs/{id}/frames: a run's frames in seq order, filtered by time/agent, thinned by stride."""

import uuid

import pytest
from sqlalchemy import Engine, insert, text
from sqlalchemy.orm import Session

from db.models import Frame, Run

AGENTS = ("A", "B")
STEPS = 10  # steps 0..9 per agent: seq 0..19, state time t_end = step / 2


def add_run(engine: Engine, steps: int = STEPS) -> uuid.UUID:
    with Session(engine) as s:
        run = Run(scenario={"agents": {}}, iterations=steps - 1, seed=0)
        s.add(run)
        s.commit()
        run_id = run.id
    rows = [
        {
            "run_id": run_id,
            "seq": step * len(AGENTS) + i,
            "agent_id": agent,
            "step": step,
            "t_start": max(step - 1, 0) / 2,
            "t_end": step / 2,
            "state": {"time": step / 2},
        }
        for step in range(steps)
        for i, agent in enumerate(AGENTS)
    ]
    if rows:
        with engine.begin() as conn:
            conn.execute(insert(Frame), rows)
    return run_id


def get(client, run_id, query: str = "") -> dict:
    resp = client.get(f"/runs/{run_id}/frames{'?' + query if query else ''}")
    assert resp.status_code == 200, resp.get_json()
    return resp.get_json()


def seqs(page: dict) -> list[int]:
    return [f["seq"] for f in page["frames"]]


def test_returns_every_frame_in_seq_order_with_the_contract_fields(client, engine):
    run_id = add_run(engine)
    add_run(engine)  # another run's frames must not leak in
    page = get(client, run_id)
    assert seqs(page) == list(range(STEPS * len(AGENTS)))
    assert page["next_seq"] is None
    assert page["frames"][3] == {
        "seq": 3,
        "agent_id": "B",
        "step": 1,
        "t_start": 0.0,
        "t_end": 0.5,
        "state": {"time": 0.5},
    }


def test_pages_by_seq_without_gaps_or_repeats(client, engine):
    run_id = add_run(engine)
    seen, after, pages = [], None, 0
    while True:
        page = get(client, run_id, "limit=7" + (f"&after_seq={after}" if after is not None else ""))
        seen += seqs(page)
        pages += 1
        after = page["next_seq"]
        if after is None:
            break
    assert seen == list(range(20))
    assert pages == 3


def test_a_full_last_page_has_no_next_seq(client, engine):
    run_id = add_run(engine)
    assert get(client, run_id, "limit=20")["next_seq"] is None
    assert get(client, run_id, "limit=19")["next_seq"] == 18


def test_time_filters_use_the_state_time_inclusively(client, engine):
    run_id = add_run(engine)
    page = get(client, run_id, "from_t=1.0&to_t=2.0")  # steps 2..4
    assert {f["t_end"] for f in page["frames"]} == {1.0, 1.5, 2.0}
    assert seqs(page) == list(range(4, 10))


def test_agent_filter(client, engine):
    run_id = add_run(engine)
    page = get(client, run_id, "agent=B")
    assert {f["agent_id"] for f in page["frames"]} == {"B"}
    assert len(page["frames"]) == STEPS


def test_stride_keeps_every_nth_step_of_every_agent(client, engine):
    run_id = add_run(engine)
    page = get(client, run_id, "stride=3")
    assert sorted({f["step"] for f in page["frames"]}) == [0, 3, 6, 9]
    assert len(page["frames"]) == 4 * len(AGENTS)


def test_filters_combine_with_paging(client, engine):
    run_id = add_run(engine)
    first = get(client, run_id, "agent=A&stride=2&limit=2")
    rest = get(client, run_id, f"agent=A&stride=2&after_seq={first['next_seq']}")
    assert [f["step"] for f in first["frames"] + rest["frames"]] == [0, 2, 4, 6, 8]


def test_unknown_run_is_404(client):
    resp = client.get(f"/runs/{uuid.uuid4()}/frames")
    assert resp.status_code == 404


def test_a_run_without_frames_yet_returns_an_empty_page(client, engine):
    run_id = add_run(engine, steps=0)
    assert get(client, run_id) == {"frames": [], "next_seq": None}


@pytest.mark.parametrize(
    ("query", "path"),
    [
        ("limit=0", "limit"),
        ("limit=10001", "limit"),
        ("stride=0", "stride"),
        ("stride=1001", "stride"),
        ("after_seq=-1", "after_seq"),
        ("from_t=abc", "from_t"),
        ("to_t=nan", "to_t"),
        ("agent=no_good", "agent"),
        ("from_t=2&to_t=1", ""),
    ],
)
def test_rejects_bad_query_params(client, engine, query, path):
    run_id = add_run(engine, steps=1)
    resp = client.get(f"/runs/{run_id}/frames?{query}")
    assert resp.status_code == 422
    assert [d["path"] for d in resp.get_json()["detail"]] == [path]


def test_accepts_the_bounds(client, engine):
    run_id = add_run(engine)
    for query in ("limit=1", "limit=10000", "stride=1", "stride=1000", "after_seq=0"):
        assert client.get(f"/runs/{run_id}/frames?{query}").status_code == 200


def test_time_range_reads_use_an_index(engine):
    """With many runs' frames in the table, a time-range page must not scan the whole table."""
    run_ids = [add_run(engine, steps=2000) for _ in range(5)]
    with engine.begin() as conn:
        conn.execute(text("ANALYZE frames"))
        plan = "\n".join(
            row[0]
            for row in conn.execute(
                text(
                    "EXPLAIN SELECT * FROM frames WHERE run_id = :r AND t_end >= 500 "
                    "AND t_end <= 600 ORDER BY seq LIMIT 5001"
                ),
                {"r": run_ids[2]},
            )
        )
    assert "Seq Scan" not in plan, plan
    assert "Index" in plan, plan
