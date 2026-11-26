"""Run quality stats, accumulated one frame at a time while a run streams. Pure: no I/O.

- **Energy drift**: |E_end - E0| / |E0|, the total energy (kinetic plus pairwise potential, G = 1)
  of the last complete snapshot against the initial state. The integrator is symplectic, so a
  healthy run stays far below 1e-3; a large value means a close encounter the timestep couldn't
  resolve. If E0 is exactly 0 the relative drift is undefined, and the absolute change is
  reported instead.
- **Closest approach**: the smallest distance between any two bodies over every snapshot, with
  the pair (IDs sorted) and the time. It is sampled at the steps, so it is an upper bound on the
  true minimum between steps; the adaptive timestep keeps steps short near an encounter. A
  single-body run has no pair, so it is None.

A snapshot is a complete round: every agent's latest state at the same time. Agents advance in
lockstep (see modsim.py), so a round completes when the last agent commits its step; pairing
states mid-round would mix two times and report distances that never happened.
"""

from math import sqrt
from typing import Any

Snapshot = dict[str, dict]


def _distance(a: dict, b: dict) -> float:
    p, q = a["position"], b["position"]
    dx, dy, dz = p["x"] - q["x"], p["y"] - q["y"], p["z"] - q["z"]
    return sqrt(dx * dx + dy * dy + dz * dz)


def total_energy(snapshot: Snapshot) -> float:
    """Kinetic energy of every body plus the potential energy of every pair (G = 1)."""
    bodies = list(snapshot.values())
    energy = 0.0
    for i, a in enumerate(bodies):
        v = a["velocity"]
        energy += 0.5 * a["mass"] * (v["x"] * v["x"] + v["y"] * v["y"] + v["z"] * v["z"])
        for b in bodies[i + 1 :]:
            energy -= a["mass"] * b["mass"] / _distance(a, b)
    return energy


def closest_pair(snapshot: Snapshot) -> tuple[str, str, float] | None:
    """The nearest two bodies (IDs sorted) and their distance; None with fewer than two."""
    ids = sorted(snapshot)
    best: tuple[str, str, float] | None = None
    for i, a in enumerate(ids):
        for b in ids[i + 1 :]:
            d = _distance(snapshot[a], snapshot[b])
            if best is None or d < best[2]:
                best = (a, b, d)
    return best


class RunStats:
    """Feed it every committed step with `add`; `result()` is the stats so far, at any point."""

    def __init__(self, initial: Snapshot):
        self._latest: Snapshot = dict(initial)
        self._snapshot: Snapshot = dict(initial)
        self._e0 = total_energy(initial)
        self._closest: dict[str, Any] | None = None
        self._observe(initial)

    def _observe(self, snapshot: Snapshot) -> None:
        pair = closest_pair(snapshot)
        if pair is None:
            return
        a, b, distance = pair
        if self._closest is None or distance < self._closest["distance"]:
            t = snapshot[a]["time"]
            self._closest = {"agents": [a, b], "distance": distance, "t": t}

    def add(self, state: Snapshot) -> None:
        """One committed step: {agent_id: new state}, as `Simulator.simulate` hands it over."""
        self._latest.update(state)
        t = next(iter(state.values()))["time"]
        if all(s["time"] == t for s in self._latest.values()):
            self._snapshot = dict(self._latest)
            self._observe(self._snapshot)

    def result(self) -> dict[str, Any]:
        change = abs(total_energy(self._snapshot) - self._e0)
        drift = change / abs(self._e0) if self._e0 != 0 else change
        return {"energy_drift_rel": float(drift), "closest_approach": self._closest}
