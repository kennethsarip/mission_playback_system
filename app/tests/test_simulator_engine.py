"""The simulator engine's contract: query parsing, dependency ordering and its error paths.

Custom agent definitions are passed in place of the physics bodies, so these tests exercise the
engine on its own.
"""

import copy
import json
import subprocess

import pytest

from modsim import DEFAULT_SCENARIO, body_agents, initial_state
from simulator import QueryParseError, Simulator, parse_queries
from store import QRangeStore


def sm(consumed: str, produced: str, function) -> dict:
    return {"consumed": consumed, "produced": produced, "function": function}


def build(monkeypatch, agents: dict, init: dict) -> Simulator:
    return Simulator(QRangeStore(), init, agents=agents)


INIT = {"A": {"time": 0.0, "timeStep": 1.0, "x": 1.0, "y": 10.0}}

CLOCK = [
    sm("(prev!(time), prev!(timeStep),)", "time", lambda t, dt: t + dt),
    sm("(prev!(timeStep),)", "timeStep", lambda dt: dt),
]


def test_parse_queries_returns_the_json_ast_of_each_query():
    assert parse_queries(["prev!(time)", "root!"]) == {
        "prev!(time)": {"kind": "Prev", "content": {"kind": "Base", "content": "time"}},
        "root!": {"kind": "Root"},
    }


def test_parse_queries_of_nothing_starts_no_process(monkeypatch):
    spawns = count_spawns(monkeypatch)
    assert parse_queries([]) == {}
    assert spawns == []


def test_parse_queries_raises_naming_the_query_that_failed():
    with pytest.raises(QueryParseError, match=r'Parsing query failed: .*query \d+ "prev!\("'):
        parse_queries(["time", "prev!("])


def count_spawns(monkeypatch) -> list[object]:
    """Record every process the simulator starts (it calls subprocess.run, which uses Popen)."""
    spawns: list[object] = []
    real_popen = subprocess.Popen

    def popen(*args, **kwargs):
        spawns.append(args[0])
        return real_popen(*args, **kwargs)

    monkeypatch.setattr(subprocess, "Popen", popen)
    return spawns


@pytest.mark.parametrize("bodies", [1, 2, 8, 32])
def test_building_a_simulator_starts_the_parser_once_whatever_the_body_count(monkeypatch, bodies):
    """Each body has 10 queries, so one process per query was 10·N spawns per build."""
    scenario = {f"B{i}": DEFAULT_SCENARIO["Body1"] for i in range(bodies)}
    spawns = count_spawns(monkeypatch)
    Simulator(QRangeStore(), initial_state(scenario))
    assert len(spawns) == 1


def test_a_query_shared_by_many_agents_is_parsed_once(monkeypatch):
    sent: list[list[str]] = []
    real_run = subprocess.run

    def run(cmd, *args, **kwargs):
        sent.append(json.loads(kwargs["input"]))
        return real_run(cmd, *args, **kwargs)

    monkeypatch.setattr(subprocess, "run", run)
    agents = body_agents(["A", "B", "C"])
    Simulator(QRangeStore(), initial_state({a: DEFAULT_SCENARIO["Body1"] for a in "ABC"}), agents)
    (batch,) = sent
    assert len(batch) == len(set(batch))
    assert "(prev!(mass),)" in batch  # consumed by every body's mass manager, sent once


def test_the_default_parser_path_does_not_depend_on_the_working_directory(monkeypatch, tmp_path):
    monkeypatch.delenv("QUERY_PARSER_BIN", raising=False)
    monkeypatch.chdir(tmp_path)
    assert parse_queries(["time"]) == {"time": {"kind": "Base", "content": "time"}}


def test_query_parser_bin_selects_the_binary(monkeypatch, tmp_path):
    missing = tmp_path / "no-such-parser"
    monkeypatch.setenv("QUERY_PARSER_BIN", str(missing))
    with pytest.raises(FileNotFoundError, match="no-such-parser"):
        parse_queries(["time"])


@pytest.mark.parametrize(
    "output",
    ['{"kind": "Root"}', "[]", '[{"kind": "Root"}, {"kind": "Root"}]', '["Root"]', "not json"],
)
def test_malformed_parser_output_is_rejected(monkeypatch, tmp_path, output):
    """The binary's stdout crosses a process boundary: one AST object per query, or an error."""
    fake = tmp_path / "fake-parser"
    fake.write_text(f"#!/bin/sh\ncat > /dev/null\nprintf '%s' '{output}'\n")
    fake.chmod(0o755)
    monkeypatch.setenv("QUERY_PARSER_BIN", str(fake))
    with pytest.raises(QueryParseError, match="unexpected output"):
        parse_queries(["time"])


def test_state_managers_run_in_dependency_order_regardless_of_listing_order(monkeypatch):
    """`b` needs this step's `a`, but is listed first: the engine must defer it until `a` exists."""
    agents = {
        "A": [
            sm("(a,)", "b", lambda a: a * 2),
            sm("(prev!(x),)", "a", lambda x: x + 1),
            sm("(prev!(time), prev!(timeStep),)", "time", lambda t, dt: t + dt),
            sm("(prev!(timeStep),)", "timeStep", lambda dt: dt),
            sm("(a,)", "x", lambda a: a),
        ]
    }
    sim = build(monkeypatch, agents, INIT)
    sim.simulate(iterations=2)
    last = sim.store.store[-1][2]["A"]
    # step 1: a = 2, b = 4, x = 2 · step 2: a = 3, b = 6, x = 3
    assert (last["a"], last["b"], last["x"], last["time"]) == (3.0, 6.0, 3.0, 2.0)


# Configuration errors are found when the simulator is built, before any step runs.


def test_a_dependency_cycle_is_reported_at_build(monkeypatch):
    agents = {"A": [sm("(b,)", "a", lambda b: b), sm("(a,)", "b", lambda a: a)]}
    with pytest.raises(Exception, match=r"No progress made .* agent A.*\['<lambda>', '<lambda>'\]"):
        build(monkeypatch, agents, INIT)


def test_a_field_access_on_a_field_nobody_produces_is_reported_at_build(monkeypatch):
    agents = {"A": [sm("(prev!(x),)", "pos.x", lambda x: x), sm("(pos.y,)", "z", lambda y: y)]}
    with pytest.raises(Exception, match="No progress made .* agent A"):
        build(monkeypatch, agents, INIT)


def test_producing_a_prev_query_is_rejected_at_build(monkeypatch):
    agents = {"A": [sm("(prev!(x),)", "prev!(x)", lambda x: x)]}
    with pytest.raises(Exception, match="Cannot produce prev"):
        build(monkeypatch, agents, INIT)


def test_producing_a_tuple_is_rejected_at_build(monkeypatch):
    agents = {"A": [sm("(prev!(x),)", "(x, y,)", lambda x: (x, x))]}
    with pytest.raises(Exception, match="Tuple production not yet implemented"):
        build(monkeypatch, agents, INIT)


def test_consumed_must_be_a_tuple(monkeypatch):
    agents = {"A": [sm("prev!(x)", "y", lambda x: x)]}
    with pytest.raises(ValueError, match=r"consumed query of <lambda> .* must be a tuple"):
        build(monkeypatch, agents, INIT)


# What a fixed order can't know in advance is checked as the step runs, with a clear error.


def test_an_input_missing_from_a_produced_value_is_an_error_naming_the_state_manager(monkeypatch):
    def make_pos(x):
        return {"x": x}  # no "y", which the next manager reads

    agents = {"A": [sm("(prev!(x),)", "pos", make_pos), sm("(pos.y,)", "z", lambda y: y)]}
    sim = build(monkeypatch, agents, INIT)
    with pytest.raises(LookupError, match=r"agent A: <lambda> input 0 \(pos\.y\) has no value"):
        sim.simulate(iterations=1)


def test_a_state_manager_returning_none_is_an_error_naming_it(monkeypatch):
    def forgets_to_return(x):
        x + 1

    agents = {"A": [sm("(prev!(x),)", "y", forgets_to_return), *CLOCK]}
    sim = build(monkeypatch, agents, INIT)
    with pytest.raises(ValueError, match="agent A: forgets_to_return returned None"):
        sim.simulate(iterations=1)


def test_root_reads_this_steps_state_and_prev_root_the_snapshot(monkeypatch):
    seen = {}

    def spy(now, before):
        seen["now"], seen["before"] = copy.deepcopy(now), before
        return 0.0

    agents = {
        "A": [
            sm("(prev!(x),)", "a", lambda x: x + 1),
            sm("(root!, prev!(root!),)", "b", spy),
            *CLOCK,
        ]
    }
    build(monkeypatch, agents, INIT).simulate(iterations=1)
    assert seen["now"] == {"A": {"a": 2.0}}
    assert seen["before"] == INIT["A"]


def test_agent_queries_read_the_other_agents_snapshot(monkeypatch):
    init = {"A": INIT["A"], "B": {**INIT["A"], "x": 7.0}}
    agents = {
        "A": [sm("(agent!(B).x,)", "x", lambda bx: bx * 2), *CLOCK],
        "B": [sm("(prev!(x),)", "x", lambda x: x + 1), *CLOCK],
    }
    sim = build(monkeypatch, agents, init)
    sim.simulate(iterations=2)
    # A reads B's committed state: 7 at step 1, 8 at step 2.
    assert [frame["A"]["x"] for _, _, frame in sim.store.store[1:] if "A" in frame] == [14.0, 16.0]


def test_produced_field_access_creates_the_nested_dict(monkeypatch):
    agents = {
        "A": [
            sm("(prev!(x),)", "pos.x", lambda x: x + 1),
            sm("(prev!(time), prev!(timeStep),)", "time", lambda t, dt: t + dt),
            sm("(prev!(timeStep),)", "timeStep", lambda dt: dt),
        ]
    }
    sim = build(monkeypatch, agents, INIT)
    sim.simulate(iterations=1)
    assert sim.store.store[-1][2]["A"]["pos"] == {"x": 2.0}


def test_initial_state_is_stored_as_the_first_frame(monkeypatch):
    agents = {
        "A": [
            sm("(prev!(time), prev!(timeStep),)", "time", lambda t, dt: t + dt),
            sm("(prev!(timeStep),)", "timeStep", lambda dt: dt),
        ]
    }
    sim = build(monkeypatch, agents, INIT)
    low, high, frame = sim.store.store[0]
    assert low < high == 0 and frame == INIT


def test_on_frame_is_called_once_per_committed_step_in_order(monkeypatch):
    init = {"A": INIT["A"], "B": {**INIT["A"], "timeStep": 1.0}}
    sim = build(monkeypatch, {"A": CLOCK, "B": CLOCK}, init)
    calls = []
    sim.simulate(iterations=3, on_frame=lambda *args: calls.append(args))
    # Exactly the committed steps, in commit order; the initial state is not a step.
    assert calls == [tuple(entry) for entry in sim.store.store[1:]]
    assert [(t0, t1, list(state)) for t0, t1, state in calls] == [
        (0.0, 1.0, ["A"]),
        (0.0, 1.0, ["B"]),
        (1.0, 2.0, ["A"]),
        (1.0, 2.0, ["B"]),
        (2.0, 3.0, ["A"]),
        (2.0, 3.0, ["B"]),
    ]


def test_an_exception_from_on_frame_stops_the_run(monkeypatch):
    sim = build(monkeypatch, {"A": CLOCK}, INIT)

    def stop(t_start, t_end, state):
        raise RuntimeError("stop here")

    with pytest.raises(RuntimeError, match="stop here"):
        sim.simulate(iterations=5, on_frame=stop)
    assert len(sim.store) == 2  # the initial state + the one step that was committed


def test_without_history_the_store_stays_small_and_the_results_are_identical(monkeypatch):
    """A long run must not keep every step in memory: only what the next step can still read."""
    init = {"A": INIT["A"], "B": {**INIT["A"], "timeStep": 1.0}}
    agents = {"A": CLOCK, "B": CLOCK}
    with_history, without = [], []
    build(monkeypatch, agents, init).simulate(50, on_frame=lambda *f: with_history.append(f))
    lean = Simulator(QRangeStore(), init, agents=agents, keep_history=False)
    sizes = []

    def record(*frame):
        without.append(frame)
        sizes.append(len(lean.store))

    lean.simulate(50, on_frame=record)
    assert without == with_history
    assert max(sizes) <= 2 * len(init) + 1


def count_reads(monkeypatch, sim: Simulator) -> list[float]:
    """Record the time of every snapshot read the simulator makes from its store."""
    times: list[float] = []
    real_before = sim.store.before

    def before(t):
        times.append(t)
        return real_before(t)

    monkeypatch.setattr(sim.store, "before", before)
    return times


def test_agents_in_lockstep_share_one_snapshot_read_per_round(monkeypatch):
    init = {a: INIT["A"] for a in "ABC"}
    sim = build(monkeypatch, {a: CLOCK for a in "ABC"}, init)
    reads = count_reads(monkeypatch, sim)
    sim.simulate(iterations=4)
    assert reads == [0.0, 1.0, 2.0, 3.0]


def test_agents_at_different_times_each_read_their_own_snapshot(monkeypatch):
    """A takes steps of 1 and B steps of 2, so from round 2 on they read at different times."""
    init = {"A": INIT["A"], "B": {**INIT["A"], "timeStep": 2.0}}
    sim = build(monkeypatch, {"A": CLOCK, "B": CLOCK}, init)
    reads = count_reads(monkeypatch, sim)
    sim.simulate(iterations=3)
    assert reads == [0.0, 1.0, 2.0, 2.0, 4.0]
