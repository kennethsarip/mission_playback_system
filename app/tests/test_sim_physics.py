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
    a, b = snapshot["Body1"], snapshot["Body2"]
    kinetic = sum(0.5 * s["mass"] * vec(s["velocity"]) @ vec(s["velocity"]) for s in (a, b))
    separation = np.linalg.norm(vec(a["position"]) - vec(b["position"]))
    return kinetic - a["mass"] * b["mass"] / separation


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
    dt = timestep_manager(a, 1.0, b, 3.0)
    assert dt == pytest.approx(ETA * np.sqrt(4.0**3 / 4.0))
    assert dt == timestep_manager(b, 3.0, a, 1.0)  # symmetric, so bodies stay in lockstep
    closer = timestep_manager(a, 1.0, {"x": 1.0, "y": 0.0, "z": 0.0}, 3.0)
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
