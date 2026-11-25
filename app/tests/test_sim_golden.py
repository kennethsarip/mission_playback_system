"""Golden output: the simulator's frames, bit for bit, for every preset and an 8-body ring.

Engine refactors (M6.7–M6.9) must not change a single bit of the results. A hash of the exact
float values (repr round-trips exactly) catches any change in what is computed or in what order.
If a change is *meant* to alter the numbers, it has to say so and update these hashes.
"""

import hashlib

import pytest

from bench import ring_scenario
from modsim import initial_state
from presets import PRESETS
from simulator import Simulator
from store import QRangeStore

ITERATIONS = 300

SCENARIOS = {p["id"]: p["scenario"]["agents"] for p in PRESETS} | {"ring-8": ring_scenario(8)}

GOLDEN = {
    "earth-moon": "f612394bc5c7593c20d2393b00ad9b58b3263ba15102d4f0145c25ea5fe46cd8",
    "figure-eight": "c81ab45a9573a73f210937612e865f18830f4f21c04075afb5664b61e886bf6e",
    "inner-solar-system": "deb373e75d34d7404ae086e291fc04b406e0feccf4fb6ea4578d60ff01d75a68",
    "ring-8": "8aa06e0000bfe4ba03abfde51bf16ca836a6c1621e9b715ed1106d0b1d28e1b7",
}


def frames_digest(agents: dict) -> str:
    frames: list[tuple] = []
    sim = Simulator(QRangeStore(), initial_state(agents), keep_history=False)
    sim.simulate(ITERATIONS, on_frame=lambda *frame: frames.append(frame))
    return hashlib.sha256(repr(frames).encode()).hexdigest()


@pytest.mark.parametrize("name", SCENARIOS)
def test_frames_are_bit_identical_to_the_recorded_run(name):
    assert frames_digest(SCENARIOS[name]) == GOLDEN[name]
