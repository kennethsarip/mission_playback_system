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
| Perf | `QRangeStore.__getitem__` scans every record | 500 / 2000 / 5000 iterations: 0.03 / 0.31 / **1.78 s** (quadratic) | ✅ M4.2 |
| Perf | `parse_query` spawns one subprocess per query | 20 spawns for 2 bodies (~0.09 s warm), grows with agent count | ✅ M6.3 |
| Backend | Whole run runs inside the request; saved as one JSON string in one SQLite row; only the latest run is retrievable | `app/app.py` | ✅ M3, M4 |
| Platform | No CI, no lint, no tests beyond doctests (which run on import); `flask run --debug` as root | `app/Dockerfile`, `app/store.py` | CI/lint/tests ✅ M1 · containers ✅ M6.5 |
| Security | 24 known-vulnerable npm packages (2 critical, 14 high) + 3 advisories in `flask-cors` 5.0.1 | §11 | ✅ M1.6 (now 0) |
| Frontend | Body1/Body2 hardcoded (~200 duplicated lines); results only after completion; no loading/error states | `web/src/*.tsx` | ✅ M5 (dead `agentId == "time"` check removed in M1) |

*A "vulnerability" is a publicly disclosed security flaw (CVE/advisory) in a specific version of a third-party
package. Upgrading to a patched version removes it. Notable ones here: XSS in the Plotly/MapLibre charting stack;
the Vite/esbuild dev server letting any website read its responses and local files; open redirects in React Router;
prototype pollution in lodash; CORS handling flaws in flask-cors.*

## 4. Tech stack & settled decisions

| Layer | Choice | Why (don't revisit without a reason in the PR description and this table) |
|---|---|---|
| Sim | Python 3.12, drift-kick-drift leapfrog, adaptive dt (✅ M2), N bodies in plain-float arithmetic (M4.3: numpy's per-call cost dominated at ≤ 32 bodies) | Keep Sedaro's state-manager design; fix it, don't rewrite it |
| Query parser | Rust 2021 + LALRPOP 0.23, called as a subprocess (**batched** since M6.3: one process per simulation build). The Docker builder is `rust:1.99`. **Must stay ≥ 1.85**, because dependencies now use Rust's 2024 edition | Most of the speed win without a build-system change (no PyO3) |
| API | **Flask 3** + SQLAlchemy 2 + **Pydantic v2**, gunicorn `gthread` | Respects existing code. FastAPI is a big rewrite for little product gain |
| Storage | **Postgres 16**: `runs`, `frames`, `sweeps`; Alembic migrations | Concurrent writers, range queries, `LISTEN/NOTIFY` |
| Jobs | **Postgres as the queue** (`SELECT … FOR UPDATE SKIP LOCKED`) + a worker process | One dependency, and queue state is transactional with run state. No Celery/Redis |
| Live data | **Server-Sent Events** with `Last-Event-ID` resume | Data flows one way, and resume comes free. No WebSockets |
| Frontend | React 18, Vite 7, TS 5, React Router 7, Radix Themes, react-plotly + plotly.js 4 (titles must be `{ text }` objects); native `EventSource`. Tests: Vitest 4 + Testing Library; lint: ESLint 9 | Keep the existing stack; no state library |
| Observability | OpenTelemetry → Jaeger (opt-in compose profile); `py-spy` flamegraphs | Evidence for the performance claims |
| CI | GitHub Actions (checkout/setup-node/setup-uv v7): python, rust, web, docker, audit jobs. Python tools: pytest 9, ruff 0.17, pip-audit 2.10 | Production-MR quality bar |
| Security | Non-root slim multi-stage images (since M6.5: read-only root FS, all capabilities dropped, `no-new-privileges`, static web on `nginx-unprivileged`); `pip-audit`/`npm audit`/`cargo audit` + Dependabot | Cheap, visible wins. A full threat model is future work |
| Clustering | Docker Compose `--scale worker=N`; Kustomize manifests on `kind` | Reviewers can run it locally. kind is first to cut |
| Local tooling | `uv` for Python (host has 3.14: **always pin 3.12**), cargo, npm, Docker. Python deps: pip-tools layout, `requirements*.in` → `uv pip compile --universal` → pinned `requirements*.txt` (M6) | Reproducible installs, and Dependabot's `pip` ecosystem understands the layout |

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
  bench.py              Simulator build/step benchmark: the source of §11's sim numbers
  test.py               Manual smoke script (superseded by app/tests/)
  query_tutorial.md     Upstream tutorial for the query language
  tests/                pytest suite (conftest: throwaway Postgres DB per session, emptied per test; Flask client)
  pyproject.toml        ruff + pytest config
  requirements*.in      hand-edited deps (runtime · dev: pytest, ruff, pip-audit) → `make lock` → pinned requirements*.txt
  presets.py            Earth–Moon, figure-8, inner solar system (served by GET /presets)
  settings.py           env settings shared by API and worker (FRAME_BATCH_SIZE)
  gunicorn.conf.py      API server: gthread workers (each SSE stream holds a thread)
  telemetry.py          OpenTelemetry: per-app TracerProvider, Flask + per-engine SQL spans (off unless OTLP endpoint set),
                        W3C traceparent in/out so the worker continues the POST's trace
  (planned) stats.py
queries/                Rust query parser: LALRPOP grammar → JSON AST on stdout
web/src/                React app. config.ts holds API_URL from VITE_API_URL · routes.ts · index.tsx (router)
  api/                  types.ts (mirrors §8) · client.ts (the only HTTP code; errors → ApiError/Problem)
  scenario/draft.ts     builder form model: validation, 422 placement (pure)
  playback/             runBuffer.ts (frames by step, outside React) · clock.ts (pure) · series.ts (thinning, derived values)
  hooks/                useScenarioBuilder · useRunStream (SSE) · useBufferVersion · usePlaybackClock · useRunPlayback · useThrottled
  pages/                ScenarioBuilderPage (/) · PlaybackPage (/runs/:id)
  components/           AgentFields · TextInput · PlaybackControls · TrajectoryPlot · TimeSeriesPlot
  test/                 FakeEventSource for hook/page tests
scripts/worktree.sh     Creates a worktree for a parallel step (§12)
docker-compose.dev.yml  `make dev` override: source mounts, gunicorn --reload, Vite dev server
scripts/mutate.py       Mutation check: proves a test fails when its behavior breaks (§13)
scripts/profile.sh      `make profile`: py-spy flamegraph of a sim workload in Docker (any git ref) → files/perf/
scripts/perf_shares.py  Per-function sample shares from a profile's `.folded` stacks
Makefile                lint / test / audit / check / fmt / up (§6)
.github/                ci.yml (Rust, Python, web, audit, Docker jobs) · dependabot.yml
BUILT_HISTORY.md        Merged milestones + dependency updates: decisions, findings, evidence (template inside)
files/perf/             Flamegraphs (.svg) + collapsed stacks (.folded) from `make profile`
files/design/           Visual references for M9.1 (font/colour/layout target); not shipped in the UI
(planned) infra/k8s/
```

## 6. Commands

```sh
cp .env.example .env && docker compose up --build            # production mode: web http://localhost:3030 · api :8000
make dev                                                     # same stack with hot reload (docker-compose.dev.yml)
cd queries && cargo build --release && cargo test            # build the parser before running the sim locally
cd app && uv run --no-project --python 3.12 python test.py   # from app/ (parser path is ../queries/…)
cd web && npm install && npx tsc --noEmit
make check                                                   # lint + test + audit: every CI job except the Docker build
make db                                                      # start the compose Postgres (make test-py does this; tests use a throwaway DB on it)
make fmt                                                     # auto-format Python and Rust
make lock                                                    # re-pin app/requirements*.txt after editing the .in files
make obs                                                     # the stack + Jaeger (http://localhost:16686), tracing on
make profile                                                 # py-spy flamegraphs → files/perf/ (Docker)
make up                                                      # docker compose up --build (production mode)
make check-images                                            # every built image declares a non-root USER (CI)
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
- `POST /runs` sends `NOTIFY runs_queued` in its insert transaction. Idle workers `LISTEN` and claim at once; a 5 s
  poll is the fallback (reclaimed runs, a missed notification, a broken listen connection).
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
  (one `--batch` call) into a JSON AST (`Base | Prev | Root | Agent | Access | Tuple`). Each query is compiled into a
  getter or setter closure, and `schedule()` runs the dependency fixpoint **once** to fix each agent's order in
  `sim_graph`: sweep the list, run whatever's inputs are produced, repeat. A sweep that runs nothing is a deadlock
  error, raised at build, as are producing `prev!`/a tuple and a non-tuple `consumed`.
- **Run:** `simulate()` loops over agents. For each, it reads the universe snapshot at its time t with
  `store.before(t)` (every agent's last committed state, ranges with `low < t ≤ high`), once per round when all agents
  share t (lockstep), since steps committed this round start at t and are excluded. Then `step()` runs the
  agent's compiled state managers in their scheduled order. An input with no value, or a manager returning `None`,
  is an error naming it. The result is written as `store[t, t_next] = newState`.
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
(M0–M5 and T1 so far). What remains is below. Each milestone ends with something that works end-to-end, is built on
branch `m<N>-<slug>`, and merges to `main` via a PR with green CI. Status: ☐ todo · ◐ in progress · ✅ done.

| # | Milestone | Working result at the end | Depends on | Status |
|---|---|---|---|---|
| M6 | Prove performance & harden | Traces in Jaeger, before/after profiles, faster build, production-mode hardened containers | — | ☐ |
| M7 | History, compare, sweeps | Browse past runs, overlay two, run a parameter sweep | M5 | ☐ |
| M8 | Scale | Multiple workers benchmarked; kind cluster survives killed pods *(first to cut)* | M6 | ☐ |
| M9 | Ship | Polish, a11y, legacy removed, README write-up, video, zip | all | ☐ |

**What can run in parallel** (two worktrees, §12): only pairs that touch **disjoint files** and meet at a
stable interface.

| Pair | Why it's safe | Meeting point | Merge first |
|---|---|---|---|
| **M7 ∥ M8** | M7 is sweeps/stats + new pages. M8 is `infra/**` + benchmark scripts | Sweeps API (M7.2) feeds M8's benchmark, so M8.1 runs last | M7 |

The API contract (§8) is frozen as of M4; M6–M7 build on it.

**Cut order if behind:** M8.2 kind → M7.5 sweep UI → M7.4 compare → M7.1 stats.
**Never cut:** M6.1–M6.2.

---

### M6 — Prove performance & harden
**In plain terms:** two things a production team would ask for. First, *evidence*: tracing shows where time goes
in a single run, across API → database → worker → simulator, and flamegraphs compare before vs after the speedups.
Second, *production-grade containers*: no debug server, not running as root, small images.
**Before → after:** two log lines → a full trace per run in Jaeger · "it's faster" → measured before/after with
flamegraphs · debug server as root in ~1 GB images → gunicorn as a non-root user in slim images.
**Files:** `app/telemetry.py`, `app/requirements.txt`, `app/simulator.py`, `app/modsim.py`, `app/worker.py`,
`app/api/runs.py`, `queries/src/main.rs`, `app/Dockerfile`, `web/Dockerfile`, `docker-compose.yml` (+ a dev override),
`Makefile`, `files/perf/`.

| ID | What we'll do, concretely | Done when | Status |
|---|---|---|---|
| M6.1 | **Tracing setup.** `app/telemetry.py` configures OpenTelemetry: automatic spans for every Flask request and SQL query, exported to Jaeger. Jaeger runs only when asked (`docker compose --profile obs up`), so the default stack stays light | Jaeger shows a request with its SQL spans | ✅ |
| M6.2 | **One trace per run, end to end.** The API saves the trace id on the run row (`traceparent`). The worker continues that trace and adds spans `sim.build`, `sim.step` (per batch) and `db.frames.insert` | A single trace shows POST → queue wait → simulation → inserts | ✅ |
| M6.3 | **Faster simulator start-up.** Today every query spawns the Rust binary separately (20 spawns for 2 bodies, growing with every body added). The binary gains a batch mode (JSON array of queries in → JSON array of results out), and Python sends all unique queries in one call and caches them. Binary path via `QUERY_PARSER_BIN` | Build time stays flat as the body count grows (§11) | ✅ |
| M6.4 | **Flamegraphs, before and after.** `make profile` runs a fixed scenario under `py-spy` and saves an SVG flamegraph to `files/perf/`. It's run on the original code (commit `e221a6f`, in a temporary worktree) and on the current code | §11 rows + images ready for the README | ✅ |
| M6.5 | **Production containers.** API already on gunicorn since M4.5 (no `--debug`); worker separate, healthchecks with `depends_on: service_healthy`. Images are multi-stage: Rust compiled in a builder, shipped on `python:3.12-slim` without compilers. A non-root `USER`. The web image serves a static build via unprivileged nginx. Hot-reload dev mode moves to a compose override (`make dev`) | `id -u` ≠ 0 in every container. Image sizes before/after in §11 | ✅ |
| M6.6 | **Worker wakes on new runs.** `POST /runs` sends `NOTIFY runs_queued` in its insert transaction. The worker `LISTEN`s and claims at once instead of polling every 1 s, which is most of today's first-frame latency. The poll stays as a slow fallback for reclaimed runs and missed notifications | Queue wait (`created_at` → `started_at`) before/after in §11 | ✅ |
| M6.7 | **Compile each agent's step at build time.** Today `step()` re-runs the dependency fixpoint every step and `find()` walks the query AST on every call. `Simulator.__init__` runs the fixpoint once to fix each agent's state-manager order (same deadlock error, now raised at build) and turns each query AST into a closure. Same scheduler semantics and query language | Frames bit-identical to before for every preset. Step cost before/after in §11 | ✅ |
| M6.8 | **One snapshot read per round.** Bodies are in lockstep, so each round they all read the same universe, yet `simulate()` calls `read(t)` and merges N dicts for every agent, O(N²) per round. Read once per round when all agents share `t`, and per agent otherwise | Frames bit-identical. 8/32-body step cost before/after in §11 | ✅ |
| M6.9 | **Timestep once per round.** Every body repeats the all-pairs free-fall minimum, so the dt costs O(N³) per round (32 bodies: 433 µs/step vs 215 µs for M4's numpy version). A `Clock` agent computes it once from the snapshot and bodies read `agent!(Clock).timeStep`. `agent!` reads the previous snapshot, so the clock produces the *next* round's dt. Not exposed as a body: §8 is updated first if any response changes | Lockstep + energy tests pass for 2/8/32 bodies. 32-body step cost before/after in §11 | ✗ dropped |

M6.6–M6.9 follow the rule "measure before optimising": each starts from an M6.4 profile. Any whose target is under 10% of
the profiled time is dropped, with the reason noted here.

**M6.4 gate (share of `simulate()`, `files/perf/after-2-bodies-50000` / `after-32-bodies-500`):** all four kept.
M6.7's interpretive overhead (`find` + `run_sm` + `step` + `put`) is ~55% / ~15%. M6.8's `read` is 14.7% / 10.2%.
M6.9's `timestep_manager` is 6.9% / 62.6%; a Clock adds one agent step per round, so 2-body runs must not regress.
M6.6 targets queue wait, not CPU. Also seen: `store.py` imports `doctest` at module level, about half of a short
process's start-up (once per process, not per run).

**M6.9 dropped (developer's call, 2026-11-24).** A Clock in lockstep can't deliver a fresh dt: `agent!` reads only
steps that start before the reader's t, so bodies would get the previous round's dt (changes the physics), unless the
Clock lives at step midpoints (t + dt/2, with per-agent initial-state storage). Either way 2-body runs would get
~30–40% slower (a third agent step per round). The better design found: bodies consume the absolute queries
`(agent!(A), agent!(B), …)` so every body's `timestep_manager` has identical inputs, and the engine computes such a
snapshot-only manager once per round, bit-identical and with no API change. It's the future work if 32-body runs matter
(timestep = 63% of a 32-body run).

**You verify:** `make obs`, run something, open Jaeger at `localhost:16686`, and click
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
| M9.1 | **Polish + accessibility.** Restyle to the references in `files/design/` (`ref-sedaro-simdevops.png`, `ref-c2-telemetry-dashboard.png`): dark near-black panels with thin borders, uppercase letter-spaced small-caps labels, monospace for values/IDs/timestamps, a teal/green accent with amber for warnings, dense grid of bordered chart panels. Consistent layout and spacing, responsive down to laptop widths, an automated axe accessibility check in the test suite | No axe violations on the main pages | ☐ |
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
| 2026-11-24 | `7aa5a75` | M6.3 before: simulator build, 2 / 8 / 32 bodies (ring scenario), best of 5 | `cd app && uv run --no-project --python 3.12 python bench.py build 2 8 32 --repeat 5` | 61.1 / 257.4 / 1074.4 ms (10 spawns per body) |
| 2026-11-24 | M6.3 | M6.3 after: same | same | **3.7 / 4.3 / 8.8 ms** (1 spawn per build; 16× / 60× / 122×) |
| 2026-11-24 | `7aa5a75` | step cost baseline for M6.7–M6.9: 2 / 8 / 32 bodies × 500 iterations, best of 3 | `cd app && uv run --no-project --python 3.12 python bench.py step 2 8 32` | 8.1 / 16.3 / 165.5 µs per body-step (0.008 / 0.065 / 2.649 s) |
| 2026-11-24 | M6.4 | where `simulate()` spends its time, original vs now (2 bodies × 5000) | `make profile`, then `python3 scripts/perf_shares.py files/perf/<name>.folded --within simulator.py:Simulator.simulate` | before (`e221a6f`): `QRangeStore.__getitem__` (the linear scan) 86% self · after (`after-2-bodies-50000`): no store function above 8.1% self |
| 2026-11-24 | M6.4 | M6.6–M6.9 gate: shares of `simulate()`, 2 bodies × 50000 / 32 bodies × 500 | same, on `after-2-bodies-50000` / `after-32-bodies-500` | `find` 30.6 / 6.6% self · `run_sm` 14.1 / 6.9% · `read` 14.7 / 10.2% incl · `timestep_manager` 6.9 / 62.6% |
| 2026-11-24 | M6.7 | step cost, old engine (`e009184`) vs compiled, 2 / 8 / 32 bodies × 2000 iterations, best of 5, two alternating rounds | `bench.py step 2 8 32 --iterations 2000 --repeat 5` in a worktree of each | 8.9–9.6 / 20.5–22.0 / 124–128 → **6.8–7.0 / 17.5–18.1 / 122–125 µs** per body-step (−25% / −16% / ~0%: 32 bodies is dominated by the timestep, M6.9) |
| 2026-11-24 | M6.7 | frames unchanged | `tests/test_sim_golden.py`: SHA-256 of every frame for 3 presets + an 8-body ring, 300 iterations | bit-identical |
| 2026-11-24 | M6.8 | step cost, per-agent reads (`6d3f400`) vs one read per lockstep round, same method as M6.7 | same | 6.6–6.7 / 19.8–20.2 / 123–128 → **6.0–6.1 / 15.0–15.2 / 107–113 µs** per body-step (−9% / −24% / −11%); golden frames unchanged |
| 2026-11-24 | M6.7+M6.8 | step cost, pre-M6.7 engine (`e009184`) vs both, one alternating A/B session | same | 8.4–8.7 / 20.9–21.7 / 128–130 → **6.2–6.4 / 15.0–15.1 / 107–108 µs** per body-step (**−26% / −29% / −17%**) |
| 2026-11-24 | M6.1 | a traced request in Jaeger | isolated compose project with `--profile obs` and `OTEL_EXPORTER_OTLP_ENDPOINT=http://jaeger:4318`, then Jaeger's `/api/v3/traces?query.service_name=sedaro-nano-api` | `GET /runs` 8.3 ms → child `SELECT` 2.3 ms; `GET /runs/<id>` → `SELECT`; no `/healthz` traces despite polling |
| 2026-11-24 | M6.2 | one run (Earth–Moon × 5,000) as one trace | `make obs`-equivalent isolated project, `POST /runs`, then Jaeger `/api/v3/traces?query.service_name=sedaro-nano-worker` | 1 trace, 261 spans, API + worker: `POST /runs` → `queue.wait` 848 ms → `run.execute` 851 ms = `sim.build` 1.9 ms + 51 × (`sim.step` + `db.frames.insert`) |
| 2026-11-24 | M6.2 | where a run's time goes in production (same trace) | sum of span durations by name | **`db.frames.insert` 723 ms (85%)** of which `INSERT` SQL 365 ms, `SELECT`s 61 ms, ~300 ms Python-side; `sim.step` 122 ms (14%) |
| 2026-11-25 | M6.6 | queue wait on an idle worker, 10 runs submitted one at a time | isolated compose project; script: `POST /runs` (50 iterations), wait for `succeeded`, `started_at − created_at` | 1 s poll: median **657 ms**, max 722 → `LISTEN runs_queued`: median **7 ms**, max 9 |
| 2026-11-25 | M6.5 | image sizes, before (`e5a2da6`) → after | `docker images` after `docker compose build` | app/worker/migrate **1.74 GB → 315 MB** (`python:3.12` → `-slim`, no compilers) · web **2 GB → 97.9 MB** (Vite dev server + host `node_modules` → static build on nginx) |
| 2026-11-25 | M6.5 | process users, before → after | `docker compose exec <svc> id -u` before; `docker compose top` after | app, worker, web: uid **0** → app/worker **10001**, nginx (master too) **101**, Postgres 70; `make check-images` passes |
| 2026-11-25 | M6.5 | hardened stack works end to end | isolated project: `docker compose up --build --wait`, a run, its stream, `/runs/<id>` on the web port, CORS | all healthy; figure-8 × 2000 streamed (21 frame events + `done`); SPA route 200; security headers set; assets `immutable`; no errors in logs |

## 12. Working process

- **Sequential by default.** One milestone at a time, on branch `m<N>-<slug>` off `main`. Commit per task. At the end:
  push, open a PR on `origin`, wait for CI green (M1+), merge to `main`, then start the next milestone from `main`.
- **Parallel only for the pairs in §10's parallel table** (M7 ∥ M8), and only when the developer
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
