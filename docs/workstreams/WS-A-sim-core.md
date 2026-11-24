# WS-A — Sim Core (light): correctness + targeted performance

> Status: ☐ todo · ◐ in progress · ✅ done. Update it in the same commit as the task.

**Goal:** make the physics correct and deterministic, then fix the two hot spots, so live playback shows real orbits
and scales to N agents and long runs. **Languages:** Python (numpy), a little Rust.
**Skills shown:** numerical methods, data structures, determinism, profiling-driven optimization.
**Owns:** `app/simulator.py`, `app/modsim.py`, `app/store.py`, `queries/**`, `app/tests/test_sim*.py`, `app/tests/test_store.py`.

## Depends on
Nothing. WS-A can start and finish independently.

## Provides (other workstreams rely on these; don't change them without a Handoff note)
| ID | Interface | Used by |
|---|---|---|
| A4 | `modsim.DEFAULT_SCENARIO`: a single source of default agents (Body2 mass 0.0123) | B9 `/presets`, D2 form |
| A7 | `Simulator(store, init)` accepts **N** agents with no hand-written per-agent state managers | B4 worker, D2 builder |
| A8 | `Simulator.simulate(iterations, on_frame: Callable[[float, float, dict], None] \| None = None)`, called once per committed frame, in order | B5 frame streaming |
| A9 | `run_stats(frames) -> {"energy_drift_rel": float, "closest_approach": {...}}`, a pure function | B12 |
| P1/P2 | Faster store and faster build | C6 before/after profiles |

## Starting point (as cloned, measured 2026-11-24)
| Defect | Evidence |
|---|---|
| Body1 velocity is bound to `identity`, so it ignores gravity (tutorial bug, `app/query_tutorial.md`) | Body1 moves in a straight line, y 0 → −74.85 |
| `timestep_manager` always returns `100`. The `0.01` set in `app.py` is never used | The only step size is 100: ~29 steps per orbit |
| Semi-implicit Euler at dt=100 | Body2 orbit radius swings 0.98–142 (should be ~60) |
| Body2 mass: form `0.0123` vs backend `0.123` | Two sources of truth |
| `simulate()` reads at `t - 0.001` (magic epsilon) | Cross-agent snapshot reads are ambiguous |
| Grammar regex `[a-zA-z0-9]` (`A-z` also matches `` [\]^_` ``) | `queries/src/grammar.lalrpop` |
| `QRangeStore.__getitem__` scans every record | 500 it 0.03 s · 2000 it 0.31 s · 5000 it **1.78 s** (quadratic) |
| `parse_query` spawns a subprocess per query | Build 0.195 s for 10 queries, grows with N |
| `doctest.testmod()` runs on import of `store` | Side effect on import |

## Tasks
| Phase | ID | Task | Acceptance criteria | Status |
|---|---|---|---|---|
| 1 | A0 | Move `doctest.testmod()` behind `if __name__ == "__main__"` | Importing `store` runs nothing | ☐ |
| 1 | A1 | Bind Body1 velocity to `propagate_velocity` | Both bodies accelerate. Total momentum drift < 1e-9 relative | ☐ |
| 1 | A2 | Adaptive timestep `dt = η·min(|r_ij| / |v_ij|)` clamped to `[dt_min, dt_max]`. Initial dt honoured | No dt = 100 on the default scenario. Steps per orbit documented | ☐ |
| 1 | A3 | Velocity Verlet (kick-drift-kick) inside the existing state-manager/query structure | Body2 radius within ±2 % over 10 orbits. Energy drift < 1e-3 | ☐ |
| 1 | A4 | `DEFAULT_SCENARIO` as the single source of defaults | Mass 0.0123. B and D import or serve it | ☐ |
| 1 | A5 | Replace `t - 0.001` with "latest completed frame per agent at or before t" | Seeded run is byte-identical across 3 executions | ☐ |
| 1 | A6 | Grammar regex fix | Rust test: `agent!(Body_1)` is rejected | ☐ |
| 2 | P1 | Indexed `QRangeStore` (sorted + bisect, or per-agent series), same interface, doctests kept | 5000 iterations ≥ 10× faster than baseline. 2000 → 5000 ≤ 3× time | ☐ |
| 2 | P2 | Parse each unique query once, in one batched subprocess call. Cache in-process. Binary path from env | Build time independent of N | ☐ |
| 2 | A7 | Generate each agent's state managers from a `body` template. Gravity sums over all other agents | 3-body figure-8 runs. Energy drift test passes for N=3 and N=8 | ☐ |
| 2 | A8 | `on_frame` callback in `simulate()` | Callback order and count tested | ☐ |
| 3 | A9 | `run_stats()` | Unit-tested on an analytic 2-body case | ☐ |

## Evidence (append rows; every claim in the README must point here)
Baseline command (from `app/`, after `cargo build --release` in `queries/`):
```sh
uv run --python 3.12 --with numpy python -c "import time;from modsim import data;from simulator import Simulator;from store import QRangeStore
for n in (500,2000,5000):
  s=QRangeStore();sim=Simulator(s,data);t=time.time();sim.simulate(n);print(n,round(time.time()-t,2))"
```
| Date | Commit | Metric | Value |
|---|---|---|---|
| 2026-11-24 | `e221a6f` (upstream) | simulate 500 / 2000 / 5000 iterations | 0.03 / 0.31 / 1.78 s |
| 2026-11-24 | `e221a6f` | build (10 queries) | 0.195 s |
| 2026-11-24 | `e221a6f` | Body2 orbit radius min / max | 0.98 / 142.0 |

## Handoffs
—

## Do not
Rewrite the fixpoint scheduler, change the query AST JSON shape, add PyO3, or assert exact trajectories in tests.
