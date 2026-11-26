# Sedaro Nano: Live Mission Playback

> Take-home submission for Sedaro.

![The run dashboard: a five-body inner solar system replaying on one clock](files/screenshots/run.png)

## TL;DR
Sedaro Nano ran a two-body simulation synchronously inside an HTTP request, stored the whole result as one JSON
string, and showed it only after it finished. Its physics also drifted badly: one body ignored gravity and the
timestep was stuck at 100.

I turned it into **live mission playback**:
- Build a 1–32-body scenario, with a live preview of its starting state.
- Launch it as a background job; a worker tier runs it from a Postgres queue.
- Watch it stream into the browser as it computes, with play/pause/scrub/speed on one shared clock.
- Browse past runs, compare two on one clock, and sweep a parameter across up to 20 runs.

Underneath: correct, reproducible physics (energy error 8.7 % → 0.00087 %), frames stored as rows and streamed
over Server-Sent Events, end-to-end tracing, CI on every push, hardened non-root containers, and 541 tests, each
proven to fail when the behaviour it guards breaks.

## Run it
```sh
cp .env.example .env
docker compose up --build        # web http://localhost:3030 · api http://localhost:8000
```
This starts Postgres, applies migrations, then the API, one worker and the web app, in production mode: the web
app is a static build served by nginx, and every container runs as a non-root user on a read-only filesystem.
`make dev` runs the same stack with hot reload instead. Open http://localhost:3030, pick
a preset (or build your own 1–32-body scenario) and press **Run simulation**: the run page draws the orbits as they're
computed. Pause, drag the timeline, change speed, or tick **Follow live**. The API works on its own too:
`POST /runs`, then `curl -N localhost:8000/runs/<id>/stream`. Add workers with `docker compose up --scale worker=3`.
**Tracing:** `make obs` runs the same stack plus Jaeger, with tracing on. Open http://localhost:16686 and pick
`sedaro-nano-worker`: each run is one trace, from the `POST` through the queue and every frame batch.
**Scaling:** `scripts/bench_sweep.sh` times one 20-run sweep with 1 worker vs 4 on the running stack.
**Demo data:** `make demo` seeds three runs and a five-value sweep, so every page has something to show.

| Builder with live preview | Sweep: one run per value |
|---|---|
| ![Builder](files/screenshots/builder.png) | ![Sweep](files/screenshots/sweep.png) |
| **Run history** | **Compare two runs on one clock** |
| ![History](files/screenshots/history.png) | ![Compare](files/screenshots/compare.png) |

## How it fits together
```
 Browser (React)  ── POST /runs, /sweeps ──▶  API (Flask + gunicorn)  ── insert run, NOTIFY ──▶  Postgres
   builder · playback · history                validate (Pydantic) → 202                     runs · frames · sweeps
   compare · sweep pages                        SSE: replay stored frames,                     (the runs table is
        ▲                                            then tail live  ◀── LISTEN/NOTIFY ────────   the job queue)
        └──── GET /runs/{id}/stream (SSE) ──────────┘                                                ▲   │
                                                                     Worker(s): claim (SKIP LOCKED),  │   │
                                                                     simulate, insert frames in       ┘   ▼
                                                                     batches of 100 steps + NOTIFY ◀──────┘
```
The worker tier takes simulations out of the HTTP request and scales horizontally. Frames as rows make runs
queryable by time range and streamable. SSE gets data to the browser as it's computed, and the playback clock lets
the user control time.

## What changed and why
[`BUILT_HISTORY.md`](BUILT_HISTORY.md) has the detail of every milestone: decisions, surprises and evidence.

### Simulation correctness & performance
- **Before:** Body1 (Earth) ignored gravity and slid 74.85 units off in a straight line, dragging the Moon's orbit with it, the timestep was stuck at 100, and a run got quadratically slower with length (5,000 iterations: 1.78 s).
- **After (physics):**
  - Both bodies attract each other.
  - Steps adapt to the orbit: about 314 per orbit, based on the free-fall time.
  - A second-order symplectic integrator (drift-kick-drift leapfrog) keeps energy constant to **0.00087 %** over 17 orbits, where it drifted **8.7 %** before.
  - Runs are byte-for-byte reproducible.
  - Tests check conservation of energy and momentum, a stable orbit shape and determinism.
  - Two latent bugs fixed: a magic `t - 0.001` lookup that breaks with small steps, and a grammar typo that accepted `_` in names.
- **After (N bodies):** any scenario of 1–32 bodies, each attracted by all the others. The step size is the
  shortest free-fall time over every pair, so all bodies stay in lockstep. A three-body figure-8 returns to its
  starting shape after one period. Presets: Earth–Moon, the figure-8, and the inner solar system.
- **After (performance):** 5,000 iterations take **0.155 s instead of 3.5 s** (22.8×), growing linearly instead of
  quadratically. The store now binary-searches instead of scanning every record, and the physics uses plain floats
  (numpy's per-call overhead dominated with 3-vectors).
- **After (M6, measured with flamegraphs):** a simulation builds in **3.7–8.8 ms instead of 61–1,074 ms** (2–32
  bodies), because all its queries are parsed in one Rust process instead of one process per query. Each agent's
  step is compiled once (query closures and a fixed state-manager order) instead of re-interpreted every step, and
  bodies in lockstep share one snapshot read per round. Together that's **−26% / −29% / −17% per body-step at 2 / 8 / 32
  bodies**, with frames bit-identical (a golden test hashes every frame). `make profile` records the before/after flamegraphs
  in `files/perf/`.
- **Why it matters:** a live playback of wrong physics is worse than no playback.

### Data & background jobs
- **Before:** each run executed inside the HTTP request and was saved as one JSON string in one SQLite row. Only the latest run could be retrieved.
- **After:**
  - `POST /runs` validates the scenario, queues it in Postgres and answers `202` in ~10 ms. A separate **worker**
    process runs it. Every run is listed with its status (`GET /runs`, paginated), not just the latest.
  - Each step is stored as a row per agent (`frames`), ready to be queried by time range and streamed.
  - Workers claim runs with `SELECT … FOR UPDATE SKIP LOCKED`, so any number can share the queue without running a
    run twice. A killed worker's run is detected by its stale heartbeat and finished by another worker. Stopping a
    worker lets it finish its current run first.
  - Every request error comes back as JSON naming the bad field, e.g. `scenario.agents.Moon.mass`.
  - Frames are written in batches **while the run computes** and pushed to the browser over Server-Sent Events.
    First data arrives in under a second. A dropped connection resumes exactly where it left off
    (`Last-Event-ID`), with no gaps or duplicates.
  - A long run never sits in memory: the simulator forgets steps no body can read any more, and the worker
    flushes every 100 steps.
  - Runs can be cancelled (partial results are kept). Past runs can be paged by time range and thinned for
    long runs (`GET /runs/{id}/frames`).
  - Each finished run carries **quality stats**: its energy drift (how far total energy wandered, i.e. how
    accurate the integration was) and its closest approach between any two bodies. The worker accumulates them
    as it streams, so the run is never read back to compute them.
  - **Sweeps** (`POST /sweeps`): one scenario run 2–20 times with one parameter varied (e.g. the Moon's starting
    speed). Every derived scenario is validated first, and all its runs are queued in one transaction, or none.
- **Why it matters:** runs survive restarts, scale across workers, and can be queried by time range.

### Platform: CI, observability, security, deployment
- **Before:** no CI, no tests beyond doctests, a debug server running as root, only two timing log lines, and 28 known-vulnerable dependencies (24 npm, 3 Python, 1 Rust warning).
- **After:**
  - Every push and PR runs lint, tests, a dependency audit and a Docker build in GitHub Actions. `make check` runs the same checks locally.
  - Dependencies are at **0 known vulnerabilities**. That took major upgrades (Vite 7, React Router 7, Plotly 4), plus a fix for chart titles that Plotly 3+ would otherwise have silently dropped.
  - Dependabot keeps all five ecosystems current.
  - Every test is proven to catch what it claims: written to fail first, or checked by deliberately breaking the code it guards (`scripts/mutate.py`).
  - Python dependencies are pinned in lockfiles (`requirements*.in` → `make lock` → `requirements*.txt`).
  - **OpenTelemetry tracing**, exported to Jaeger (`make obs`). A run is **one trace from the click to the last
    frame**: `POST /runs` → `queue.wait` → `run.execute` → `sim.build`, then a `sim.step` and a `db.frames.insert`
    (with its SQL) per batch, across the API and the worker. The run row carries the W3C `traceparent` between
    them. Tracing is off unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set. Health checks, idle queue polling and
    heartbeats are never traced, so they don't bury real runs.
  - The trace showed where production time goes: a 5,000-step Earth–Moon run spends **85% writing frames** and 14%
    simulating, and waited up to a second in the queue first. Idle workers now `LISTEN` for new runs instead of
    polling every second: queue wait **657 → 7 ms** (median of 10).
  - **Production containers:** no debug or dev servers, and nothing runs as root. Images are multi-stage (Rust
    compiled in a builder, shipped on `python:3.12-slim` without compilers; the web app built once and served by
    unprivileged nginx). That cut them from **1.74 GB to 315 MB** (API/worker) and **2 GB to 98 MB** (web).
    Containers run with a read-only root filesystem, every Linux capability dropped and `no-new-privileges`, and
    start in order on healthchecks. CI fails if an image doesn't declare a non-root user.
  - **Scaling, measured:** the same 20-run sweep takes 17.4 s with 1 worker and 8.7 s with 4 (2.0×). It's
    sublinear because every worker writes frames to one Postgres, and workers wait on it about half the time.
- **Why it matters:** this is the production-MR quality bar, and performance claims are backed by traces and profiles.

### Frontend: scenario builder & live playback
- **Before:** a hardcoded two-body form, with results visible only after the run finished.
- **After:** an N-agent **scenario builder** (presets, 1–32 agents, names checked as you type, server errors shown
  on the field they name) and a **live playback page**. Orbits draw themselves as frames arrive over SSE, and one
  playback clock drives the 3D trajectories and the speed and distance panels: play/pause, scrub, 0.25–8×, follow live.
  Restarting the API mid-run loses nothing (the stream resumes from `Last-Event-ID`). Scrubbing ahead of the data
  fetches just that window from `/frames`, and long runs load a thinned overview first.
- **Look and accessibility (M9.1):** a single design system after Sedaro's own dashboards: a sidebar shell,
  bordered near-black panels, uppercase letter-spaced labels, IBM Plex Mono for every number and ID, teal for
  action and amber for warnings. The run page is a one-screen dashboard (status strip, 3D trajectory, speed and
  distance, docked controls). The builder shows a **live preview** of the starting positions and velocities as you
  type. axe finds **0** WCAG A/AA violations on the main pages in a real browser (contrast included), and every
  page test runs axe, so CI fails on a regression.
- **Run history** (`/runs`): every run, newest first, paged with the API's cursors. It shows status, bodies, created
  time, iterations and the energy drift, with high drift flagged, and links each run to its playback.
- **Compare** (`/compare?a=…&b=…`, or tick two runs in the history): both runs on one playback clock, at the same
  simulation time whatever their step sizes, with run B drawn dashed over run A.
- **Sweeps** (tick "Run as a sweep" in the builder): pick an agent's field and a range or a list of values, launch,
  and watch `/sweeps/:id` fill in. Each value gets a trajectory thumbnail, and energy drift and closest approach are
  charted against the value. The page follows every run over **one** SSE connection (`GET /sweeps/{id}/stream`),
  and "Compare extremes" opens the first and last values on one clock.
- **How:** frames go into per-agent typed arrays indexed by step, outside React state. Writes by step can't
  duplicate, and a burst of batches costs one render per screen refresh. Paths are thinned to ≤ 1,500 points per body.
  With 8 bodies × 5,000 steps the page holds ~57 fps (headless Chrome, software WebGL).
- **Why it matters:** this mirrors Sedaro's Dashboards, a shared clock over streaming time-series data.

## Key design decisions
- **One headline feature, four layers.** Every change serves live playback, instead of scattered improvements. That keeps it cohesive and gives depth where it matters (data/jobs and platform).
- **Kept Flask, added Pydantic.** Respects the existing code. FastAPI would be a large rewrite with little product gain.
- **Server-Sent Events, not WebSockets.** Data flows one way. SSE gives resume-after-reconnect (`Last-Event-ID`) for free.
- **Postgres as both store and job queue** (`SKIP LOCKED`, `LISTEN/NOTIFY`). One dependency, and queue state is transactional with run state. A dedicated broker would only pay off at much higher throughput.
- **Batched query parsing instead of a native extension.** One parser process per simulation build (was one per query) gives a 16–122× faster build without changing the build system (no PyO3).
- **Scale with Compose, Kubernetes later.** Workers scale with `docker compose up --scale worker=N`. Kubernetes manifests (Kustomize on kind) were planned and then deferred for time; see below.
- **Basic security in scope:** non-root, minimal containers and dependency audits in CI. A full threat model is future work.

## Results
| Metric | Before (upstream) | After |
|---|---|---|
| Simulate 500 / 2000 / 5000 iterations | 0.03 / 0.31 / 1.78 s (quadratic; 3.53 s at 5000 with M2's correct physics) | **0.016 / 0.063 / 0.155 s** (linear) |
| Simulator step cost, 2 / 8 / 32 bodies (M6) | 8.4–8.7 / 20.9–21.7 / 128–130 µs per body-step | **6.2–6.4 / 15.0–15.1 / 107–108 µs** (bit-identical frames) |
| Simulation build (query parsing), 2 / 8 / 32 bodies | ~0.09 s warm for 2 bodies: one parser process per query, 10 per body (61 / 257 / 1,074 ms) | **3.7 / 4.3 / 8.8 ms**: one process per build |
| Earth's drift from its start · Earth–Moon separation, over 17 orbits | 74.85 in a straight line (Earth ignores gravity) · 57.90 – 74.36 (its own defaults: Moon 10× too heavy) | **5.75** (the default start's small net momentum) · **61.07 – 66.59** (a stable ellipse) |
| Max energy error over 17 orbits | 8.7 % | **0.00087 %** |
| Time to submit a run (API response) | 0.18–0.28 s for 500 iterations, blocking until done | **0.007–0.018 s** for 5,000 (queued for a worker) |
| Time until first data reaches a client | after the whole run | **0.44–0.95 s** over SSE; **1.27 s** from pressing Run to frames on screen |
| Wait before a worker starts a queued run | up to 1 s (median 657 ms, polling) | **7 ms** median (`LISTEN`/`NOTIFY`) |
| Container images: API/worker · web | 1.74 GB · 2 GB, all running as root | **315 MB · 98 MB**, non-root, read-only filesystem |
| Automated tests, each proven to fail when its behavior breaks | 4 pytest + 1 cargo (doctests) | **541** (311 pytest, 15 cargo, 215 vitest) |
| A 20-run sweep (5,000 iterations each), 1 → 2 → 4 workers | one run at a time, inside the request | **17.4 → 11.7 → 8.7 s** (2.0× at 4 workers). Sublinear because every worker writes frames to one Postgres, and workers wait on it about half the time |
| Known-vulnerable dependencies (`npm audit`, `pip-audit`, `cargo audit`) | 24 npm (2 critical, 14 high) + 3 Python | **0** |
| Accessibility (axe, WCAG A/AA, contrast included, main pages) | not measured | **0 violations** |

Every number links back to the command that produced it in [`BUILT_HISTORY.md`](BUILT_HISTORY.md) or [`CLAUDE.md`](CLAUDE.md) §11.

## What I'd do with more time
- **Continuous deployment.** CI tests and builds every push, but publishes nothing. Next: on merge to `main`, push the
  images to GHCR tagged with the commit and deploy that exact tag to staging. Run migrations first, then
  smoke-test it. Promote the same image digest to prod behind an approval, and roll back by redeploying the
  previous tag. Migrations are additive only, so old code runs on the new schema.
- **Faster frame writes.** Writing frames is now most of a run's time: 85 % of a 5,000-step run goes to inserting
  them (723 of 851 ms), against 14 % simulating. A quick prototype ruled out commit latency and found Postgres `COPY`
  only ~20 % faster, so the cost is mostly Python-side (building rows, JSON). Next step: profile the insert path,
  then fix what it shows.
- **Kubernetes on kind.** Kustomize manifests: two API replicas behind a Service with a `/healthz` readiness check,
  N workers, Postgres as a StatefulSet, Jaeger, and config in a ConfigMap/Secret. The demo would kill pods mid-run
  and show runs still finishing. The heartbeat/reclaim logic (M3) already handles a dead worker.

## Tools & AI usage
Built with Claude Code. [`CLAUDE.md`](CLAUDE.md) is the build guide the agent works from: the architecture, the
milestone plan with live status, and the rules. Milestones were built one at a time, with a second git worktree
session only where two milestones touch disjoint files.

<!-- Author's section, to be written by the author before submission. Suggested outline:
     what the AI did well, what you reviewed or changed by hand, decisions you made yourself
     (scope cuts, UI choices), and where you had to correct it. -->
