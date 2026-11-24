# CLAUDE.md — shared rules for every Claude Code session

Claude Code loads this automatically. It holds only what **all** workstreams share. Everything specific to one
workstream (tasks, status, defects, interfaces, evidence) lives in that workstream's brief in `docs/workstreams/`.
`README.md` is for reviewers.

## 1. Purpose
Take-home for **Sedaro**, a modeling & simulation PaaS for aerospace/defense. The repo is their deliberately rough
mock ("Sedaro Nano"): Python sim runtime + Rust query parser + Flask API + React UI. We're graded on role-relevant
skills, product judgment, a challenging scope, production-MR quality, and concise explanation (~6 h guide).
Submission: zip of the code (no `node_modules`/`target`/`__pycache__`/venvs) + run instructions + **video (required)**
+ write-up + tools/AI used.

**Headline feature — Live Mission Playback:** build an N-agent scenario → run it as a background job → watch it
**stream in live** with play/pause/scrub/speed on a shared clock → browse, compare and sweep past runs.
Depth goes to **Data & Jobs (WS-B)** and **Platform (WS-C)**. Frontend (WS-D) is functionality first, polish last.
Sim Core (WS-A) is light.

**Sedaro vocabulary** (use these names): *agent* = a simulation participant (not an AI agent) · *state manager* =
function with `consumed`/`produced` queries · query language ≈ *SedaroQL* · a run's frames = *Series Data* with one
*stream* per agent · playback UI ≈ a *Dashboard* with a *shared clock* · Sedaro's simulator is *deterministic*.

## 2. Workstreams, ownership & dependencies
One Claude Code terminal per workstream, each in its own git worktree, branch and port range. Each one **edits only
the files it owns**. That ownership is what lets the four be built in parallel without merge conflicts.

| WS | Brief | Worktree · branch | Ports web/api/jaeger/pg | Owns (exclusive) |
|---|---|---|---|---|
| **A** Sim Core (light) | `docs/workstreams/WS-A-sim-core.md` | `../sedaro_nano-wt/ws-a` · `ws-a/*` | 3031/8001/16687/5433 | `app/simulator.py`, `app/modsim.py`, `app/store.py`, `queries/**`, `app/tests/test_sim*.py`, `app/tests/test_store.py` |
| **B** Data & Jobs (deep) | `docs/workstreams/WS-B-data-jobs.md` | `../sedaro_nano-wt/ws-b` · `ws-b/*` | 3032/8002/16688/5434 | `app/app.py`, `app/api/**`, `app/db/**`, `app/jobs/**`, `app/worker.py`, `app/migrations/**`, `app/tests/test_api*.py`, `app/tests/test_jobs*.py` |
| **C** Platform (deep) | `docs/workstreams/WS-C-platform.md` | `../sedaro_nano-wt/ws-c` · `ws-c/*` | 3033/8003/16689/5435 | `.github/**`, `Makefile`, `*/Dockerfile`, `.dockerignore`, `infra/**`, `scripts/**`, `app/telemetry.py`, `app/pyproject.toml`, `.env.example` |
| **D** Frontend | `docs/workstreams/WS-D-frontend.md` | `../sedaro_nano-wt/ws-d` · `ws-d/*` | 3034/8004/16690/5436 | `web/**` |
| **main** (integration) | this file | `sedaro_nano/` · `main` | 3030/8000/16686/5432 | `CLAUDE.md`, README shared sections |

Create a worktree with `scripts/worktree.sh <a|b|c|d> <topic>`. It writes the worktree's `.env` with its ports.

**Shared files take turns by phase:**
- `docker-compose.yml` and `app/requirements.txt`: **B** in Phase 1, **C** from Phase 2.
- `app/app.py`: owned by B. C adds exactly one `init_telemetry(app)` line, after B's `create_app` is on `main`.

**Dependency map.** The headline feature crosses all four, so they depend on each other. Each brief's
*Depends on* / *Provides* sections are the contract. Until a dependency is merged to `main`, build against a
**stub or fixture**, then swap to the real code.

```
A ──A8 on_frame hook · A4 default scenario · A9 run_stats──▶ B ──API + SSE (B3, B6, B7, B9, B10)──▶ D
A ──P1/P2 perf fixes (for after-profiles)──▶ C ◀──B2 create_app · B4 worker (for tracing)── B
D ──D0 npm lint/test/build scripts──▶ C ──C1/C3 make check + CI──▶ A, B, D
```

**Phases & merging.** Merge into `main` at the end of **every phase**, never once at the end. Merge in producer
order **A → B → C → D**. After each merge the remaining branches rebase.

| Phase | Goal | Gate |
|---|---|---|
| 0 Foundation ✅ | Env-driven ports/CORS/API URL, briefs, worktree script | on `main` |
| 1 Correct & contract | Physics right · runs persisted as background jobs · CI · typed client + scenario builder | `make check` green; `POST /runs` stores a run |
| 2 Live, fast, observable | SSE playback end-to-end · perf fixes measured · tracing · hardened containers | Live run visible in UI; before/after numbers recorded |
| 3 Scale & polish | Sweeps · history/compare · worker scaling · kind cluster · UI polish | Demo path works |
| 4 Ship | Remove legacy endpoint · README write-up · video · zip | Submitted |

**Cut order if behind:** C9 kind → D8 sweep UI → D7 compare → A9/B12 stats → B8 cancel.

## 3. Session protocol & living docs
- **Start:** `git fetch && git rebase main` → read your brief → check its *Depends on* status → run §5 checks.
- **Each task, in the same commit:** set its Status in your brief (☐ → ◐ → ✅). If reviewers would notice the
  change, update **your own** `<!-- WS-X:readme -->` section of `README.md` (before → after → why). Record any
  numbers you claim in your brief's *Evidence* section, with the exact command.
- **Never edit** another workstream's files or brief, or this file. Put requests under *Handoffs* in your brief.
  The main session applies them.

## 4. Tech stack
Python 3.12 (numpy, Flask 3, SQLAlchemy 2, Pydantic v2, Alembic) · Rust 2021 (LALRPOP 0.22) · Postgres 16 (store **and**
job queue via `SKIP LOCKED`, `LISTEN/NOTIFY`) · SSE · React 18 + Vite 5 + TS 5 + Radix Themes + Plotly ·
OpenTelemetry → Jaeger · GitHub Actions · Docker Compose · Kustomize on kind · `uv` locally (host Python is 3.14: always pin 3.12).
Settled choices, don't revisit: keep Flask (no FastAPI) · SSE (no WebSockets) · no Celery/Redis · no PyO3 · no frontend state library.

## 5. Commands
```sh
cp .env.example .env && docker compose up --build            # web :3030, api :8000 (or the worktree's ports)
cd queries && cargo build --release && cargo test            # parser; build before running the sim locally
cd app && uv run --python 3.12 --with numpy python test.py   # run from app/ (parser path is ../queries/…)
cd web && npm install && npx tsc --noEmit
make check                                                   # (planned, WS-C C1) everything CI runs
```
Don't claim a command passes unless you ran it. Commands marked *planned* don't exist yet.

## 6. How it works
- **Sim build:** `Simulator.__init__` parses each state manager's `consumed`/`produced` query with the Rust binary
  (JSON AST `Base|Prev|Root|Agent|Access|Tuple`) into `sim_graph`.
- **Sim run:** `simulate()` loops agents. `step()` keeps running state managers whose inputs resolve until all
  have produced (a fixpoint; no progress means a deadlock error). Results land in `QRangeStore` as `[t, t_next) → {agentId: state}`.
- **Queries:** `x` = this agent's current-step value · `prev!(x)` = previous step · `agent!(Id)` = other agent's latest
  state · `q.field` = field access · `(a, b,)` = tuple (a 1-tuple needs the trailing comma) · `root!`.
- **Agent state:** `{time, timeStep, position{x,y,z}, velocity{x,y,z}, mass}`. Units are nondimensional with G = 1.
  Agent IDs match `^[A-Za-z][A-Za-z0-9]*$`.
- **Target flow:** `POST /runs` → queued row → a worker claims it → the sim's `on_frame` writes batched frames +
  `NOTIFY` → `GET /runs/{id}/stream` (SSE) replays then tails → the UI's playback clock drives every chart.

## 7. Conventions
- **General:** small commits that keep the app runnable · Conventional Commits (`feat(api):`, `fix(sim):`, `perf(store):`,
  `ci:`) with the *why* in the body · no dead or commented-out code · config from env vars only (`.env.example`).
- **Python:** type hints on new code · ruff (line 100) · `logging`, never `print` · Pydantic only at API boundaries,
  plain dicts in the sim hot path · pytest in `app/tests/`.
- **Tests:** physics tests assert **invariants with tolerances** (energy/momentum drift, determinism), never exact trajectories.
- **TypeScript:** strict, no `any` · all HTTP calls go through `web/src/api/` · base URL from `VITE_API_URL` ·
  hooks for logic, components ≤ ~200 lines · accessible by default.
- **Rust:** `cargo fmt`, `clippy -D warnings`, a test for every grammar change.
- **Git:** `origin` = private `kennethsarip/sedaro-nano`. `upstream` = `sedaro/recruiting` (push disabled, keep it that way).

## 8. Do NOT
- Push to or PR `sedaro/recruiting`, make the repo public, or commit `.env` or secrets.
- Edit files outside your workstream, or save all merging for the end.
- Add new markdown files. Docs live in this file, the 4 briefs, and README only.
- Rewrite the sim engine or replace the query language. Extend and fix it.
- Store a run as one blob, load a whole run into API memory, or poll from the browser on a timer.
- Hardcode hosts, ports or `container_name`. Ship `--debug` or root containers.
- Introduce nondeterminism (unseeded random, wall-clock time in sim logic).
- Polish UI visuals before live playback works end-to-end.

## 9. Definition of done
Builds in Docker · `make check` green (once it exists) · tests for new behavior · brief Status + README section
updated · claims backed by an Evidence row · only owned files touched · commit message explains why.
