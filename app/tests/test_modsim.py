"""Unit tests for the physics building blocks in modsim.py."""

import copy

import numpy as np
import pytest

from modsim import (
    DEFAULT_SCENARIO,
    DT_MAX,
    DT_MIN,
    ETA,
    initial_state,
    propagate_position,
    propagate_velocity,
    timestep_manager,
)


def v(x: float, y: float = 0.0, z: float = 0.0) -> dict:
    return {"x": x, "y": y, "z": z}


def arr(d: dict) -> np.ndarray:
    return np.array([d["x"], d["y"], d["z"]])


# --- timestep_manager -----------------------------------------------------------------------------


def test_timestep_is_clamped_to_dt_min_for_near_collisions():
    # Free-fall time of two unit masses 1e-9 apart is ~1e-15, far below DT_MIN.
    assert timestep_manager(v(0.0), 1.0, v(1e-9), 1.0) == DT_MIN


def test_timestep_is_clamped_to_dt_max_for_distant_bodies():
    # Free-fall time of two unit masses 1e6 apart is ~7e8, far above DT_MAX.
    assert timestep_manager(v(0.0), 1.0, v(1e6), 1.0) == DT_MAX


def test_timestep_between_the_clamps_is_unclamped():
    dt = timestep_manager(v(0.0), 1.0, v(10.0), 1.0)
    assert DT_MIN < dt < DT_MAX
    assert dt == pytest.approx(ETA * np.sqrt(10.0**3 / 2.0))


# --- propagate_position (drift) -------------------------------------------------------------------


def test_position_drifts_with_the_average_of_old_and_new_velocity():
    # Drift-kick-drift: half the step at the old velocity, half at the new one.
    new = propagate_position(2.0, v(1.0, 2.0, 3.0), v(1.0), v(3.0, -1.0))
    assert arr(new) == pytest.approx(
        [1.0 + (1.0 + 3.0) / 2 * 2.0, 2.0 + (0.0 - 1.0) / 2 * 2.0, 3.0]
    )


def test_position_is_unchanged_over_a_zero_step():
    assert propagate_position(0.0, v(5.0, 6.0, 7.0), v(1.0), v(2.0)) == v(5.0, 6.0, 7.0)


# --- propagate_velocity (kick) --------------------------------------------------------------------


def test_velocity_kick_uses_gravity_at_the_half_step_positions():
    dt, m_other = 0.5, 2.0
    r, u = v(0.0), v(1.0, 0.0)
    r_o, u_o = v(10.0, 1.0), v(-1.0, 0.5)
    new = propagate_velocity(dt, r, u, r_o, u_o, m_other)

    d = (arr(r) + arr(u) * dt / 2) - (arr(r_o) + arr(u_o) * dt / 2)
    expected = arr(u) - m_other * d / np.linalg.norm(d) ** 3 * dt
    assert arr(new) == pytest.approx(expected)


def test_velocity_kick_pulls_towards_the_other_body():
    new = propagate_velocity(0.1, v(0.0), v(0.0), v(5.0), v(0.0), 3.0)
    assert new["x"] > 0  # the other body is at +x


def test_kicks_on_two_bodies_are_equal_and_opposite():
    """m1·Δv1 = −m2·Δv2: Newton's third law, which is what conserves total momentum."""
    dt = 0.3
    a = {"position": v(1.0, 2.0, -1.0), "velocity": v(0.2, -0.1, 0.0), "mass": 1.5}
    b = {"position": v(-3.0, 0.5, 2.0), "velocity": v(-0.4, 0.3, 0.1), "mass": 0.25}
    va = propagate_velocity(
        dt, a["position"], a["velocity"], b["position"], b["velocity"], b["mass"]
    )
    vb = propagate_velocity(
        dt, b["position"], b["velocity"], a["position"], a["velocity"], a["mass"]
    )
    dpa = a["mass"] * (arr(va) - arr(a["velocity"]))
    dpb = b["mass"] * (arr(vb) - arr(b["velocity"]))
    assert dpa == pytest.approx(-dpb, abs=1e-15)


# --- initial_state / DEFAULT_SCENARIO -------------------------------------------------------------


def test_initial_state_adds_time_and_a_zero_timestep_without_mutating_the_input():
    scenario = copy.deepcopy(DEFAULT_SCENARIO)
    state = initial_state(scenario, t0=5.0)
    assert scenario == DEFAULT_SCENARIO
    for agent_id, body in scenario.items():
        assert state[agent_id] == {**body, "time": 5.0, "timeStep": 0.0}


def test_default_scenario_has_near_zero_total_momentum():
    """Why Body2's mass is 0.0123: only the real Moon/Earth ratio balances the momenta."""
    p = sum(b["mass"] * arr(b["velocity"]) for b in DEFAULT_SCENARIO.values())
    scale = max(b["mass"] * np.linalg.norm(arr(b["velocity"])) for b in DEFAULT_SCENARIO.values())
    assert np.linalg.norm(p) / scale < 0.1
