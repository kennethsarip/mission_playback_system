"""Run quality stats: energy drift and closest approach, accumulated one frame at a time."""

from math import pi, sqrt

import pytest

from modsim import initial_state
from stats import RunStats
from worker import simulate


def body(x: float, vy: float = 0.0, mass: float = 1.0, t: float = 0.0) -> dict:
    return {
        "position": {"x": x, "y": 0.0, "z": 0.0},
        "velocity": {"x": 0.0, "y": vy, "z": 0.0},
        "mass": mass,
        "time": t,
        "timeStep": 0.0,
    }


def feed(stats: RunStats, *rounds: dict[str, dict]) -> None:
    """Add each round one agent at a time, as the simulator commits them."""
    for snapshot in rounds:
        for agent_id, state in snapshot.items():
            stats.add({agent_id: state})


def test_known_two_body_orbit_reports_its_periapsis_and_conserves_energy():
    # Two bodies on a Kepler ellipse (e = 0.5), starting at apoapsis r_a = 1. The closest approach
    # is the periapsis r_p = a (1 - e), reached half a period in.
    m1, m2, e, r_a = 1.0, 1e-3, 0.5, 1.0
    mu = m1 + m2
    a = r_a / (1 + e)
    r_p = a * (1 - e)
    period = 2 * pi * sqrt(a**3 / mu)
    v = sqrt(mu * (1 - e) / r_a)  # relative speed at apoapsis
    scenario = {  # centre of mass at rest at the origin
        "Sun": {
            "position": {"x": -m2 / mu * r_a, "y": 0.0, "z": 0.0},
            "velocity": {"x": 0.0, "y": -m2 / mu * v, "z": 0.0},
            "mass": m1,
        },
        "Comet": {
            "position": {"x": m1 / mu * r_a, "y": 0.0, "z": 0.0},
            "velocity": {"x": 0.0, "y": m1 / mu * v, "z": 0.0},
            "mass": m2,
        },
    }
    stats = RunStats(initial_state(scenario))
    times = []

    def on_frame(t_start: float, t_end: float, state: dict) -> None:
        stats.add(state)
        times.append(t_end)

    simulate({"agents": scenario}, 400, on_frame)  # ~330 steps per orbit
    # One full orbit and less than one and a half: exactly one periapsis passage.
    assert period < times[-1] < 1.5 * period

    result = stats.result()
    closest = result["closest_approach"]
    assert closest["agents"] == ["Comet", "Sun"]
    assert closest["distance"] == pytest.approx(r_p, rel=1e-3)
    assert closest["t"] == pytest.approx(period / 2, rel=1e-2)
    assert 0 <= result["energy_drift_rel"] < 1e-4


def test_energy_drift_is_relative_to_the_initial_energy_and_uses_the_last_state():
    # Two unit masses 2 apart at rest: E0 = -1/2.
    stats = RunStats({"A": body(0.0), "B": body(2.0)})
    feed(stats, {"A": body(0.0, t=1), "B": body(1.0, t=1)})  # E = -1
    assert stats.result()["energy_drift_rel"] == pytest.approx(1.0)
    feed(stats, {"A": body(0.0, t=2), "B": body(4.0, t=2)})  # E = -1/4
    assert stats.result()["energy_drift_rel"] == pytest.approx(0.5)


def test_kinetic_energy_counts_towards_the_total():
    stats = RunStats({"A": body(0.0), "B": body(2.0)})  # E0 = -1/2
    feed(stats, {"A": body(0.0, vy=0.5, t=1), "B": body(2.0, vy=0.5, t=1)})  # KE = 1/4
    assert stats.result()["energy_drift_rel"] == pytest.approx(0.5)


def test_closest_approach_is_the_minimum_over_every_round_with_its_time():
    stats = RunStats({"A": body(0.0), "B": body(2.0)})
    feed(
        stats,
        {"A": body(0.0, t=1), "B": body(1.0, t=1)},
        {"A": body(0.0, t=2), "B": body(4.0, t=2)},
    )
    assert stats.result()["closest_approach"] == {"agents": ["A", "B"], "distance": 1.0, "t": 1}


def test_closest_approach_can_be_the_initial_state():
    stats = RunStats({"A": body(0.0), "B": body(2.0)})
    feed(stats, {"A": body(0.0, t=1), "B": body(3.0, t=1)})
    assert stats.result()["closest_approach"] == {"agents": ["A", "B"], "distance": 2.0, "t": 0.0}


def test_closest_approach_picks_the_nearest_pair_of_many_and_sorts_its_ids():
    stats = RunStats({"Zed": body(0.0), "Mid": body(10.0), "Abe": body(10.5)})
    assert stats.result()["closest_approach"] == {
        "agents": ["Abe", "Mid"],
        "distance": 0.5,
        "t": 0.0,
    }


def test_a_half_finished_round_is_not_a_snapshot():
    # Mid-round, A has stepped to t=1 while B is still at t=0. Pairing them would report a
    # distance that never existed (0.1), so only complete rounds count.
    stats = RunStats({"A": body(0.0), "B": body(2.0)})
    stats.add({"A": body(1.9, t=1)})
    assert stats.result() == {
        "energy_drift_rel": 0.0,
        "closest_approach": {"agents": ["A", "B"], "distance": 2.0, "t": 0.0},
    }
    stats.add({"B": body(10.0, t=1)})
    result = stats.result()
    assert result["closest_approach"]["distance"] == 2.0
    assert result["energy_drift_rel"] == pytest.approx((1 / 2 - 1 / 8.1) / (1 / 2))


def test_before_any_step_the_drift_is_zero():
    assert RunStats({"A": body(0.0), "B": body(2.0)}).result()["energy_drift_rel"] == 0.0


def test_a_single_body_has_no_closest_approach():
    stats = RunStats({"Solo": body(0.0, vy=1.0)})
    feed(stats, {"Solo": body(0.0, vy=1.0, t=1)})
    assert stats.result() == {"energy_drift_rel": 0.0, "closest_approach": None}


def test_zero_initial_energy_reports_the_absolute_drift():
    # A relative drift is undefined when E0 = 0, so the absolute change is reported instead.
    stats = RunStats({"Solo": body(0.0, mass=2.0)})
    feed(stats, {"Solo": body(0.0, vy=1.0, mass=2.0, t=1)})  # E = 1/2 · 2 · 1² = 1
    assert stats.result()["energy_drift_rel"] == pytest.approx(1.0)


def test_the_result_is_json_serializable_plain_data():
    stats = RunStats({"A": body(0.0), "B": body(2.0)})
    result = stats.result()
    assert type(result["energy_drift_rel"]) is float
    assert type(result["closest_approach"]["distance"]) is float
    assert type(result["closest_approach"]["agents"]) is list
