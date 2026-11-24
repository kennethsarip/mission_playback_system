# WS-B — Data & Jobs (deep): storage, background runs, streaming API

> Status: ☐ todo · ◐ in progress · ✅ done. Update it in the same commit as the task.

**Goal:** move runs out of the request path into a scalable worker tier, store results as queryable time series,
and stream them live. This is the backbone of the headline feature.
**Languages:** Python (Flask 3, SQLAlchemy 2, Pydantic v2, Alembic), SQL (Postgres 16).
**Skills shown:** API design, relational modeling, job queues and concurrency, streaming, failure handling.
**Owns:** `app/app.py`, `app/api/**`, `app/db/**`, `app/jobs/**`, `app/worker.py`, `app/migrations/**`,
`app/tests/test_api*.py`, `app/tests/test_jobs*.py`. Also `docker-compose.yml` and `app/requirements.txt` **in Phase 1 only**.

## Depends on
| Needs | From | Until it's on `main` |
|---|---|---|
| A8 `simulate(on_frame=…)` | WS-A | Worker reads `store.store` after the run and emits frames from it (same shape) |
| A4 `DEFAULT_SCENARIO` | WS-A | Copy the current `modsim.data` into the preset, with a comment |
| A7 N-agent simulator | WS-A | Validate 1..32 agents, but only the 2-body preset runs |
| A9 `run_stats` | WS-A | B12 waits (Phase 3) |

## Provides
| ID | Interface | Used by |
|---|---|---|
| B2 | `create_app()` factory. `app:app` stays importable | C4 telemetry |
| B4 | `worker.py` process + `runs.traceparent` column | C5 tracing, C8 scaling |
| B3, B6, B7, B9, B10 | The **API contract** below | WS-D |

## Starting point (as cloned)
`POST /simulation` runs the whole sim inside the request. The result is saved as **one JSON string in one SQLite row**.
`GET /simulation` returns only the latest run. No validation. Hardcoded CORS.

## Data model (Postgres)
```text
runs    id uuid PK · status enum(queued,running,succeeded,failed,cancelled) · scenario jsonb · iterations int · seed int
        · sweep_id uuid NULL FK · error text NULL · stats jsonb NULL · traceparent text NULL · cancel_requested bool
        · created_at · started_at NULL · finished_at NULL · worker_id text NULL · heartbeat_at NULL
frames  run_id FK · agent_id text · seq int · t_start float8 · t_end float8 · state jsonb
        PK(run_id, agent_id, seq) · INDEX(run_id, t_start)
sweeps  id uuid PK · base_scenario jsonb · param_path text · values jsonb · created_at
```
State machine `queued → running → succeeded | failed | cancelled`. Only the claiming worker transitions a run.
Frames are inserted in batches of `FRAME_BATCH_SIZE` (100), followed by `NOTIFY run_<id>, '<last_seq>'`.

## API contract (v1): WS-D builds against this. Change it here first and note it under Handoffs
```ts
type Vec3 = { x: number; y: number; z: number };
type AgentInit = { position: Vec3; velocity: Vec3; mass: number };             // mass > 0
type Scenario = { agents: Record<string, AgentInit> };                          // 1..32 agents, ids ^[A-Za-z][A-Za-z0-9]*$
type RunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
type RunSummary = { id: string; status: RunStatus; created_at: string; started_at: string|null; finished_at: string|null;
  agent_ids: string[]; iterations: number; seed: number; sweep_id: string|null; progress: { frames_written: number; t_max: number|null } };
type Run = RunSummary & { scenario: Scenario; error: string|null; stats: { energy_drift_rel: number; closest_approach: { agents: [string,string]; distance: number; t: number } } | null };
type Frame = { seq: number; agent_id: string; t_start: number; t_end: number; state: AgentInit & { time: number; timeStep: number } };
type Problem = { error: string; detail?: unknown };                             // body of every 4xx/5xx
```
| Endpoint | Request | Response |
|---|---|---|
| `GET /healthz` | — | `200 {status, db}` · `503` if DB down |
| `GET /presets` | — | `200 {presets: {id, name, description, scenario}[]}` |
| `POST /runs` | `{scenario, iterations? 1..20000 = 500, seed?}` | `202 RunSummary` + `Location` · `422 Problem` with field paths |
| `GET /runs` | `?limit=1..100 (20)&cursor&sweep_id` | `200 {items: RunSummary[], next_cursor}`, newest first |
| `GET /runs/{id}` | — | `200 Run` · `404` |
| `GET /runs/{id}/frames` | `?from_t&to_t&agent&stride=1..1000&limit=1..10000 (5000)` | `200 {frames: Frame[], next_from_t}`, ordered by `(t_start, agent_id)` |
| `GET /runs/{id}/stream` | optional `Last-Event-ID` | SSE, see below |
| `POST /runs/{id}/cancel` | — | `202 RunSummary` (no-op if terminal) |
| `POST /sweeps` | `{base, param_path e.g. "agents.Body2.velocity.y", values: number[2..20], iterations?, seed?}` | `202 {id, run_ids}` · `422` |
| `GET /sweeps/{id}` | — | `200 {id, param_path, values, runs: RunSummary[]}` |
| legacy `GET/POST /simulation` | upstream shape | Kept until WS-D migrates, then removed (B13) |

SSE: `event: status` `{status}` · `id: <last seq>` + `event: frames` `{frames: Frame[]}` (≤ 100 steps) · `event: done` ·
`event: error` `{status, error}` · `: keepalive` every 15 s. On connect, replay everything with `seq > Last-Event-ID`, then
tail live. For a terminal run, replay then `done`. Clients dedupe by `seq`.

Env: `DATABASE_URL`, `CORS_ORIGINS`, `FRAME_BATCH_SIZE`, `WORKER_CONCURRENCY`.

## Tasks
| Phase | ID | Task | Acceptance criteria | Status |
|---|---|---|---|---|
| 1 | B1 | Postgres service in compose. SQLAlchemy models. Alembic initial migration. Bump `flask-cors` to `~=6.0` (3 advisories, see WS-C) | `alembic upgrade head` on an empty DB. `/healthz` reports db ok. `pip-audit` clean | ☐ |
| 1 | B2 | `create_app()` + blueprints in `app/api/` + Pydantic models | Invalid scenario → 422 with field paths. Validator unit tests | ☐ |
| 1 | B3 | `POST /runs`, `GET /runs` (cursor pagination), `GET /runs/{id}` | API tests against real Postgres | ☐ |
| 1 | B4 | Worker: `FOR UPDATE SKIP LOCKED` claim, heartbeat, stale reclaim, graceful SIGTERM | Concurrency test: two workers never claim the same run | ☐ |
| 2 | B5 | Batched frame inserts + NOTIFY via `on_frame` | 5000-iteration run never holds all frames in memory | ☐ |
| 2 | B6 | `GET /runs/{id}/frames` with range, stride, pagination | Uses the `(run_id, t_start)` index (EXPLAIN in the PR) | ☐ |
| 2 | B7 | SSE stream: replay + LISTEN tail (poll fallback) + keepalive. gunicorn `gthread` | Reconnect with Last-Event-ID → no gaps or duplicates | ☐ |
| 2 | B8 | Cancel: the worker checks `cancel_requested` between batches | Stops within one batch | ☐ |
| 2 | B9 | `/presets`: Earth–Moon (A4), 3-body figure-8, inner solar system | Matches the contract | ☐ |
| 3 | B10 | `POST /sweeps` → N queued runs in one transaction | Bad `param_path` → 422. All runs or none | ☐ |
| 3 | B11 | `GET /sweeps/{id}` | Matches the contract | ☐ |
| 3 | B12 | Worker stores `stats` via A9 | Present on succeeded runs | ☐ |
| 4 | B13 | Remove legacy `/simulation` | No references left in `web/` | ☐ |

## Evidence
| Date | Commit | Metric | Command | Value |
|---|---|---|---|---|

## Handoffs
—

## Do not
Add Redis/Celery, migrate to FastAPI, store a run as one blob, load whole runs into API memory, or move WS-A's modules (import them).
