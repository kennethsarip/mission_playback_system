"""Earth and Moon x–y paths over ~17 orbits, original simulator vs current, as CSVs for the write-up.

Run from the repo root (the parser must be built: `make parser`):
    uv run --no-project --python 3.12 --with numpy python writeup/figures/trajectory_data.py

The original code (commit e221a6f) is extracted with `git archive` into a temporary folder and run
there, since it imports its own `simulator`/`store`/`modsim` and finds the parser at the relative
path `../queries/target/release/`. It runs its own defaults: 500 steps of dt = 100, Moon mass
0.123. The current code runs DEFAULT_SCENARIO (Moon mass 0.0123) for 5,000 adaptive steps over
about the same span (t ≈ 50,000). Each CSV row is one moment both bodies share:
t, Earth x/y, Moon x/y. The log line per run gives the numbers the write-up and README quote.
"""

import csv
import io
import json
import logging
import math
import os
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(__file__).resolve().parent
PARSER = Path(
    os.environ.get("QUERY_PARSER_BIN")
    or ROOT / "queries" / "target" / "release" / "sedaro-nano-queries"
)
ORIGINAL_REF = "e221a6f"
MAX_POINTS = 600

Row = tuple[float, float, float, float, float]  # t, earth x, earth y, moon x, moon y

log = logging.getLogger("trajectory_data")

# Runs inside the extracted original app/ folder; prints every committed step as JSON lines.
ORIGINAL_SNIPPET = """
import json
from modsim import data
from simulator import Simulator
from store import QRangeStore
store = QRangeStore()
Simulator(store=store, init=data).simulate(500)
for low, _high, value in store.store:
    if low >= 0:
        print(json.dumps(value))
"""


class Pairing:
    """Collects rows at the moments when both bodies' latest states share a time."""

    def __init__(self) -> None:
        self.latest: dict = {}
        self.rows: list[Row] = []

    def add(self, state: dict) -> None:
        self.latest.update(state)
        earth, moon = self.latest.get("Body1"), self.latest.get("Body2")
        if earth and moon and earth["time"] == moon["time"]:
            e, m = earth["position"], moon["position"]
            self.rows.append((earth["time"], e["x"], e["y"], m["x"], m["y"]))


def thin(rows: list[Row], limit: int = MAX_POINTS) -> list[Row]:
    """Every k-th row so at most about `limit` remain, always keeping the first and last."""
    step = max(1, math.ceil(len(rows) / limit))
    kept = rows[::step]
    if kept[-1] != rows[-1]:
        kept.append(rows[-1])
    return kept


def original_rows() -> list[Row]:
    archive = subprocess.run(
        ["git", "archive", "--format=tar", ORIGINAL_REF, "app"],
        cwd=ROOT,
        capture_output=True,
        check=True,
    ).stdout
    with tempfile.TemporaryDirectory() as tmp:
        with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
            tar.extractall(tmp, filter="data")
        release = Path(tmp) / "queries" / "target" / "release"
        release.mkdir(parents=True)
        (release / "sedaro-nano-queries").symlink_to(PARSER)
        out = subprocess.run(
            [sys.executable, "-c", ORIGINAL_SNIPPET],
            cwd=Path(tmp) / "app",
            capture_output=True,
            text=True,
            check=True,
        ).stdout
    pairing = Pairing()
    for line in out.splitlines():
        pairing.add(json.loads(line))
    return pairing.rows


def current_rows() -> list[Row]:
    sys.path.insert(0, str(ROOT / "app"))
    from modsim import DEFAULT_SCENARIO, initial_state
    from simulator import Simulator
    from store import QRangeStore

    pairing = Pairing()
    sim = Simulator(QRangeStore(), initial_state(DEFAULT_SCENARIO), keep_history=False)
    sim.simulate(5000, on_frame=lambda _t0, _t1, state: pairing.add(state))
    return pairing.rows


def write(name: str, rows: list[Row]) -> None:
    with (OUT / name).open("w", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["t", "earth_x", "earth_y", "moon_x", "moon_y"])
        writer.writerows(thin(rows))
    _, ex0, ey0, _, _ = rows[0]
    earth_drift = max(math.hypot(ex - ex0, ey - ey0) for _, ex, ey, _, _ in rows)
    seps = [math.hypot(mx - ex, my - ey) for _, ex, ey, mx, my in rows]
    log.info(
        "%s: %d moments, t 0–%.0f · Earth moves at most %.2f from its start, ends at (%.2f, %.2f)"
        " · Earth–Moon separation %.2f–%.2f",
        name,
        len(rows),
        rows[-1][0],
        earth_drift,
        rows[-1][1],
        rows[-1][2],
        min(seps),
        max(seps),
    )


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    if not PARSER.exists():
        raise SystemExit(f"{PARSER} not found: build the parser first (make parser)")
    write("trajectory-before.csv", original_rows())
    write("trajectory-after.csv", current_rows())


if __name__ == "__main__":
    main()
