#!/usr/bin/env python3

"""
NOTE: Test the simulator locally. First build the `queries` binary with
`cargo build --release` and then run this script.
"""

from modsim import DEFAULT_SCENARIO, initial_state
from simulator import Simulator
from store import QRangeStore

store = QRangeStore()
sim = Simulator(store, initial_state(DEFAULT_SCENARIO))
sim.simulate()
print(f"{len(store)=}")
