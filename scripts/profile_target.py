"""The workload `make profile` records: one simulation, against the original code or today's.

    python profile_target.py <iterations> [bodies]

Run from an app/ directory (scripts/profile.sh mounts one at /app). Two bodies is the Earth-Moon
default; more bodies use bench.py's ring scenario, which only today's code supports.
"""

import sys

from simulator import Simulator
from store import QRangeStore


def initial(bodies: int) -> dict:
    try:
        from modsim import DEFAULT_SCENARIO, initial_state
    except ImportError:  # e221a6f: the two bodies are hardcoded in modsim.data
        if bodies != 2:
            raise SystemExit("the original code only simulates its two hardcoded bodies") from None
        from modsim import data

        return data
    if bodies == 2:
        return initial_state(DEFAULT_SCENARIO)
    from bench import ring_scenario

    return initial_state(ring_scenario(bodies))


def main() -> None:
    iterations = int(sys.argv[1])
    bodies = int(sys.argv[2]) if len(sys.argv) > 2 else 2
    Simulator(QRangeStore(), initial(bodies)).simulate(iterations)


if __name__ == "__main__":
    main()
