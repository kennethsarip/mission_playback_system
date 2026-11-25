"""Physics invariants of the simulator. These assert conservation laws and tolerances, never exact
trajectories, so they keep holding when the integrator is legitimately improved."""

import hashlib
import os
import subprocess
import sys

import numpy as np
import pytest
from conftest import APP_DIR

from modsim import DEFAULT_SCENARIO, ETA, initial_state, timestep_manager
from presets import FIGURE_EIGHT, FIGURE_EIGHT_PERIOD
from simulator import Simulator
from store import QRangeStore

AGENTS = ("Body1", "Body2")


def run(scenario: dict, iterations: int) -> list[dict]:
    """Run a scenario and return one {agentId: state} snapshot per completed round."""
    store = QRangeStore()
    Simulator(store, initial_state(scenario)).simulate(iterations)
    rounds: dict[float, dict] = {}
    for _, t_end, frame in store.store[1:]:
        rounds.setdefault(t_end, {}).update(frame)
    return [initial_state(scenario)] + [rounds[t] for t in sorted(rounds)]


def vec(v: dict) -> np.ndarray:
    return np.array([v["x"], v["y"], v["z"]])


def momentum(snapshot: dict) -> np.ndarray:
    return sum(s["mass"] * vec(s["velocity"]) for s in snapshot.values())


def energy(snapshot: dict) -> float:
    """Total energy of N bodies: kinetic plus the potential of every pair (G = 1)."""
    bodies = list(snapshot.values())
    kinetic = sum(0.5 * s["mass"] * vec(s["velocity"]) @ vec(s["velocity"]) for s in bodies)
    potential = sum(
        -a["mass"] * b["mass"] / np.linalg.norm(vec(a["position"]) - vec(b["position"]))
        for i, a in enumerate(bodies)
        for b in bodies[i + 1 :]
    )
    return kinetic + potential


def max_energy_error(snapshots: list[dict]) -> float:
    e0 = energy(snapshots[0])
    return max(abs(energy(s) - e0) / abs(e0) for s in snapshots)


def separation(snapshot: dict) -> float:
    return float(
        np.linalg.norm(vec(snapshot["Body1"]["position"]) - vec(snapshot["Body2"]["position"]))
    )


@pytest.fixture(scope="module")
def ten_orbits() -> list[dict]:
    # ≈ 2π / ETA steps per orbit for this near-circular orbit; 10% margin to complete ten.
    return run(DEFAULT_SCENARIO, iterations=int(10 * 2 * np.pi / ETA * 1.1))


def test_both_bodies_feel_gravity():
    snapshots = run(DEFAULT_SCENARIO, iterations=50)
    for agent in AGENTS:
        start, end = vec(snapshots[0][agent]["velocity"]), vec(snapshots[-1][agent]["velocity"])
        assert not np.allclose(start, end), f"{agent} never accelerated"


def test_total_momentum_is_conserved(ten_orbits):
    p0 = momentum(ten_orbits[0])
    scale = sum(s["mass"] * np.linalg.norm(vec(s["velocity"])) for s in ten_orbits[0].values())
    worst = max(np.linalg.norm(momentum(snap) - p0) for snap in ten_orbits)
    assert worst / scale < 1e-9


def test_energy_is_conserved_over_ten_orbits(ten_orbits):
    e0 = energy(ten_orbits[0])
    worst = max(abs((energy(snap) - e0) / e0) for snap in ten_orbits)
    assert worst < 1e-4


def test_orbit_shape_does_not_drift(ten_orbits):
    """The default orbit is an ellipse: each orbit's closest and farthest points must stay put."""
    rel = [vec(s["Body2"]["position"]) - vec(s["Body1"]["position"]) for s in ten_orbits]
    angle = np.unwrap([np.arctan2(r[1], r[0]) for r in rel])
    orbit = (angle // (2 * np.pi)).astype(int)
    seps = np.array([separation(s) for s in ten_orbits])
    full_orbits = range(orbit.min(), orbit.max())  # drop the trailing partial orbit
    assert len(full_orbits) >= 10
    apo = np.array([seps[orbit == k].max() for k in full_orbits])
    peri = np.array([seps[orbit == k].min() for k in full_orbits])
    assert np.ptp(apo) / apo.mean() < 1e-3
    assert np.ptp(peri) / peri.mean() < 1e-3


def test_bodies_advance_in_lockstep(ten_orbits):
    for snap in ten_orbits:
        assert snap["Body1"]["time"] == snap["Body2"]["time"]


def test_timestep_is_a_fraction_of_the_free_fall_time():
    a = {"x": 0.0, "y": 0.0, "z": 0.0}
    b = {"x": 4.0, "y": 0.0, "z": 0.0}
    dt = timestep_manager(a, 1.0, {"position": b, "mass": 3.0})
    assert dt == pytest.approx(ETA * np.sqrt(4.0**3 / 4.0))
    # symmetric, so bodies stay in lockstep
    assert dt == timestep_manager(b, 3.0, {"position": a, "mass": 1.0})
    closer = timestep_manager(a, 1.0, {"position": {"x": 1.0, "y": 0.0, "z": 0.0}, "mass": 3.0})
    assert closer < dt


def test_timestep_adapts_during_a_run(ten_orbits):
    steps = np.diff([snap["Body1"]["time"] for snap in ten_orbits])
    assert steps.max() < 100  # the original fixed step
    assert steps.max() / steps.min() > 1.05  # it varies around the elliptical orbit


def test_close_encounter_with_steps_below_old_epsilon():
    """Steps far below 0.001 used to read stale snapshots via the `t - 0.001` lookup.

    A tight circular orbit (separation 0.01, each body at ±sqrt(M/r)/2) keeps dt ≈ 1.4e-5.
    """
    speed = np.sqrt(2.0 / 0.01) / 2
    close_pair = {
        "Body1": {
            "position": {"x": 0.0, "y": 0.0, "z": 0.0},
            "velocity": {"x": 0.0, "y": -speed, "z": 0.0},
            "mass": 1.0,
        },
        "Body2": {
            "position": {"x": 0.01, "y": 0.0, "z": 0.0},
            "velocity": {"x": 0.0, "y": speed, "z": 0.0},
            "mass": 1.0,
        },
    }
    snapshots = run(close_pair, iterations=200)
    assert np.diff([s["Body1"]["time"] for s in snapshots]).max() < 1e-3
    p0 = momentum(snapshots[0])
    assert max(np.linalg.norm(momentum(s) - p0) for s in snapshots) < 1e-9
    for snap in snapshots:
        assert snap["Body1"]["time"] == snap["Body2"]["time"]


def test_runs_are_byte_identical_across_processes():
    """Same input, same bytes: across fresh interpreters with different hash seeds."""
    script = (
        "import json, sys; from modsim import DEFAULT_SCENARIO, initial_state; "
        "from simulator import Simulator; from store import QRangeStore; "
        "s = QRangeStore(); Simulator(s, initial_state(DEFAULT_SCENARIO)).simulate(300); "
        "sys.stdout.write(json.dumps(s.store))"
    )
    digests = set()
    for seed in ("0", "1", "12345"):
        out = subprocess.run(
            [sys.executable, "-c", script],
            cwd=APP_DIR,
            env={**os.environ, "PYTHONHASHSEED": seed},
            capture_output=True,
            text=True,
            check=True,
        ).stdout
        digests.add(hashlib.sha256(out.encode()).hexdigest())
    assert len(digests) == 1


# --- N bodies -------------------------------------------------------------------------------------


def ring(n_planets: int) -> dict:
    """A heavy central body with `n_planets` light bodies on circular orbits at radii 1, 2, 3…"""
    scenario = {"Sun": {"position": v3(0, 0), "velocity": v3(0, 0), "mass": 1.0}}
    for i in range(n_planets):
        r, angle = i + 1.0, 2.0 * i  # spread around the orbit so planets don't line up
        speed = np.sqrt(1.0 / r)
        scenario[f"P{i}"] = {
            "position": v3(r * np.cos(angle), r * np.sin(angle)),
            "velocity": v3(-speed * np.sin(angle), speed * np.cos(angle)),
            "mass": 1e-3,
        }
    return scenario


def v3(x: float, y: float, z: float = 0.0) -> dict:
    return {"x": float(x), "y": float(y), "z": float(z)}


@pytest.fixture(scope="module")
def figure_eight() -> list[dict]:
    # ~700 adaptive steps per period; run a little past one period.
    return run(FIGURE_EIGHT, iterations=1200)


def test_figure_eight_returns_to_its_starting_shape_after_one_period(figure_eight):
    """The three-body figure-8 is periodic: after one period every body is back where it began."""
    at_period = min(figure_eight, key=lambda s: abs(s["A"]["time"] - FIGURE_EIGHT_PERIOD))
    assert at_period["A"]["time"] == pytest.approx(FIGURE_EIGHT_PERIOD, abs=0.02)
    for agent in FIGURE_EIGHT:
        start, end = vec(figure_eight[0][agent]["position"]), vec(at_period[agent]["position"])
        assert np.linalg.norm(end - start) < 0.05, agent


def test_energy_is_conserved_for_three_bodies(figure_eight):
    assert max_energy_error(figure_eight) < 1e-4


def test_energy_and_momentum_are_conserved_for_eight_bodies():
    snapshots = run(ring(7), iterations=1500)
    assert max_energy_error(snapshots) < 1e-4
    p0 = momentum(snapshots[0])
    assert max(np.linalg.norm(momentum(s) - p0) for s in snapshots) < 1e-9


def test_n_bodies_advance_in_lockstep():
    snapshots = run(ring(7), iterations=200)
    assert len(snapshots) == 201  # every round complete: no body fell behind
    for snap in snapshots:
        assert len({s["time"] for s in snap.values()}) == 1


def test_a_single_body_coasts_in_a_straight_line():
    lone = {"Probe": {"position": v3(1, 2), "velocity": v3(0.5, -0.25), "mass": 1.0}}
    end = run(lone, iterations=3)[-1]["Probe"]
    assert vec(end["velocity"]) == pytest.approx([0.5, -0.25, 0.0])
    assert vec(end["position"]) == pytest.approx(
        [1 + 0.5 * end["time"], 2 - 0.25 * end["time"], 0.0]
    )
