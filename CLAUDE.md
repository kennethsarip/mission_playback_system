# CLAUDE.md — Sedaro Nano build guide

The single source of truth for building this project: what we're building, how it fits together, the full
milestone plan with live status, and the rules. `README.md` is the reviewer-facing summary. There are no other docs.

**Every session:** read §1–§3 → find the current milestone in §10 (first one not ✅) → run the §6 checks before
changing code → after each task, update its Status in §10 (and §11 / README when relevant) **in the same commit**.

---

## 1. Purpose

Take-home for **Sedaro**, a modeling & simulation PaaS for aerospace/defense. This repo is their deliberately rough
mock, "Sedaro Nano": a Python simulation runtime, a Rust query parser, a Flask API and a React UI.

**Graded on:** role-relevant skills · meaningful, product-sensible improvement · something challenging ·
production-MR quality · concise explanation. **Budget:** ~6 h of effort guidance, due 7 days after receipt.
**Submission:** zip of the code (no `node_modules`/`target`/`__pycache__`/venvs) + run instructions +
**video (required)** + write-up (what/why/what next) + tools used, including AI.

**Headline feature — Live Mission Playback.** Build an N-agent scenario → run it as a background job → watch it
**stream into the browser live** with play/pause/scrub/speed on a shared clock → browse, compare and sweep past runs.
**Emphasis:** backend data & jobs and platform get the most depth. The frontend is functionality first, polish last.
The physics gets correctness plus two targeted performance fixes.

**Sedaro vocabulary (use these names):** *agent* = a simulation participant, not an AI agent · *state manager* =
a function with `consumed`/`produced` queries · our query language ≈ *SedaroQL* · a run's frames = *Series Data* with
one *stream* per agent · the playback UI ≈ a *Dashboard* with a *shared clock* · Sedaro's simulator is *deterministic*.

## 2. How it all fits together

**Today:** the browser POSTs two bodies, Flask runs the whole simulation inside the request, saves it as one JSON
string in SQLite, and the browser fetches that blob afterwards. Nothing is visible until the run finishes.

**Target:**
```
 ┌─ Browser (React) ─────────────────────────────────────────────────┐
 │ ① Scenario builder: N agents, positions/velocities/masses         │
 │ ⑥ Playback: one clock drives all plots; play/pause/scrub/speed    │
 └──────┬───────────────────────────────────────────▲────────────────┘
        │ POST /runs                                │ GET /runs/{id}/stream  (Server-Sent Events)
 ┌──────▼─ API (Flask + gunicorn) ──────────────────┴────────────────┐
 │ ② validate (Pydantic) → insert run(status=queued) → 202 at once   │
 │                         ⑤ replay stored frames, then push new ones│
 └──────┬───────────────────────────────────────────▲────────────────┘
        │ runs table = the job queue                │ LISTEN/NOTIFY "run <id> has new frames"
 ┌──────▼─ Postgres ────────────────────────────────┴────────────────┐
 │ runs · frames (one row per agent per step) · sweeps               │
 └──────┬───────────────────────────────────────────▲────────────────┘
        │ ③ worker claims a run (SKIP LOCKED)       │ ④ frames inserted in batches of 100 + NOTIFY
 ┌──────▼─ Worker process(es) ──────────────────────┴────────────────┐
 │ runs the Simulator (Python physics + Rust query parser)           │
 └───────────────────────────────────────────────────────────────────┘
 Around everything: CI on every push · OpenTelemetry traces in Jaeger · hardened containers · kind cluster
```
**Why each layer exists:** the worker tier gets simulations out of the HTTP request (and scales horizontally) ·
frames in rows make runs queryable by time range and streamable · SSE gets data to the browser as it's computed ·
the playback clock lets users control time · tracing and profiles *prove* the speedups instead of asserting them.

## 3. Current state: defects as cloned (measured 2026-11-24, commit `e221a6f`)

| Area | Defect | Evidence | Fixed in |
|---|---|---|---|
| Physics | Body1's velocity is bound to `identity`, so it ignores gravity (tutorial bug, `app/query_tutorial.md`) | Body1 moves in a straight line, y 0 → −74.85 | M2.1 |
| Physics | `timestep_manager` always returns `100`. The `0.01` set in `app.py` is never used | The only step size is 100: ~29 steps per orbit | M2.2 |
| Physics | Semi-implicit Euler at dt=100 | Body2 orbit radius swings 0.98–142 (should stay ~60) | M2.3 |
| Physics | Body2 mass: form `0.0123` vs backend `0.123` | Two sources of truth | M2.4 |
| Physics | `simulate()` reads the universe at `t - 0.001` (magic epsilon) | Snapshot reads across agents are ambiguous | M2.5 |
| Parser | Grammar regex `[a-zA-z0-9]` (`A-z` also matches `` [\]^_` ``) | `queries/src/grammar.lalrpop` | M2.6 |
| Perf | `QRangeStore.__getitem__` scans every record | 500 / 2000 / 5000 iterations: 0.03 / 0.31 / **1.78 s** (quadratic) | M4.2 |
| Perf | `parse_query` spawns one subprocess per query | Build 0.195 s for 10 queries, grows with agent count | M6.3 |
| Backend | Whole run runs inside the request; saved as one JSON string in one SQLite row; only the latest run is retrievable | `app/app.py` | M3, M4 |
| Platform | No CI, no lint, no tests beyond doctests (which run on import); `flask run --debug` as root | `app/Dockerfile`, `app/store.py` | M1, M6 |
| Security | 24 known-vulnerable npm packages (2 critical, 14 high) + 3 advisories in `flask-cors` 5.0.1 | §11 | M1.6 |
| Frontend | Body1/Body2 hardcoded (~200 duplicated lines); results only after completion; no loading/error states; dead `agentId == "time"` check | `web/src/*.tsx` | M5 |

*A "vulnerability" is a publicly disclosed security flaw (CVE/advisory) in a specific version of a third-party
package. Upgrading to a patched version removes it. Notable ones here: XSS in the Plotly/MapLibre charting stack;
the Vite/esbuild dev server letting any website read its responses and local files; open redirects in React Router;
prototype pollution in lodash; CORS handling flaws in flask-cors.*

## 4. Tech stack & settled decisions

| Layer | Choice | Why (don't revisit without a reason written in §12) |
|---|---|---|
| Sim | Python 3.12 + numpy, Velocity Verlet, adaptive dt | Keep Sedaro's state-manager design; fix it, don't rewrite it |
| Query parser | Rust 2021 + LALRPOP 0.22, called as a subprocess, **cached and batched** | Most of the speed win without a build-system change (no PyO3) |
| API | **Flask 3** + SQLAlchemy 2 + **Pydantic v2**, gunicorn `gthread` | Respects existing code. FastAPI is a big rewrite for little product gain |
| Storage | **Postgres 16**: `runs`, `frames`, `sweeps`; Alembic migrations | Concurrent writers, range queries, `LISTEN/NOTIFY` |
| Jobs | **Postgres as the queue** (`SELECT … FOR UPDATE SKIP LOCKED`) + a worker process | One dependency, and queue state is transactional with run state. No Celery/Redis |
| Live data | **Server-Sent Events** with `Last-Event-ID` resume | Data flows one way, and resume comes free. No WebSockets |
| Frontend | React 18, Vite 5, TS 5, Radix Themes, react-plotly; native `EventSource` | Keep the existing stack; no state library |
| Observability | OpenTelemetry → Jaeger (opt-in compose profile); `py-spy` flamegraphs | Evidence for the performance claims |
| CI | GitHub Actions: python, rust, web, docker, audit jobs | Production-MR quality bar |
| Security | Non-root slim multi-stage images; `pip-audit`/`npm audit`/`cargo audit` + Dependabot | Cheap, visible wins. A full threat model is future work |
| Clustering | Docker Compose `--scale worker=N`; Kustomize manifests on `kind` | Reviewers can run it locally. kind is first to cut |
| Local tooling | `uv` for Python (host has 3.14: **always pin 3.12**), cargo, npm, Docker | — |

## 5. Repo map

```
app/                    Python backend
  app.py                Flask app + routes        → M3 restructures into create_app() + app/api/
  simulator.py          Sim runtime (build graph, run state managers, write store)
  modsim.py             Physics state managers, agent definitions, default data
  store.py              QRangeStore (range → value store)
  test.py               Manual smoke script (superseded by app/tests/)
  query_tutorial.md     Upstream tutorial for the query language
  (planned) api/ db/ jobs/ migrations/ tests/ worker.py telemetry.py pyproject.toml
queries/                Rust query parser: LALRPOP grammar → JSON AST on stdout
web/src/                React app. config.ts holds API_URL from VITE_API_URL
  (planned) api/ hooks/ components/ pages/
scripts/worktree.sh     Creates a worktree for a parallel step (§12)
(planned) .github/workflows/  infra/k8s/  Makefile
```

## 6. Commands

```sh
cp .env.example .env && docker compose up --build            # web http://localhost:3030 · api http://localhost:8000
cd queries && cargo build --release && cargo test            # build the parser before running the sim locally
cd app && uv run --python 3.12 --with numpy python test.py   # run from app/ (parser path is ../queries/…)
cd web && npm install && npx tsc --noEmit
make check                                                   # lint + test + audit: every CI job except the Docker build
make fmt                                                     # auto-format Python and Rust
make up                                                      # docker compose up, recreating the node_modules volume
```
Don't claim a command passes unless you ran it. Mark commands that don't exist yet as *planned*.

## 7. Data model

**Simulation (in memory).**
```text
AgentState = { time, timeStep, position: Vec3, velocity: Vec3, mass }    Vec3 = { x, y, z }
Frame      = [t_start, t_end) → { agentId: AgentState }                 (a QRangeStore entry)
```
Units are nondimensional with G = 1 (Moon/Earth mass ratio ≈ 0.0123). Agent IDs match `^[A-Za-z][A-Za-z0-9]*$`,
the same rule as the query grammar.

**Postgres (M3+).**
```text
runs    id uuid PK · status enum(queued,running,succeeded,failed,cancelled) · scenario jsonb · iterations int · seed int
        · sweep_id uuid NULL FK · error text NULL · stats jsonb NULL · traceparent text NULL · cancel_requested bool
        · created_at · started_at NULL · finished_at NULL · worker_id text NULL · heartbeat_at NULL
frames  run_id FK · agent_id text · seq int · t_start float8 · t_end float8 · state jsonb
        PK(run_id, agent_id, seq) · INDEX(run_id, t_start)
sweeps  id uuid PK · base_scenario jsonb · param_path text · values jsonb · created_at
```
- State machine `queued → running → succeeded | failed | cancelled`. Only the claiming worker transitions a run.
- A worker whose `heartbeat_at` goes stale has its run reclaimed or failed.
- Frames are inserted in batches of `FRAME_BATCH_SIZE` (100), then `NOTIFY run_<id>, '<last seq>'`.
  `seq` is the SSE event id.

## 8. API contract (v1)

The frontend is built against this. Change it here **before** changing an endpoint.
```ts
type Vec3 = { x: number; y: number; z: number };
type AgentInit = { position: Vec3; velocity: Vec3; mass: number };             // mass > 0
type Scenario = { agents: Record<string, AgentInit> };                          // 1..32 agents
type RunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
type RunSummary = { id: string; status: RunStatus; created_at: string; started_at: string|null; finished_at: string|null;
  agent_ids: string[]; iterations: number; seed: number; sweep_id: string|null;
  progress: { frames_written: number; t_max: number|null } };
type Run = RunSummary & { scenario: Scenario; error: string|null;
  stats: { energy_drift_rel: number; closest_approach: { agents: [string, string]; distance: number; t: number } } | null };
type Frame = { seq: number; agent_id: string; t_start: number; t_end: number; state: AgentInit & { time: number; timeStep: number } };
type Problem = { error: string; detail?: unknown };                              // body of every 4xx/5xx
```
| Endpoint | Request | Response |
|---|---|---|
| `GET /healthz` | — | `200 {status, db}` · `503` if the DB is down |
| `GET /presets` | — | `200 {presets: {id, name, description, scenario}[]}` |
| `POST /runs` | `{scenario, iterations? 1..20000 = 500, seed?}` | `202 RunSummary` + `Location` · `422 Problem` with field paths |
| `GET /runs` | `?limit=1..100 (20)&cursor&sweep_id` | `200 {items: RunSummary[], next_cursor}`, newest first |
| `GET /runs/{id}` | — | `200 Run` · `404` |
| `GET /runs/{id}/frames` | `?from_t&to_t&agent&stride=1..1000&limit=1..10000 (5000)` | `200 {frames: Frame[], next_from_t}`, ordered by `(t_start, agent_id)` |
| `GET /runs/{id}/stream` | optional `Last-Event-ID` header | SSE (below) |
| `POST /runs/{id}/cancel` | — | `202 RunSummary` (no-op if already finished) |
| `POST /sweeps` | `{base, param_path e.g. "agents.Body2.velocity.y", values: number[2..20], iterations?, seed?}` | `202 {id, run_ids}` · `422` |
| `GET /sweeps/{id}` | — | `200 {id, param_path, values, runs: RunSummary[]}` |
| legacy `GET/POST /simulation` | upstream shape | Kept working until M9.2 |

**SSE events:**
- `event: status` with `{status}`.
- `id: <last seq>` + `event: frames` with `{frames: Frame[]}` (≤ 100 steps per event).
- `event: done`, or `event: error` with `{status, error}`.
- `: keepalive` every 15 s.

On connect, the server replays everything with `seq > Last-Event-ID`, then tails live. For a finished run it replays,
then sends `done`. Clients dedupe by `seq`.

**Env vars:** `WEB_PORT`, `API_PORT`, `VITE_API_URL`, `CORS_ORIGINS`, `DATABASE_URL`, `PG_PORT`, `FRAME_BATCH_SIZE`,
`WORKER_CONCURRENCY`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `JAEGER_UI_PORT`, `QUERY_PARSER_BIN`. All documented in `.env.example`.

## 9. How the simulator works

- **Build:** `Simulator.__init__` parses every state manager's `consumed`/`produced` query with the Rust binary
  into a JSON AST (`Base | Prev | Root | Agent | Access | Tuple`) and stores it in `sim_graph`.
- **Run:** `simulate()` loops over agents. For each, it reads a universe snapshot, then `step()` keeps running state
  managers whose inputs resolve (`find`) until all have produced (`put`). This is a dependency fixpoint: no progress
  means a deadlock error. The result is written as `store[t, t_next] = newState`.
- **Query language:**
  - `x`: this agent's value from the current step.
  - `prev!(x)`: the previous step's value.
  - `agent!(Id)`: another agent's latest state. Never deadlocks.
  - `q.field`: field access.
  - `(a, b,)`: tuple. A 1-tuple needs the trailing comma.
  - `root!`: the whole state.
- **Rule:** fix and extend this design. Don't replace the scheduler or the query language.

## 10. Build plan

Built **sequentially, one milestone at a time**, on branch `m<N>-<slug>`. Each milestone merges to `main` (after CI
is green from M1 on) before the next starts. ⑂ = may run in parallel with the milestone next to it, in a separate
worktree (§12), because the two touch different files. Status: ☐ todo · ◐ in progress · ✅ done.

| # | Milestone | Working result at the end | Status |
|---|---|---|---|
| M0 | Foundation | Env-driven ports/CORS/API URL, this plan, README skeleton | ✅ |
| M1 | Safety net | Every push runs lint + tests + audits. 0 high/critical vulnerabilities | ◐ |
| M2 | Correct physics | Stable, deterministic orbits, proven by tests | ☐ |
| M3 | Runs as background jobs | `POST /runs` returns instantly; a worker runs the sim; runs live in Postgres | ☐ |
| M4 | Live data path | `curl -N /runs/{id}/stream` shows frames arriving as they're computed, for N agents | ☐ |
| M5 | Live playback UI | **Headline feature works in the browser** | ☐ |
| M6 ⑂ M5 | Prove performance | Traces in Jaeger, before/after profiles, faster build, production-mode hardened containers | ☐ |
| M7 | History, compare, sweeps | Browse past runs, overlay two, run a parameter sweep | ☐ |
| M8 ⑂ M7 | Scale | Multiple workers benchmarked; kind cluster survives killed pods *(first to cut)* | ☐ |
| M9 | Ship | Polish, a11y, legacy removed, README write-up, video, zip | ☐ |

**Cut order if behind:** M8.2 kind → M7.5 sweep UI → M7.4 compare → M7.1/M7.3 stats → M4.6 cancel.
**Never cut:** M1, M2.1–M2.3, M3, M4.1–M4.5, M5, M6.1–M6.2.

### M1 — Safety net
*Why first:* every later milestone is checked automatically, and the vulnerabilities are cheap to fix now.
| ID | Task | Acceptance criteria | Status |
|---|---|---|---|
| M1.1 | `Makefile`: `lint`, `test`, `audit`, `check`, `fmt`, `build`, `up`, `down` | `make check` runs every CI job except the Docker build | ✅ |
| M1.2 | Lint/format config: ruff (`app/pyproject.toml`, py3.12, line 100), `cargo fmt`/`clippy -D warnings`, eslint + typescript-eslint (`web/`). Existing code formatted in a separate `style:` commit | `make lint` clean | ✅ |
| M1.3 | Test scaffolding: pytest in `app/tests/` (doctests for `store.py` run via pytest, and `doctest.testmod()` no longer runs on import), vitest + Testing Library in `web/`, a smoke test of the current `/simulation` endpoint | `make test` green | ✅ |
| M1.4 | GitHub Actions `ci.yml`: parallel `python`, `rust` (cached), `web` (lint/test/build), `docker` (compose build). Runs on PRs + main. Cancels superseded runs | Green on a PR. Wall time in §11 | ◐ |
| M1.5 | Audit job (`pip-audit`, `npm audit --audit-level=high`, `cargo audit`) + `.github/dependabot.yml` | Fails on high/critical | ✅ |
| M1.6 | Fix the vulnerabilities: `npm audit fix`, then the majors it couldn't fix (Vite 5→7, React Router 6→7, Plotly 2→4 via audit fix, Vitest 4), `flask-cors ~=6.0`, `keccak` 0.1.6. Re-check the app still works | 0 vulnerabilities in all three ecosystems. Before/after in §11 | ✅ |
**You verify:** open the PR on GitHub and see every CI job green. Run `make check` locally.

### M2 — Correct physics
*Why:* live playback of wrong physics is worse than no playback. Every later number depends on this.
| ID | Task | Acceptance criteria | Status |
|---|---|---|---|
| M2.1 | Bind Body1's velocity to `propagate_velocity` (per the tutorial) | Both bodies accelerate. Total momentum drift < 1e-9 relative | ☐ |
| M2.2 | Adaptive timestep `dt = η·min(|r_ij|/|v_ij|)` clamped to `[dt_min, dt_max]`. The initial dt is honoured | No dt = 100 on the default scenario. Steps per orbit recorded in §11 | ☐ |
| M2.3 | Velocity Verlet (kick-drift-kick) within the existing state-manager/query structure | Body2 radius within ±2 % over 10 orbits. Relative energy drift < 1e-3 | ☐ |
| M2.4 | `modsim.DEFAULT_SCENARIO`: the single source of defaults (Body2 mass 0.0123). The form and API use it | One definition in the codebase | ☐ |
| M2.5 | Replace `t - 0.001` with "latest completed frame per agent at or before t" | A seeded run is byte-identical across 3 executions | ☐ |
| M2.6 | Grammar regex `[a-zA-Z0-9]` | Rust test: `agent!(Body_1)` is rejected | ☐ |
**You verify:** `make test` shows the physics tests passing. §11 shows the orbit radius before and after.

### M3 — Runs as background jobs
*Why:* gets simulations out of the HTTP request so the API stays responsive and work can scale across workers.
| ID | Task | Acceptance criteria | Status |
|---|---|---|---|
| M3.1 | Postgres in compose (host port `${PG_PORT:-5432}`, healthcheck). SQLAlchemy models (§7). Alembic initial migration. `DATABASE_URL` | `alembic upgrade head` on an empty DB | ☐ |
| M3.2 | `create_app()` factory with blueprints in `app/api/`. `app:app` still importable. Pydantic request/response models. `Problem` errors | Invalid scenario → 422 with field paths | ☐ |
| M3.3 | `GET /healthz`, `POST /runs` (202), `GET /runs` (cursor pagination), `GET /runs/{id}` | API tests against real Postgres | ☐ |
| M3.4 | `worker.py` as a compose service: claim with `SKIP LOCKED`, heartbeat, stale reclaim, graceful SIGTERM, terminal status | Concurrency test: 2 workers never claim the same run | ☐ |
| M3.5 | Legacy `/simulation` still works for the current UI | Smoke test from M1.3 still green | ☐ |
**You verify:** `curl -X POST /runs …` returns 202 immediately. `GET /runs/{id}` goes `queued → running → succeeded`.

### M4 — Live data path
*Why:* turns a finished blob into a stream that can be watched, queried and resumed. This is the core of the headline feature.
| ID | Task | Acceptance criteria | Status |
|---|---|---|---|
| M4.1 | `Simulator.simulate(iterations, on_frame=callback)`, called once per committed frame, in order | Order and count tested | ☐ |
| M4.2 | Indexed `QRangeStore` (sorted + bisect, or per-agent series). Same interface, doctests kept. "Before" profile captured first (§11) | 5000 iterations ≥ 10× faster. 2000 → 5000 ≤ 3× time | ☐ |
| M4.3 | N agents: generate each agent's state managers from a body template. Gravity sums over all others | 3-body figure-8 runs. Energy test passes for N = 3 and 8 | ☐ |
| M4.4 | Worker writes frames in batches + `NOTIFY` via `on_frame`. `GET /runs/{id}/frames` (range, stride, pagination) | Run never fully held in memory. Index used (EXPLAIN) | ☐ |
| M4.5 | `GET /runs/{id}/stream` SSE: replay after `Last-Event-ID`, then LISTEN tail (poll fallback), keepalive, `done`/`error`. API under gunicorn `gthread` | Reconnect test: no gaps, no duplicates | ☐ |
| M4.6 | `GET /presets` (Earth–Moon, 3-body figure-8, inner solar system) + `POST /runs/{id}/cancel` | Matches §8. Cancel stops within one batch | ☐ |
**You verify:** `curl -N localhost:8000/runs/<id>/stream` prints frames continuously while the run is in progress.

### M5 — Live playback UI (the headline)
*Why:* the user-visible payoff. Everything before this exists to make it work.
| ID | Task | Acceptance criteria | Status |
|---|---|---|---|
| M5.1 | `web/src/api/`: typed client mirroring §8, `Problem` errors. No `fetch` anywhere else | Types match §8 | ☐ |
| M5.2 | N-agent scenario builder: add/remove/rename agents, Vec3 inputs, mass, iterations, seed, load a preset. Replaces the hardcoded form | 1..32 agents. 422s shown inline. Keyboard-only usable | ☐ |
| M5.3 | `useRunStream(runId)`: `EventSource`, dedupe by `seq`, per-agent buffers kept in refs (not React state), reconnect | Survives an API restart mid-run without gaps | ☐ |
| M5.4 | `usePlaybackClock`: requestAnimationFrame cursor, play/pause, 0.25×–8×, scrub, follow-live. Fetches `/frames` beyond the buffer | One clock drives every chart | ☐ |
| M5.5 | Playback page `/runs/:id`: 3D trajectories with a moving head marker, time-series panels, `aria-live` status | Smooth at 8 agents × 5000 steps (downsample with `stride`) | ☐ |
**You verify:** in the browser, submit a 3-body run and watch it draw live. Pause, scrub back, change speed.

### M6 ⑂ M5 — Prove performance & harden
*Why:* measured evidence for the write-up, plus production-grade containers. Files are disjoint from M5
(M5 = `web/**`; M6 = `app/telemetry.py`, `simulator.py` parse code, Dockerfiles, compose).
| ID | Task | Acceptance criteria | Status |
|---|---|---|---|
| M6.1 | `app/telemetry.py`: OTel SDK, Flask + SQLAlchemy instrumentation, OTLP from env. Jaeger via `docker compose --profile obs` | Request trace shows DB spans | ☐ |
| M6.2 | Custom spans `sim.build`, `sim.step[batch]`, `db.frames.insert`. Worker joins the request trace via `runs.traceparent` | One trace covers POST → worker → frames | ☐ |
| M6.3 | Query parsing: parse each unique query once, in one batched subprocess call, cached. `QUERY_PARSER_BIN` env | Build time independent of agent count (§11) | ☐ |
| M6.4 | `make profile`: fixed scenario + `py-spy` flamegraph. Before (upstream `e221a6f`) and after for M4.2 + M6.3 | §11 rows + screenshots for the README | ☐ |
| M6.5 | Production containers: gunicorn, no `--debug`, healthchecks, `depends_on: service_healthy`. Non-root `USER`, slim multi-stage images, `.dockerignore` excludes `.env` | `id -u` ≠ 0 everywhere. Image sizes in §11 | ☐ |
**You verify:** open Jaeger (`localhost:16686`), find one run's trace end to end, and compare the flamegraphs.

### M7 — History, compare, sweeps
*Why:* turns one-off runs into analysis, a step toward Sedaro's studies.
| ID | Task | Acceptance criteria | Status |
|---|---|---|---|
| M7.1 | `run_stats(frames)` → `{energy_drift_rel, closest_approach}`, a pure function. The worker stores it on completion | Tested on an analytic 2-body case | ☐ |
| M7.2 | `POST /sweeps` (N runs in one transaction), `GET /sweeps/{id}` | Bad `param_path` → 422. All runs created or none | ☐ |
| M7.3 | Run history page `/runs` with status, agents, stats | Empty, loading and error states | ☐ |
| M7.4 | Compare two runs on a shared clock | They stay in sync | ☐ |
| M7.5 | Sweep UI: pick a parameter + values → small multiples + a summary metric chart | Uses stats | ☐ |
**You verify:** run a 5-value sweep, open the history, compare two runs.

### M8 ⑂ M7 — Scale *(first to cut)*
*Files are disjoint from M7 (M8 = `infra/**`, compose, scripts).*
| ID | Task | Acceptance criteria | Status |
|---|---|---|---|
| M8.1 | `docker compose up --scale worker=4`: benchmark a 20-run sweep vs 1 worker | §11 row | ☐ |
| M8.2 | `infra/k8s/` Kustomize: api ×2 (readiness `/healthz`), worker ×N, Postgres StatefulSet + PVC, Jaeger. `scripts/kind-up.sh` | Kill an api pod: UI stays up. Kill a worker mid-run: run is reclaimed | ☐ |
**You verify:** run `scripts/kind-up.sh`, then kill pods with `kubectl delete pod` and watch runs finish.

### M9 — Ship
| ID | Task | Acceptance criteria | Status |
|---|---|---|---|
| M9.1 | Visual polish, responsive layout, axe accessibility pass | No axe violations on main views | ☐ |
| M9.2 | Remove legacy `/simulation` and its UI | No references left | ☐ |
| M9.3 | README: final what/why/results/decisions/future work/AI usage. Clean run-from-scratch test | A fresh clone works with one command | ☐ |
| M9.4 | Video script + recording. `make dist` builds the submission zip without ignored files | Zip < limits, no `node_modules`/`target` | ☐ |

## 11. Evidence log
Every number claimed in the README must appear here with its command. Append rows; never edit old ones.

| Date | Commit | Metric | Command | Value |
|---|---|---|---|---|
| 2026-11-24 | `e221a6f` | simulate 500 / 2000 / 5000 iterations | `cd app && uv run --python 3.12 --with numpy python -c "import time;from modsim import data;from simulator import Simulator;from store import QRangeStore` + loop `Simulator(QRangeStore(),data).simulate(n)` | 0.03 / 0.31 / 1.78 s |
| 2026-11-24 | `e221a6f` | simulator build (10 queries) | same | 0.195 s |
| 2026-11-24 | `e221a6f` | step sizes / Body2 orbit radius min–max / Body1 drift | same, inspect `store.store` | {100.0} / 0.98–142.0 / y 0 → −74.85 |
| 2026-11-24 | `e221a6f` | npm vulnerabilities | `cd web && npm audit` | 24 (2 critical, 14 high, 6 moderate, 2 low) |
| 2026-11-24 | `e221a6f` | Python vulnerabilities | `cd app && uvx --python 3.12 pip-audit -r requirements.txt` | 3 (flask-cors 5.0.1 → 6.0.0) |
| 2026-11-24 | `025101c` | stack smoke test | `docker compose up`; `POST /simulation` | 200 in 0.11 s, 1001 frames |
| 2026-11-24 | M1 | npm vulnerabilities after fixes | `cd web && npm audit` | **0** (was 24) |
| 2026-11-24 | M1 | Python / Rust vulnerabilities after fixes | `make audit` | **0 / 0** (was 3 / 1 unsound+yanked `keccak` warning) |
| 2026-11-24 | M1 | full local check | `time make check` | green in 22 s (4 pytest, 1 cargo, 1 vitest) |

## 12. Working process

- **Sequential by default.** One milestone at a time, on branch `m<N>-<slug>` off `main`. Commit per task. At the end:
  push, open a PR on `origin`, wait for CI green (M1+), merge to `main`, then start the next milestone from `main`.
- **Parallel only at ⑂.** For M5 ∥ M6 and M7 ∥ M8, create a second worktree with `scripts/worktree.sh <slot 1-4> <branch>`
  (it sets unique ports and a compose project name in that worktree's `.env`). Open it in its own VS Code window and
  run `claude` there. Each side edits only the files listed for its milestone. Merge the earlier-numbered one first.
- **After each task (same commit):** set its Status in §10, add any numbers to §11, and update the README section for
  that area when reviewers would notice the change. At milestone end, set the milestone's row in the §10 table to ✅.
- **Decisions:** a non-obvious choice gets one line in the PR description, and in §4 if it changes the stack.
- **Stop at each milestone boundary.** Summarize what was built, how to verify it, and what's next. Wait for the
  developer's go-ahead before starting the next milestone.

## 13. Conventions

- **General:** small commits that keep the app runnable · Conventional Commits (`feat(api):`, `fix(sim):`,
  `perf(store):`, `ci:`, `docs:`) with the *why* in the body · no dead or commented-out code · config from env vars only.
- **Python:** type hints on new code · ruff (line 100) · `logging`, never `print` · Pydantic only at API boundaries,
  plain dicts in the sim hot path · pytest in `app/tests/`.
- **Tests:** physics tests assert invariants with tolerances (energy/momentum drift, determinism), never exact
  trajectories · API tests run against real Postgres · every bug fix gets a test that failed before it.
- **TypeScript:** strict, no `any` (use `unknown` + narrowing) · HTTP only via `web/src/api/` · hooks hold the logic,
  components stay ≤ ~200 lines · accessible by default (labels, keyboard, `aria-live`).
- **Rust:** `cargo fmt`, `clippy -D warnings`, a test for every grammar change.
- **Git:** `origin` = private `kennethsarip/sedaro-nano`. `upstream` = `sedaro/recruiting`, whose push URL is disabled.
  `gh` defaults to `kennethsarip/sedaro-nano` (`gh repo set-default`); still pass `--repo kennethsarip/sedaro-nano` on
  `gh pr …` commands, because with two remotes `gh` can otherwise target Sedaro's repo.

## 14. Do NOT

**Project-specific**
- DO NOT push to or PR `sedaro/recruiting`, or make the repo public.
- DO NOT commit `.env`, secrets, credentials or tokens.
- DO NOT start the next milestone without the developer's go-ahead.
- DO NOT finish a task without updating §10 Status, §11 Evidence and the README where relevant.
- DO NOT add markdown files. Docs live in this file and README only.
- DO NOT rewrite the sim engine or replace the query language. Extend and fix them.
- DO NOT store a run as one blob, load a whole run into API memory, or poll from the browser on a timer.
- DO NOT add FastAPI, Celery/Redis, WebSockets, PyO3 or a frontend state library.
- DO NOT hardcode hosts, ports or `container_name`.
- DO NOT ship `--debug` or root containers (after M6.5).
- DO NOT introduce nondeterminism (unseeded random, wall-clock time in sim logic).
- DO NOT polish visuals before live playback works end-to-end (M5).
- DO NOT claim a command or test passes without running it.
- DO NOT paraphrase, soften or hide failures. Report them verbatim.

**General engineering**
- DO NOT commit directly to `main`, force-push shared branches, or rewrite published history.
- DO NOT merge with failing CI, or skip/disable/weaken a test or lint rule to make it pass.
- DO NOT mix unrelated changes in one commit or PR (refactors, formatting and features stay separate).
- DO NOT leave dead code, commented-out code, debug prints or stray TODOs without an owner and a reason.
- DO NOT swallow exceptions (bare `except:`, empty `catch`). Handle them, or let them propagate with context.
- DO NOT trust input across a boundary (HTTP, env, files, subprocess output). Validate it.
- DO NOT build SQL, shell commands or HTML by string concatenation with untrusted values. Parameterize and escape.
- DO NOT log secrets, tokens or full request bodies with personal data.
- DO NOT add a dependency without checking its maintenance, licence and audit status, and pinning it in a lockfile.
- DO NOT optimise without a measurement before and after.
- DO NOT duplicate logic or constants. Give each a single source of truth.
- DO NOT write functions that both compute and perform I/O when they can be split. Keep the core pure and testable.
- DO NOT use `any`, untyped public functions, or mutable global state in new code.
- DO NOT write tests that depend on test order, the network, the wall clock or shared mutable state.
- DO NOT change a public API or DB schema without updating the contract (§8), a migration and the callers together.
- DO NOT edit an applied migration. Add a new one.
- DO NOT leave resources open (DB connections, files, subprocesses). Use context managers or `finally`.
- DO NOT block a request thread on long-running work. Hand it to the worker.

## 15. Definition of done (per task)
Builds in Docker · `make check` green (from M1) · tests for new behavior · §10 Status and §11 Evidence updated ·
README updated when reviewer-visible · commit message explains why.
