# CLAUDE.md — Sedaro Nano build guide

The single source of truth for building this project: what we're building, how it fits together, the remaining
milestone plan with live status, and the rules. `README.md` is the reviewer-facing summary. `BUILT_HISTORY.md` records
each completed milestone. There are no other docs.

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
| Physics | Body1's velocity is bound to `identity`, so it ignores gravity (tutorial bug, `app/query_tutorial.md`) | Body1 moves in a straight line, y 0 → −74.85 | ✅ M2.1 |
| Physics | `timestep_manager` always returns `100`. The `0.01` set in `app.py` is never used | The only step size is 100: ~29 steps per orbit | ✅ M2.2 |
| Physics | Semi-implicit Euler at dt=100 | Body2 orbit radius swings 0.98–142 (should stay ~60) | ✅ M2.3 |
| Physics | Body2 mass: form `0.0123` vs backend `0.123` | Two sources of truth | ✅ M2.4 |
| Physics | `simulate()` reads the universe at `t - 0.001` (magic epsilon) | Snapshot reads across agents are ambiguous | ✅ M2.5 |
| Parser | Grammar regex `[a-zA-z0-9]` (`A-z` also matches `` [\]^_` ``) | `queries/src/grammar.lalrpop` | ✅ M2.6 |
| Perf | `QRangeStore.__getitem__` scans every record | 500 / 2000 / 5000 iterations: 0.03 / 0.31 / **1.78 s** (quadratic) | M4.2 |
| Perf | `parse_query` spawns one subprocess per query | 20 spawns for 2 bodies (~0.09 s warm), grows with agent count | M6.3 |
| Backend | Whole run runs inside the request; saved as one JSON string in one SQLite row; only the latest run is retrievable | `app/app.py` | ✅ M3 (frames streamed in M4) |
| Platform | No CI, no lint, no tests beyond doctests (which run on import); `flask run --debug` as root | `app/Dockerfile`, `app/store.py` | CI/lint/tests ✅ M1 · containers M6 |
| Security | 24 known-vulnerable npm packages (2 critical, 14 high) + 3 advisories in `flask-cors` 5.0.1 | §11 | ✅ M1.6 (now 0) |
| Frontend | Body1/Body2 hardcoded (~200 duplicated lines); results only after completion; no loading/error states | `web/src/*.tsx` | M5 (dead `agentId == "time"` check ✅ removed in M1) |

*A "vulnerability" is a publicly disclosed security flaw (CVE/advisory) in a specific version of a third-party
package. Upgrading to a patched version removes it. Notable ones here: XSS in the Plotly/MapLibre charting stack;
the Vite/esbuild dev server letting any website read its responses and local files; open redirects in React Router;
prototype pollution in lodash; CORS handling flaws in flask-cors.*

## 4. Tech stack & settled decisions

| Layer | Choice | Why (don't revisit without a reason in the PR description and this table) |
|---|---|---|
| Sim | Python 3.12, drift-kick-drift leapfrog, adaptive dt (✅ M2), N bodies in plain-float arithmetic (M4.3: numpy's per-call cost dominated at ≤ 32 bodies) | Keep Sedaro's state-manager design; fix it, don't rewrite it |
| Query parser | Rust 2021 + LALRPOP 0.23, called as a subprocess (**cached and batched** in M6.3). The Docker builder is `rust:1.99`. **Must stay ≥ 1.85**, because dependencies now use Rust's 2024 edition | Most of the speed win without a build-system change (no PyO3) |
| API | **Flask 3** + SQLAlchemy 2 + **Pydantic v2**, gunicorn `gthread` | Respects existing code. FastAPI is a big rewrite for little product gain |
| Storage | **Postgres 16**: `runs`, `frames`, `sweeps`; Alembic migrations | Concurrent writers, range queries, `LISTEN/NOTIFY` |
| Jobs | **Postgres as the queue** (`SELECT … FOR UPDATE SKIP LOCKED`) + a worker process | One dependency, and queue state is transactional with run state. No Celery/Redis |
| Live data | **Server-Sent Events** with `Last-Event-ID` resume | Data flows one way, and resume comes free. No WebSockets |
| Frontend | React 18, Vite 7, TS 5, React Router 7, Radix Themes, react-plotly + plotly.js 4 (titles must be `{ text }` objects); native `EventSource`. Tests: Vitest 4 + Testing Library; lint: ESLint 9 | Keep the existing stack; no state library |
| Observability | OpenTelemetry → Jaeger (opt-in compose profile); `py-spy` flamegraphs | Evidence for the performance claims |
| CI | GitHub Actions (checkout/setup-node/setup-uv v7): python, rust, web, docker, audit jobs. Python tools: pytest 9, ruff 0.17, pip-audit 2.10 | Production-MR quality bar |
| Security | Non-root slim multi-stage images; `pip-audit`/`npm audit`/`cargo audit` + Dependabot | Cheap, visible wins. A full threat model is future work |
| Clustering | Docker Compose `--scale worker=N`; Kustomize manifests on `kind` | Reviewers can run it locally. kind is first to cut |
| Local tooling | `uv` for Python (host has 3.14: **always pin 3.12**), cargo, npm, Docker | — |

## 5. Repo map

```
app/                    Python backend
  app.py                create_app(): Flask factory, CORS, error handlers, blueprints
  api/                  health.py · runs.py · legacy.py (/simulation until M9.2) · schemas.py (Pydantic) · errors.py (Problem)
  db/                   engine/session factory · models.py (runs, frames, sweeps, legacy_simulations)
  migrations/           Alembic (alembic.ini in app/); DATABASE_URL from env
  worker.py             `python -m worker`: claims queued runs (SKIP LOCKED), heartbeat, reclaim, runs the sim
  simulator.py          Sim runtime (build graph, run state managers, write store)
  modsim.py             Physics state managers, agent definitions, default data
  store.py              QRangeStore (range → value store)
  test.py               Manual smoke script (superseded by app/tests/)
  query_tutorial.md     Upstream tutorial for the query language
  tests/                pytest suite (conftest: throwaway Postgres DB per session, emptied per test; Flask client)
  pyproject.toml        ruff + pytest config · requirements-dev.txt: pytest, ruff, pip-audit
  presets.py            Earth–Moon, figure-8, inner solar system (served by GET /presets)
  settings.py           env settings shared by API and worker (FRAME_BATCH_SIZE)
  gunicorn.conf.py      API server: gthread workers (each SSE stream holds a thread)
  (planned) stats.py telemetry.py
queries/                Rust query parser: LALRPOP grammar → JSON AST on stdout
web/src/                React app. config.ts holds API_URL from VITE_API_URL
  (planned) api/ hooks/ components/ pages/
scripts/worktree.sh     Creates a worktree for a parallel step (§12)
scripts/mutate.py       Mutation check: proves a test fails when its behavior breaks (§13)
Makefile                lint / test / audit / check / fmt / up (§6)
.github/                ci.yml (Rust, Python, web, audit, Docker jobs) · dependabot.yml
BUILT_HISTORY.md        Merged milestones + dependency updates: decisions, findings, evidence (template inside)
(planned) infra/k8s/  files/perf/
```

## 6. Commands

```sh
cp .env.example .env && docker compose up --build            # web http://localhost:3030 · api http://localhost:8000
cd queries && cargo build --release && cargo test            # build the parser before running the sim locally
cd app && uv run --no-project --python 3.12 python test.py   # from app/ (parser path is ../queries/…)
cd web && npm install && npx tsc --noEmit
make check                                                   # lint + test + audit: every CI job except the Docker build
make db                                                      # start the compose Postgres (make test-py does this; tests use a throwaway DB on it)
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
        · attempts int (retries after a worker crash; fail after 3)
        · created_at · started_at NULL · finished_at NULL · worker_id text NULL · heartbeat_at NULL
frames  run_id FK · seq int · agent_id text · step int · t_start float8 · t_end float8 · state jsonb
        PK(run_id, seq) · INDEX(run_id, t_end)
sweeps  id uuid PK · base_scenario jsonb · param_path text · values jsonb · created_at
```
- State machine `queued → running → succeeded | failed | cancelled`. Only the claiming worker transitions a run.
- A worker whose `heartbeat_at` goes stale has its run reclaimed or failed.
- `seq` is run-wide (0, 1, 2… across all agents). The initial state is a point frame per agent with
  `t_start = t_end = t0`; every later frame covers the step `[t_start, t_end)` and holds the state at `t_end`.
- `step` is the agent's step number (0 = initial state). Agents advance in lockstep, so `seq` and `t_end` both
  increase together: `seq` orders a run, `t_end` (the time of the state) is what time filters use.
- Frames are inserted in batches of `FRAME_BATCH_SIZE` (100) steps, i.e. up to 100 × agents rows, then
  `NOTIFY run_<id hex>`. Status changes notify the same channel. `seq` is the SSE event id.
- A run put back in the queue after a worker crash has its frames deleted; the retry recomputes them. The simulator
  is deterministic, so the recomputed frames are identical and clients that dedupe by `seq` stay correct.
- A cancelled run keeps the frames written before it stopped.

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
type Frame = { seq: number; agent_id: string; step: number; t_start: number; t_end: number; state: AgentInit & { time: number; timeStep: number } };
type Problem = { error: string; detail?: unknown };                              // body of every 4xx/5xx
// 422 detail: { path: string; message: string }[], path dotted, e.g. "scenario.agents.Moon.mass" (".[key]" = the ID itself).
// Malformed JSON → 400 { error } without detail.
```
| Endpoint | Request | Response |
|---|---|---|
| `GET /healthz` | — | `200 {status, db}` · `503` if the DB is down |
| `GET /presets` | — | `200 {presets: {id, name, description, scenario}[]}` |
| `POST /runs` | `{scenario, iterations? 1..20000 = 500, seed?}` | `202 RunSummary` + `Location` · `422 Problem` with field paths |
| `GET /runs` | `?limit=1..100 (20)&cursor&sweep_id` | `200 {items: RunSummary[], next_cursor}`, newest first |
| `GET /runs/{id}` | — | `200 Run` · `404` |
| `GET /runs/{id}/frames` | `?after_seq&from_t&to_t&agent&stride=1..1000&limit=1..10000 (5000)` | `200 {frames: Frame[], next_seq}` ordered by `seq`. Pass `next_seq` back as `after_seq`; `null` = no more. Time filters apply to `t_end`; `stride` keeps steps where `step % stride == 0` · `404` |
| `GET /runs/{id}/stream` | optional `Last-Event-ID` header | SSE (below) |
| `POST /runs/{id}/cancel` | — | `202 RunSummary`. Queued → `cancelled` at once; running → stops within one batch; finished → no-op · `404` |
| `POST /sweeps` | `{base, param_path e.g. "agents.Body2.velocity.y", values: number[2..20], iterations?, seed?}` | `202 {id, run_ids}` · `422` |
| `GET /sweeps/{id}` | — | `200 {id, param_path, values, runs: RunSummary[]}` |
| legacy `GET/POST /simulation` | upstream shape | Kept working until M9.2 |

**SSE events:**
- `event: status` with `{status}`, on connect and on every change.
- `id: <last seq>` + `event: frames` with `{frames: Frame[]}` (≤ `FRAME_BATCH_SIZE` steps per event).
- `event: done` with `{status}` (succeeded or cancelled), or `event: error` with `{status, error}` (failed). Then the
  server closes the stream.
- `: keepalive` every 15 s.

On connect, the server replays everything with `seq > Last-Event-ID` (a non-negative integer, else `400`), then tails live. For a finished run it replays,
then sends `done`. Clients dedupe by `seq`.

**Env vars:** `WEB_PORT`, `API_PORT`, `VITE_API_URL`, `CORS_ORIGINS`, `DATABASE_URL`, `PG_PORT`, `FRAME_BATCH_SIZE`,
`WORKER_CONCURRENCY`, `WEB_CONCURRENCY`/`GUNICORN_THREADS`, `POSTGRES_USER`/`POSTGRES_PASSWORD`/`POSTGRES_DB`, `TEST_DATABASE_URL`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `JAEGER_UI_PORT`, `QUERY_PARSER_BIN`. All documented in `.env.example`.

## 9. How the simulator works

- **Build:** `Simulator.__init__` parses every state manager's `consumed`/`produced` query with the Rust binary
  into a JSON AST (`Base | Prev | Root | Agent | Access | Tuple`) and stores it in `sim_graph`.
- **Run:** `simulate()` loops over agents. For each, it reads the universe snapshot at its time t with
  `store.before(t)` (every agent's last committed state, ranges with `low < t ≤ high`). Then `step()` keeps running
  state managers whose inputs resolve (`find`) until all have produced (`put`). This is a dependency fixpoint: no
  progress means a deadlock error. The result is written as `store[t, t_next] = newState`.
- **Physics (`modsim.py`):** drift-kick-drift leapfrog. Each body computes every body's half-step position from the
  shared snapshot, kicks its velocity with gravity at those positions, and drifts its position. The timestep is
  `ETA · √(r³/(G·M))` (ETA = 0.02). It's symmetric, so all bodies compute the same dt and stay in **lockstep**, which
  the snapshot read relies on. Bodies come from one template, `body_state_managers(others)`; `body_agents(ids)` makes every agent attract all the others, and the `Simulator` builds its graph from the scenario's agents (or an `agents=` override). The defaults are
  `DEFAULT_SCENARIO`, and `initial_state(scenario)` adds `time`/`timeStep`.
- **Query language:**
  - `x`: this agent's value from the current step.
  - `prev!(x)`: the previous step's value.
  - `agent!(Id)`: another agent's latest state. Never deadlocks.
  - `q.field`: field access.
  - `(a, b,)`: tuple. A 1-tuple needs the trailing comma.
  - `root!`: the whole state.
- **Rule:** fix and extend this design. Don't replace the scheduler or the query language.

## 10. Build plan

Completed milestones are moved out of this section into [`BUILT_HISTORY.md`](BUILT_HISTORY.md) when they merge
(M0–M3 and T1 so far). What remains is below. Each milestone ends with something that works end-to-end, is built on
branch `m<N>-<slug>`, and merges to `main` via a PR with green CI. Status: ☐ todo · ◐ in progress · ✅ done.

| # | Milestone | Working result at the end | Depends on | Status |
|---|---|---|---|---|
| M4 | Live data path | `curl -N /runs/{id}/stream` shows frames arriving as they're computed, for N agents | — | ☐ |
| M5 | Live playback UI | **Headline feature works in the browser** | M4 | ☐ |
| M6 | Prove performance & harden | Traces in Jaeger, before/after profiles, faster build, production-mode hardened containers | M4 | ☐ |
| M7 | History, compare, sweeps | Browse past runs, overlay two, run a parameter sweep | M5 | ☐ |
| M8 | Scale | Multiple workers benchmarked; kind cluster survives killed pods *(first to cut)* | M6 | ☐ |
| M9 | Ship | Polish, a11y, legacy removed, README write-up, video, zip | all | ☐ |

**What can run in parallel** (two worktrees, §12): only pairs that touch **disjoint files** and meet at a
stable interface.

| Pair | Why it's safe | Meeting point | Merge first |
|---|---|---|---|
| **M5 ∥ M6** | M5 is `web/**` only. M6 is telemetry, Dockerfiles, compose, and the parser call in `simulator.py` | The API contract (§8), which M4 froze | M5 |
| **M7 ∥ M8** | M7 is sweeps/stats + new pages. M8 is `infra/**` + benchmark scripts | Sweeps API (M7.2) feeds M8's benchmark, so M8.1 runs last | M7 |

M4 can't overlap with anything: it's where the sim and the jobs are joined, and it freezes the API that M5–M7 build on.

**Cut order if behind:** M8.2 kind → M7.5 sweep UI → M7.4 compare → M7.1 stats → M4.6 cancel.
**Never cut:** M4.1–M4.5, M5, M6.1–M6.2.

---

### M4 — Live data path
**In plain terms:** M3 stores results only after a run finishes. M4 makes them flow out *while* the run computes.
The simulator hands each step to the worker as it's produced, the worker saves steps in batches and announces
"new data", and a streaming endpoint pushes those steps to any listener. M4 also makes the simulator fast enough and
general enough (any number of bodies) to be worth watching.
**Before → after:** results only after completion → frames visible within ~100 steps of being computed · 5000
iterations 1.78 s, slowing quadratically → ≥ 10× faster, growing linearly · 2 hardcoded bodies → 1–32 from a template.
**Files:** `app/simulator.py`, `app/store.py`, `app/modsim.py`, `app/worker.py`, `app/api/runs.py`, `app/api/stream.py`,
`app/presets.py`, `app/Dockerfile` (gunicorn), tests.

| ID | What we'll do, concretely | Done when | Status |
|---|---|---|---|
| M4.1 | **A hook for each step.** `Simulator.simulate(iterations, on_frame=callback)` calls `callback(t_start, t_end, state)` once per committed step, in order. Nothing else changes for existing callers | Test checks call order and count | ✅ |
| M4.2 | **Fix the slow store.** `QRangeStore` keeps records sorted by start time. A lookup binary-searches to the last record starting ≤ t and scans back only as far as a record could still cover t, instead of scanning everything. This applies to both `store[t]` and `store.before(t)`, which the simulator calls every step. Same interface, same doctests. The "before" timing is recorded first | 5000 iterations ≥ 10× faster, and 2000 → 5000 iterations takes ≤ 3× longer (linear, not quadratic) | ✅ (22.8× with M4.3's physics; store alone 8.5×) |
| M4.3 | **Any number of bodies.** Generalise M2's `body_state_managers(other)` to `body_state_managers(others)`, generating each body's queries for every other body X (`agent!(X).position`, `.velocity`, `.mass`), and build `sim_graph` from the scenario's agents instead of the fixed `agents` dict. `propagate_velocity` sums gravity from all of them at the half-step positions. The timestep becomes the minimum free-fall time over **all** pairs, so every body still computes the same dt and stays in lockstep | A 3-body figure-8 runs and keeps its shape. Energy test passes for 3 and 8 bodies | ✅ |
| M4.4 | **Save steps as they happen.** The worker's `on_frame` buffers steps and every 100 does one `INSERT` of the batch plus `NOTIFY run_<id>` in the same transaction. Each frame gets a run-wide sequence number `seq`. `GET /runs/{id}/frames?from_t&to_t&agent&stride` returns a time range, thinned by `stride` for long runs, paginated | A 5000-step run never sits fully in worker memory. EXPLAIN shows an index used. A requeued run's partial frames are deleted | ✅ |
| M4.5 | **Stream to listeners (SSE).** `GET /runs/{id}/stream` first replays stored frames after the client's `Last-Event-ID`, then `LISTEN`s for new-frame notifications and pushes each batch as an SSE event (`id: <seq>`). It sends `: keepalive` every 15 s and a final `done`/`error`. A disconnected client reconnects and resumes exactly where it left off. The API moves to gunicorn with threaded workers, since each open stream holds a thread (hardening stays in M6.5) | A test disconnects mid-run, reconnects with `Last-Event-ID`, and sees no gaps or duplicates | ✅ |
| M4.6 | **Presets + cancel.** `GET /presets` serves ready-made scenarios: Earth–Moon (`DEFAULT_SCENARIO`), the 3-body figure-8 (published initial conditions), and a small inner solar system. `POST /runs/{id}/cancel` sets a flag the worker checks between batches; partial frames are kept | Presets match §8. A cancelled run stops within one batch with status `cancelled` | ✅ |

**You verify:** start a long run, then `curl -N localhost:8000/runs/<id>/stream` and watch frames scroll by live.
Ctrl-C and re-run with `-H 'Last-Event-ID: <n>'`: it continues from frame n.

### M5 — Live playback UI (the headline)
**In plain terms:** the browser side of M4. Pick or build a scenario with any number of bodies, press Run, and land on
a page where the orbits draw themselves as the data arrives. Controls work like a video player: pause, drag the
timeline back, play at 0.25×–8×, or "follow live".
**Before → after:** fixed 2-body form + static plot after completion → N-body builder + live, controllable playback.
**Files:** `web/src/**` only. New `api/` (client + types), `hooks/`, `pages/`, `components/`. `App.tsx` and
`SimulateForm.tsx` are replaced.

| ID | What we'll do, concretely | Done when | Status |
|---|---|---|---|
| M5.1 | **Typed API client.** `web/src/api/types.ts` mirrors §8 exactly, and `client.ts` wraps every endpoint and turns errors into a typed `Problem`. Components never call `fetch` directly | Types match §8. Client unit-tested against mocked responses | ☐ |
| M5.2 | **Scenario builder** (`/`). A list of agents you can add, remove and rename (name checked live against the same rule as the server). Position/velocity x-y-z and mass inputs. Iterations and seed. A preset picker that fills the form from `/presets`. Submit → `POST /runs` → navigate to `/runs/<id>`. Server 422 errors appear next to the right field | 1–32 agents. Fully keyboard-usable | ☐ |
| M5.3 | **`useRunStream(runId)` hook.** Opens an `EventSource`, ignores frames it has already seen (by `seq`), and appends to per-agent buffers held in refs, so thousands of frames don't trigger thousands of React re-renders. It exposes status and a cheap "data version" counter. The browser auto-reconnects with `Last-Event-ID` | Restarting the API mid-run causes no gap or duplicate | ☐ |
| M5.4 | **`usePlaybackClock` hook.** One shared clock (current sim time, playing, speed, follow-live) advanced by `requestAnimationFrame`. Every chart reads the same cursor. Scrubbing to a time not yet buffered fetches that range from `/frames` | Pausing and scrubbing move all charts together | ☐ |
| M5.5 | **Playback page** (`/runs/:id`). A 3D trajectory plot (each body's path up to the cursor plus a dot at its current position), small time-series panels (distance, speed), the controls, and a status line announced to screen readers (`aria-live`). Long runs are thinned with `stride` | Stays smooth with 8 bodies × 5000 steps | ☐ |

**You verify:** in the browser pick the figure-8 preset, press Run, watch it draw live, pause, drag back, set 4×.

### M6 — Prove performance & harden
**In plain terms:** two things a production team would ask for. First, *evidence*: tracing shows where time goes
in a single run, across API → database → worker → simulator, and flamegraphs compare before vs after the speedups.
Second, *production-grade containers*: no debug server, not running as root, small images.
**Before → after:** two log lines → a full trace per run in Jaeger · "it's faster" → measured before/after with
flamegraphs · debug server as root in ~1 GB images → gunicorn as a non-root user in slim images.
**Files:** `app/telemetry.py`, `app/requirements.txt`, `app/simulator.py` (parser call only), `queries/src/main.rs`,
`app/Dockerfile`, `web/Dockerfile`, `docker-compose.yml` (+ a dev override), `Makefile`, `files/perf/`.

| ID | What we'll do, concretely | Done when | Status |
|---|---|---|---|
| M6.1 | **Tracing setup.** `app/telemetry.py` configures OpenTelemetry: automatic spans for every Flask request and SQL query, exported to Jaeger. Jaeger runs only when asked (`docker compose --profile obs up`), so the default stack stays light | Jaeger shows a request with its SQL spans | ☐ |
| M6.2 | **One trace per run, end to end.** The API saves the trace id on the run row (`traceparent`). The worker continues that trace and adds spans `sim.build`, `sim.step` (per batch) and `db.frames.insert` | A single trace shows POST → queue wait → simulation → inserts | ☐ |
| M6.3 | **Faster simulator start-up.** Today every query spawns the Rust binary separately (20 spawns for 2 bodies, growing with every body added). The binary gains a batch mode (JSON array of queries in → JSON array of results out), and Python sends all unique queries in one call and caches them. Binary path via `QUERY_PARSER_BIN` | Build time stays flat as the body count grows (§11) | ☐ |
| M6.4 | **Flamegraphs, before and after.** `make profile` runs a fixed scenario under `py-spy` and saves an SVG flamegraph to `files/perf/`. It's run on the original code (commit `e221a6f`, in a temporary worktree) and on the current code | §11 rows + images ready for the README | ☐ |
| M6.5 | **Production containers.** API under gunicorn (no `--debug`), worker separate, healthchecks with `depends_on: service_healthy`. Images are multi-stage: Rust compiled in a builder, shipped on `python:3.12-slim` without compilers. A non-root `USER`. The web image serves a static build via unprivileged nginx. Hot-reload dev mode moves to a compose override (`make dev`) | `id -u` ≠ 0 in every container. Image sizes before/after in §11 | ☐ |

**You verify:** `docker compose --profile obs up`, run something, open Jaeger at `localhost:16686`, and click
through one run's trace. Open the two flamegraphs side by side.

### M7 — History, compare, sweeps
**In plain terms:** turns single runs into analysis. A history page lists past runs with a quality score. You can
put two runs side by side on one clock, or launch a *sweep*: the same scenario run several times with one parameter
varied (e.g. the Moon's starting speed), with the results compared. This is a small step toward Sedaro's
"studies".
**Files:** `app/stats.py`, `app/worker.py`, `app/api/sweeps.py`, `web/src/pages/` (history, compare, sweep).

| ID | What we'll do, concretely | Done when | Status |
|---|---|---|---|
| M7.1 | **Run quality stats.** A pure function computes energy drift (total energy at start vs end, a numerical-accuracy score) and the closest approach between any two bodies. The worker accumulates it while streaming, so it never reloads the run, and stores it on the run | Tested against a 2-body case with a known answer | ☐ |
| M7.2 | **Sweeps API.** `POST /sweeps` takes a base scenario, a parameter path such as `agents.Moon.velocity.y`, and 2–20 values, and creates one run per value in a single transaction (all or nothing). `GET /sweeps/{id}` returns them | An unknown parameter path → 422, and no runs are created | ☐ |
| M7.3 | **History page** (`/runs`). A paginated table: status, bodies, created, iterations, energy drift, link to playback | Empty, loading and error states all handled | ☐ |
| M7.4 | **Compare** (`/compare?a=…&b=…`). Two streams driven by one playback clock, trajectories overlaid in different styles | The two runs stay in sync while scrubbing | ☐ |
| M7.5 | **Sweep UI.** Pick a parameter from the scenario's fields, enter values (or a start/stop/count helper), launch, then see small trajectory thumbnails per value plus a chart of a stat vs the parameter | Works on a 5-value sweep | ☐ |

**You verify:** sweep the Moon's starting speed over 5 values, open the history, compare the two extremes.

### M8 — Scale *(first to cut)*
**In plain terms:** shows the worker design really scales and survives failures. First, a benchmark: the same
20-run sweep with 1 worker vs 4. Second, the whole system on a local Kubernetes cluster (kind), where we kill
pieces on purpose and show runs still finish.
**Files:** `infra/k8s/**`, `scripts/kind-up.sh`, `scripts/bench_sweep.sh`.

| ID | What we'll do, concretely | Done when | Status |
|---|---|---|---|
| M8.1 | **Worker scaling benchmark.** `scripts/bench_sweep.sh` submits a 20-run sweep and times it until all finish, with `docker compose up --scale worker=1` vs `=4`. Workers are separate processes, so Python's GIL doesn't limit them | §11 row with both times | ☐ |
| M8.2 | **Kubernetes on kind.** Kustomize manifests: API ×2 behind a Service (ready only when `/healthz` passes), worker ×N, Postgres as a StatefulSet with a volume, Jaeger, config in ConfigMap/Secret. `scripts/kind-up.sh` creates the cluster, loads the images and applies everything | Deleting an API pod doesn't break the UI. Deleting a worker mid-run → another worker finishes the run | ☐ |

**You verify:** `scripts/kind-up.sh`, start a run, `kubectl delete pod <worker>`, and watch the run still succeed.

### M9 — Ship
**In plain terms:** finish and package. Make it look good, remove the old code paths, write the final README, record
the video, and produce the zip.

| ID | What we'll do, concretely | Done when | Status |
|---|---|---|---|
| M9.1 | **Polish + accessibility.** Consistent layout and spacing, responsive down to laptop widths, an automated axe accessibility check in the test suite | No axe violations on the main pages | ☐ |
| M9.2 | **Remove legacy.** Delete `GET/POST /simulation`, its table (new migration), the old UI components and their tests | No references remain. CI green | ☐ |
| M9.3 | **Final README.** What/why/results/decisions/what next/AI usage, with the evidence numbers and screenshots. Then a fresh-clone test: clone into a temp folder, `cp .env.example .env && make up`, run a scenario | A fresh clone works with one command | ☐ |
| M9.4 | **Video + zip.** A ~5-minute script (problem → demo → architecture → evidence → trade-offs), recorded. `make dist` builds the zip from `git archive`, which excludes ignored files automatically | Zip has no `node_modules`/`target`/`__pycache__` | ☐ |

## 11. Evidence log
Every number claimed in the README must appear here (or in `BUILT_HISTORY.md` for merged milestones) with its command.
Append rows; never edit old ones. The rows below are the original code's baseline, used as "before" numbers.

| Date | Commit | Metric | Command | Value |
|---|---|---|---|---|
| 2026-11-24 | `e221a6f` | simulate 500 / 2000 / 5000 iterations | `cd app && uv run --python 3.12 --with numpy python -c "import time;from modsim import data;from simulator import Simulator;from store import QRangeStore` + loop `Simulator(QRangeStore(),data).simulate(n)` | 0.03 / 0.31 / 1.78 s |
| 2026-11-24 | `e221a6f` | simulator build (10 queries) | same | 0.195 s |
| 2026-11-24 | `e221a6f` | step sizes / Body2 orbit radius min–max / Body1 drift | same, inspect `store.store` | {100.0} / 0.98–142.0 / y 0 → −74.85 |
| 2026-11-24 | `e221a6f` | npm vulnerabilities | `cd web && npm audit` | 24 (2 critical, 14 high, 6 moderate, 2 low) |
| 2026-11-24 | `e221a6f` | correction (M2): build re-measured warm, 5 runs | count `parse_query` calls during `Simulator(...)` | 20 parser calls (not 10), 0.08–0.10 s; the 0.195 s above was a cold start |
| 2026-11-24 | `e221a6f` | Python vulnerabilities | `cd app && uvx --python 3.12 pip-audit -r requirements.txt` | 3 (flask-cors 5.0.1 → 6.0.0) |
| 2026-11-24 | `b97f1ed` | M4.2 before: simulate 500 / 2000 / 5000 (M2 physics, linear-scan store), best of 3 | `uv run --no-project --python 3.12 --with numpy python bench.py` (from `app/`: `Simulator(QRangeStore(), initial_state(DEFAULT_SCENARIO)).simulate(n)`, build excluded) | 0.068 / 0.530 / 3.527 s (2000→5000: 6.7×, quadratic) |
| 2026-11-24 | M4.2 | M4.2 after: same command, indexed store | same | 0.042 / 0.167 / 0.413 s (2000→5000: 2.5×, linear; 5000: 8.5× faster) |
| 2026-11-24 | M4.2 | Store's own time in simulate(5000), under cProfile (`before` + `__getitem__` + `__setitem__`) | cProfile, summing store.py functions; old store loaded from `git show b97f1ed:app/store.py` | 3.097 s → 0.120 s (26×); remaining ~0.9 s profiled is query evaluation + numpy small-vector overhead |
| 2026-11-24 | M4.3 | simulate 500 / 2000 / 5000, 2 bodies, N-body physics in plain Python | same `bench.py` | 0.016 / 0.063 / 0.155 s (5000: **22.8×** vs the M4.2 before, 11.5× vs upstream's 1.78 s) |
| 2026-11-24 | M4.3 | Body-step cost by body count, 500 iterations (ring scenario: Sun + planets) | `benchn.py`: `Simulator(QRangeStore(), initial_state(ring(n))).simulate(500)` | 2 / 8 / 32 bodies: 24 / 55 / 433 µs per body-step; build 0.12 / 0.43 / 1.79 s |
| 2026-11-24 | M4.3 | Same, numpy-vectorized physics (rejected) | same | 2 / 8 / 32 bodies: 67 / 90 / 215 µs; 2-body 5000 iterations 0.634 s. Faster only at 32 bodies, where every body recomputes the same O(N²) dt (future: compute dt once per round) |
| 2026-11-24 | M4.4 | `alembic upgrade head` (0001 → 0002) on the dev DB holding M3's real frames | `DATABASE_URL=… alembic upgrade head` | 70,014 frames backfilled with `step` in ~2 s; 0 nulls; max step 5000 |
| 2026-11-24 | M4.4 | Time-range page (`run_id`, `t_end` 20000–30000, `ORDER BY seq LIMIT 5001`), 10,002-frame run | `EXPLAIN ANALYZE` on the dev DB | before: bitmap scan on `run_id` only, 8,032 rows filtered, 5.3 ms → after: `Index Scan using ix_frames_run_id_t_end`, both bounds in the index condition, 2.5 ms |
| 2026-11-24 | M4.5 | Live stream, drop, resume (docker compose, gunicorn gthread 2×16) | figure-8, 20,000 iterations: `curl -sN --max-time 1.5 …/stream`, then `curl -sN -H "Last-Event-ID: <last id>" …/stream` | dropped at seq 7199 while running (9,000 frames written); resumed to `done`: 60,003 frames, all unique, contiguous |
| 2026-11-24 | M4.5 | Time to first data in the client vs run complete, 2 bodies × 5,000 iterations, 3 runs | Python client: `POST /runs` then read `/stream` until the first `frames` event / `done` | first frames 0.44 / 0.95 / 0.95 s · complete 1.41 / 2.39 / 1.86 s (M3: data only after the run, 5.8–6.8 s). First-frame latency is mostly the worker's 1 s idle poll |

## 12. Working process

- **Sequential by default.** One milestone at a time, on branch `m<N>-<slug>` off `main`. Commit per task. At the end:
  push, open a PR on `origin`, wait for CI green (M1+), merge to `main`, then start the next milestone from `main`.
- **Parallel only for the pairs in §10's parallel table** (M5 ∥ M6, M7 ∥ M8), and only when the developer
  chooses to. Create a second worktree with `scripts/worktree.sh <slot 1-4> <branch>` (it sets unique ports and a
  compose project name in that worktree's `.env`). Open it in its own VS Code window and run `claude` there. Each side
  edits only the files listed for its milestone. Merge the earlier-numbered one first, then rebase the other.
- **After each task (same commit):** set its Status in §10, add any numbers to §11, and update the README section for
  that area when reviewers would notice the change.
- **When a milestone merges (every time, same PR):** add its entry to `BUILT_HISTORY.md` by following that file's
  "How to add an entry" section (template + rules). That moves its §10 section and §11 evidence rows out of this file.
  Update the README's results and "What changed" sections. Only then merge.
- **Dependency PRs (Dependabot or manual):** merge only when **every** check is green, Docker build included. The
  Rust job uses the latest toolchain, so only the Docker build catches a too-old pinned image. Merge toolchain/image
  bumps first, then click "Update branch" on the others so CI re-runs on top of them. After merging, add a line to the
  "Dependency updates" log in `BUILT_HISTORY.md`, and update §4 if a major version changed.
- **Decisions:** a non-obvious choice gets one line in the PR description, and in §4 if it changes the stack.
- **Stop at each milestone boundary.** Summarize what was built, how to verify it, and what's next. Wait for the
  developer's go-ahead before starting the next milestone.

## 13. Conventions

- **General:** small commits that keep the app runnable · Conventional Commits (`feat(api):`, `fix(sim):`,
  `perf(store):`, `ci:`, `docs:`) with the *why* in the body · no dead or commented-out code · config from env vars only.
- **Python:** type hints on new code · ruff (line 100) · `logging`, never `print` · Pydantic only at API boundaries,
  plain dicts in the sim hot path · pytest in `app/tests/`.
- **Tests: every test must be proven to catch what it claims to catch.**
  - **New behavior or bug fix → red-green.** Write the test first and run it against the code *without* the change:
    it must **fail** (for the right reason, not an import error), then pass with the change.
  - **Behavior that already works (guards: determinism, CORS, lockstep…) → mutation check.** Deliberately break the
    code the test protects, run the test, see it **fail**, restore, see it pass. Use `scripts/mutate.py` (a JSON list
    of `{file, old, new, cmd}`; it restores files and clears Python's bytecode cache, which otherwise causes false
    "MISSED" results). Put the mutation list and its output in the PR description.
  - **Record the proof** in the PR description: each new test, how it was proven (red-green or mutation), and the
    failing output line.
  - **Comprehensive means:** happy path, every error/validation branch, boundaries (empty, min/max, off-by-one),
    and every public function/endpoint/query form touched. Ask "what could break here that no test would notice?"
  - Physics tests assert invariants with tolerances (energy/momentum drift, determinism), never exact trajectories.
    API tests run against real Postgres. Tests never depend on order, network, wall clock or shared state.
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
- DO NOT merge a milestone without moving it to BUILT_HISTORY.md (§12).
- DO NOT add markdown files. Docs live in this file, README and BUILT_HISTORY.md only.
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
Builds in Docker · `make check` green · tests for new behavior, each **proven** by red-green or a mutation check (§13)
and listed in the PR · §10 Status and §11 Evidence updated · README updated when reviewer-visible · commit message
explains why.
