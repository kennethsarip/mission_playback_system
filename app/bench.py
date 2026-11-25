"""Simulator benchmark: the source of the build/step numbers in CLAUDE.md §11.

    cd app && uv run --no-project --python 3.12 python bench.py build 2 8 32
    cd app && uv run --no-project --python 3.12 python bench.py step 2 8 32 --iterations 500

`build` times `Simulator(...)` construction (query parsing); `step` times `simulate()` and reports
the cost of one body-step (one agent advancing one step). Each value is the best of `--repeat`
runs, so background noise inflates it less. Scenarios are deterministic: a central mass with
the other bodies on circular orbits around it, a ring of planets.
"""

import argparse
import logging
import time
from collections.abc import Callable
from math import cos, pi, sin, sqrt

from modsim import initial_state
from simulator import Simulator
from store import QRangeStore

log = logging.getLogger("bench")

PLANET_MASS = 1e-6


def ring_scenario(bodies: int) -> dict[str, dict]:
    """A central unit mass plus `bodies - 1` light planets on circular orbits at radii 10, 15, …"""
    agents = {
        "Sun": {
            "position": {"x": 0.0, "y": 0.0, "z": 0.0},
            "velocity": {"x": 0.0, "y": 0.0, "z": 0.0},
            "mass": 1.0,
        }
    }
    for k in range(1, bodies):
        r = 5.0 + 5.0 * k
        angle = 2 * pi * k / bodies
        speed = sqrt(1.0 / r)
        agents[f"P{k}"] = {
            "position": {"x": r * cos(angle), "y": r * sin(angle), "z": 0.0},
            "velocity": {"x": -speed * sin(angle), "y": speed * cos(angle), "z": 0.0},
            "mass": PLANET_MASS,
        }
    return agents


def best_of(
    repeat: int, fn: Callable[[], object], setup: Callable[[], object] = lambda: None
) -> float:
    """Best wall time of `fn(setup())` over `repeat` runs; `setup` is not timed."""
    times = []
    for _ in range(repeat):
        arg = setup()
        start = time.perf_counter()
        fn(arg)
        times.append(time.perf_counter() - start)
    return min(times)


def bench_build(bodies: int, repeat: int) -> str:
    init = initial_state(ring_scenario(bodies))
    seconds = best_of(repeat, lambda _: Simulator(QRangeStore(), init))
    return f"build {bodies:>2} bodies: {seconds * 1e3:8.1f} ms"


def bench_step(bodies: int, repeat: int, iterations: int) -> str:
    init = initial_state(ring_scenario(bodies))
    seconds = best_of(
        repeat,
        lambda sim: sim.simulate(iterations),
        setup=lambda: Simulator(QRangeStore(), init, keep_history=False),
    )
    per_body_step = seconds / (iterations * bodies)
    return (
        f"step  {bodies:>2} bodies × {iterations} iterations: {seconds:7.3f} s"
        f"  ({per_body_step * 1e6:6.1f} µs per body-step)"
    )


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("what", choices=["build", "step"])
    parser.add_argument("bodies", type=int, nargs="+")
    parser.add_argument("--iterations", type=int, default=500)
    parser.add_argument("--repeat", type=int, default=3)
    args = parser.parse_args()
    for n in args.bodies:
        if args.what == "build":
            log.info(bench_build(n, args.repeat))
        else:
            log.info(bench_step(n, args.repeat, args.iterations))


if __name__ == "__main__":
    main()
