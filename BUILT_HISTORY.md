# Built history

Completed milestones, newest first. When a milestone merges to `main`, its section moves here from `CLAUDE.md` §10,
together with its evidence rows from §11. Each entry records what was built, why, how it was verified, and anything
surprising along the way. The remaining plan lives in [`CLAUDE.md`](CLAUDE.md).

Dependency updates (Dependabot or manual) are logged separately at the end, in
[Dependency updates](#dependency-updates).

---

## M2 — Correct physics
**Merged:** 2026-11-24 · **PR:** [#10](https://github.com/kennethsarip/sedaro-nano/pull/10) · **Branch:** `m2-correct-physics`

**In plain terms:** the simulation ran, but its answers were wrong. One body ignored the other's gravity, the clock
jumped 100 time units per step, and energy (which physics says must stay constant) drifted 8.7 % over 17 orbits.
M2 made the physics right and repeatable, and proved it with tests that check conservation laws.

### What was built
| ID | What was done | Result |
|---|---|---|
| M2.1 | Body1's velocity was bound to `identity`. Both bodies now get the same state managers from one template, `body_state_managers(other)`, so each feels the other's gravity | Earth wobbles in response to the Moon. Total momentum conserved to < 1e-9 |
| M2.2 | Adaptive timestep `dt = 0.02 · √(r³ / (G·M))`, a fraction of the free-fall time, about 314 steps per circular orbit. It replaces the constant 100. We chose it over the planned distance/speed rule because it can't blow up when the relative speed is ~0, and it's symmetric, so both bodies compute the identical dt and stay in lockstep | dt now 9.5–10.8 along the orbit (was always 100) |
| M2.3 | **Drift-kick-drift leapfrog**, a second-order symplectic integrator. Textbook Velocity Verlet needs the other body's *new* position mid-step, which the one-snapshot-per-step design can't give. In DKD, every body computes everyone's half-step position from the shared snapshot. Also fixed a hidden bug: position/velocity advanced by the *previous* step's dt while the clock used the *current* one | Energy error over ~17 orbits: 8.7 % → 0.00087 % |
| M2.4 | `DEFAULT_SCENARIO` is the single definition of the defaults. Body2's mass is 0.0123, the real Moon/Earth ratio: only that value gives ~zero total momentum, so 0.123 was the typo. The form already used 0.0123. `initial_state()` replaces the hardcoded `time`/`timeStep` in `app.py` | One definition. Form and backend agree |
| M2.5 | `QRangeStore.before(t)` returns ranges with `low < t ≤ high`, the exact limit of `store[t − ε]`. The simulator uses it instead of reading at `t − 0.001`, which returned stale states once steps got below 0.001 | Test with dt ≈ 1.4e-5 passes (it fails on the old read). Output byte-identical across processes |
| M2.6 | Grammar `[a-zA-z0-9]` → `[a-zA-Z0-9]`. `A-z` spans ASCII 65–122, which also includes `[ \ ] ^ _` and the backtick | `agent!(Body_1)` now rejected. The test fails on the old grammar |

### Found along the way
- **The "±2 % radius" acceptance criterion was wrong.** The default Moon orbit is genuinely *elliptical*: its starting
  speed 0.13 is above the circular 0.1288, so the separation naturally swings 61.07–66.59 even with a near-perfect
  integrator. The test now checks the orbit's shape stays the same orbit after orbit (closest/farthest points within
  0.1 %), which is what actually detects numerical error.
- **Prototyped before committing:** at the same step count, DKD leapfrog has ~170× lower energy error than the existing
  integrator (8.7e-6 vs 1.5e-3).
- **Accuracy costs steps:** covering the same 17 orbits now takes 5,000 steps instead of 500. Because the store lookup
  is still quadratic, that's 1.88 s instead of 0.03 s. M4.2 fixes the store.
- **Baseline correction:** the original build makes 20 parser calls, not 10. The 0.195 s baseline was a cold start:
  warm, the build takes ~0.08 s before and ~0.07 s after.
- **Both new tests were proven against the old code:** the close-encounter test and the grammar test each fail when the
  fix is reverted.

### Commits
`46ef184` fix(sim): mutual gravity, leapfrog integrator, adaptive timestep · `f883541` fix(sim): exact snapshot reads +
physics invariant tests · `ce8e7e1` fix(queries): identifiers letters and digits only · (+ docs: move M2 into this file)

### Evidence
Measured from `app/` with `uv run --python 3.12 --with numpy`, running `Simulator(QRangeStore(), initial_state(DEFAULT_SCENARIO)).simulate(n)`.

| Date | Metric | Before (`main`, original physics) | After |
|---|---|---|---|
| 2026-11-24 | Max energy error over ~17 orbits (t ≈ 50,000) | 8.7 % (500 steps of dt 100) | **8.7e-6** (5,000 adaptive steps) |
| 2026-11-24 | Earth–Moon separation over 17 orbits | 0.98–142 (Body1 fixed, orbit flung apart) | **61.07–66.59** (stable ellipse) |
| 2026-11-24 | Step size | always 100 | 9.49–10.80 |
| 2026-11-24 | Total momentum drift (relative) | Body1 ignored gravity | < 1e-9 (test) |
| 2026-11-24 | simulate 500 / 2000 / 5000 steps | 0.03 / 0.31 / 1.78 s | 0.04 / 0.39 / 1.88 s (same quadratic store, M4.2) |
| 2026-11-24 | Build (warm, 5 runs) | 0.08–0.10 s, 20 parser calls | 0.06–0.08 s, 20 parser calls |
| 2026-11-24 | Tests | 4 pytest, 1 cargo | **14 pytest, 2 cargo** |

**How to re-verify:** `make test` (look for `test_sim_physics.py`), or check out `main` and run the snippet above.

---

## M1 — Safety net
**Merged:** 2026-11-24 · **PR:** [#1](https://github.com/kennethsarip/sedaro-nano/pull/1) · **Branch:** `m1-safety-net`

**In plain terms:** before building features, set up checks that run automatically on every change, and fix the
known security problems in the project's dependencies, so later milestones can't silently break things.

### What was built
| ID | What was done | Result |
|---|---|---|
| M1.1 | `Makefile` as the single entry point: `lint`, `test`, `audit`, `check` (= lint + test + audit), `fmt`, `build`, `up`, `down`. Python runs through `uv` pinned to 3.12 to match the container, so no virtualenv setup is needed | `make check` green locally in 22 s |
| M1.2 | Linters and formatters: ruff (`app/pyproject.toml`), `cargo fmt` + `clippy -D warnings`, eslint + typescript-eslint (`web/eslint.config.js`). Existing Python reformatted in a separate `style:` commit | `make lint` clean |
| M1.3 | Tests: pytest in `app/tests/` (store doctests run via pytest and no longer execute on import), smoke tests for the legacy `/simulation` API, vitest + Testing Library with a form render test, plus the existing Rust parser test | 4 pytest · 1 cargo · 1 vitest |
| M1.4 | GitHub Actions `ci.yml`: parallel jobs for Rust, Python, web, dependency audit and Docker build, on every PR and push to `main`. Superseded runs are cancelled | All 5 jobs green; 2 min 25 s end to end |
| M1.5 | Audit job (`pip-audit`, `npm audit --audit-level=high`, `cargo audit`) and `.github/dependabot.yml` (weekly grouped updates for pip, npm, cargo, Docker, Actions) | Fails the build on high/critical findings |
| M1.6 | Fixed every known vulnerability: `npm audit fix`, then the major upgrades it couldn't do (Vite 5→7, React Router 6→7, Vitest 4), Plotly 2→4 via audit fix, flask-cors 5→6, keccak 0.1.5→0.1.6 | 0 vulnerabilities in all three ecosystems |

### Found along the way
- **Real bug:** `GET /simulation` served its JSON with a `text/html` content type. The browser only worked because it
  called `.json()` regardless. Fixed and covered by a test.
- **Plotly 3+ dropped string titles**, so the chart and axis titles would have silently disappeared after the upgrade.
  Switched to `{ text: … }`.
- **Vitest 3 pulled in a critical `tinypool` vulnerability**, so it went straight to Vitest 4.1.12.
- **Docker reused stale `node_modules`** after the upgrade: the web container keeps them in an anonymous volume.
  `make up` now passes `--renew-anon-volumes`.
- **`gh` targeted Sedaro's repo** when creating the PR, because two remotes are configured. It failed harmlessly. `gh` is
  now pinned to the private repo, and CLAUDE.md requires `--repo` on PR commands.
- **Dead code removed:** an `agentId == "time"` check in `App.tsx` that could never be true.

### Commits
`12c1e6a` style(app): format existing Python with ruff · `2cf72d2` build: Makefile, ruff/pytest setup, backend smoke
tests · `88afd90` build(web): eslint/vitest, clear all npm vulnerabilities · `d37d875` fix(deps): flask-cors 6.0, keccak
0.1.6 · `a639f61` ci: GitHub Actions + Dependabot · `51cbe41` docs: M1 progress · `ff813e5` docs: pin gh to the private
repo · `3ad247c` docs: explicit Do NOT rules + general engineering rules · (+ docs: move M0/M1 into this file)

### Evidence
| Date | Metric | Command | Value |
|---|---|---|---|
| 2026-11-24 | npm vulnerabilities | `cd web && npm audit` | **0** (was 24: 2 critical, 14 high, 6 moderate, 2 low) |
| 2026-11-24 | Python vulnerabilities | `make audit` (pip-audit) | **0** (was 3, all flask-cors 5.0.1) |
| 2026-11-24 | Rust advisories | `make audit` (cargo audit) | **0** (was 1 warning: keccak 0.1.5 unsound + yanked) |
| 2026-11-24 | Full local check | `time make check` | green in 22 s |
| 2026-11-24 | CI run (PR #1) | GitHub Actions run 45495734993 | all jobs green; 2 min 25 s; slowest job Docker build 2 min 20 s |
| 2026-11-24 | Upgraded stack in Docker | `make up`; `POST /simulation`; open `:3030` | Vite 7.3.8, flask-cors 6.0.5; 200; JSON content type; CORS ok |

**How to re-verify:** `make check` locally; the Checks tab on PR #1.

---

## M0 — Foundation
**Merged:** 2026-11-24 · **Commits:** `025101c`, `0359f02` (direct to `main`, before CI existed)

**In plain terms:** cloned Sedaro's repo into a private GitHub repo, made it configurable enough to run several copies
side by side, measured how the original behaves, and wrote the build plan.

### What was built
- **Private repo:** `kennethsarip/sedaro-nano` is `origin`. Sedaro's repo is a fetch-only `upstream`, with push disabled.
  A GitHub fork wasn't possible, because forks of public repos can't be private.
- **Env-driven config:** ports, CORS origins (whitespace-trimmed) and the frontend's API URL come from `.env`
  (`.env.example`). Fixed `container_name`s were removed, and `web/src/config.ts` holds `API_URL`.
- **`scripts/worktree.sh`:** creates a second worktree with its own ports and compose project, for parallel milestones.
- **Docs:** `CLAUDE.md` (build guide + plan) and a reviewer-facing `README.md`. An early four-workstream split was
  replaced by sequential milestones, because the cross-workstream dependencies were hard to follow.

### Evidence (baseline of the original code, commit `e221a6f`)
The rows used as "before" numbers in later milestones stay in CLAUDE.md §11. The setup check is here:

| Date | Metric | Command | Value |
|---|---|---|---|
| 2026-11-24 | Stack smoke test after env changes | `docker compose up`; `POST /simulation` | 200 in 0.11 s, 1001 frames; CORS header correct |

---

## Dependency updates
Newest first. Each row is a merged dependency PR, with every check green, Docker build included (CLAUDE.md §12).

| Merged | PR | Change | Notes |
|---|---|---|---|
| 2026-11-24 | [#7](https://github.com/kennethsarip/sedaro-nano/pull/7) | Rust crates: lalrpop / lalrpop-util 0.22 → 0.23.2 (+ transitive) | **First run failed the Docker build**: a new transitive crate (`crypto-common` 0.2) uses Rust's 2024 edition, which needs Rust ≥ 1.85, while the image was still `rust:1.84`. The Rust CI job passed because it uses the latest toolchain. It went green after #3 was merged and the branch updated from `main`. M2's grammar tests pass on 0.23 |
| 2026-11-24 | [#3](https://github.com/kennethsarip/sedaro-nano/pull/3) | Docker builder image `rust:1.84` → `rust:1.99` (`app/Dockerfile`) | Prerequisite for #7. Rule since: the image must stay ≥ 1.85 |
| 2026-11-24 | [#6](https://github.com/kennethsarip/sedaro-nano/pull/6) | `actions/setup-node` 4 → 7 | CI only |
| 2026-11-24 | [#4](https://github.com/kennethsarip/sedaro-nano/pull/4) | `astral-sh/setup-uv` 6 → 7 | CI only |
| 2026-11-24 | [#2](https://github.com/kennethsarip/sedaro-nano/pull/2) | `actions/checkout` 4 → 7 | CI only |
| 2026-11-24 | [#8](https://github.com/kennethsarip/sedaro-nano/pull/8) | Python: flask 3.0 → 3.1, Flask-SQLAlchemy 3.0 → 3.1, numpy 2.1 → 2.5.5; dev: pytest 8.3 → 9.2, ruff 0.8 → 0.17, pip-audit 2.9 → 2.10 | All tests and lint pass unchanged |

