"""The simulator engine's contract: query parsing, dependency ordering and its error paths.

Custom agent definitions are passed in place of the physics bodies, so these tests exercise the
engine on its own.
"""

import pytest

from simulator import Simulator, parse_query
from store import QRangeStore


def sm(consumed: str, produced: str, function) -> dict:
    return {"consumed": consumed, "produced": produced, "function": function}


def build(monkeypatch, agents: dict, init: dict) -> Simulator:
    return Simulator(QRangeStore(), init, agents=agents)


INIT = {"A": {"time": 0.0, "timeStep": 1.0, "x": 1.0, "y": 10.0}}


def test_parse_query_returns_the_json_ast():
    assert parse_query("prev!(time)") == {
        "kind": "Prev",
        "content": {"kind": "Base", "content": "time"},
    }


def test_parse_query_raises_with_the_parser_error_on_bad_input():
    with pytest.raises(Exception, match="Parsing query failed"):
        parse_query("prev!(")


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


def test_a_dependency_cycle_is_reported_as_no_progress(monkeypatch):
    agents = {"A": [sm("(b,)", "a", lambda b: b), sm("(a,)", "b", lambda a: a)]}
    sim = build(monkeypatch, agents, INIT)
    with pytest.raises(Exception, match="No progress made .* agent A"):
        sim.simulate(iterations=1)


def test_producing_a_prev_query_is_rejected(monkeypatch):
    agents = {"A": [sm("(prev!(x),)", "prev!(x)", lambda x: x)]}
    sim = build(monkeypatch, agents, INIT)
    with pytest.raises(Exception, match="Cannot produce prev"):
        sim.simulate(iterations=1)


def test_producing_a_tuple_is_rejected(monkeypatch):
    agents = {"A": [sm("(prev!(x),)", "(x, y,)", lambda x: (x, x))]}
    sim = build(monkeypatch, agents, INIT)
    with pytest.raises(Exception, match="Tuple production not yet implemented"):
        sim.simulate(iterations=1)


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


CLOCK = [
    sm("(prev!(time), prev!(timeStep),)", "time", lambda t, dt: t + dt),
    sm("(prev!(timeStep),)", "timeStep", lambda dt: dt),
]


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
