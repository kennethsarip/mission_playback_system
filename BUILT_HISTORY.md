# Built history

What each merged milestone changed, what we learned, and the numbers that prove it. Newest first.
The remaining plan is in [`CLAUDE.md`](CLAUDE.md) §10. Full diffs and discussion are in each entry's PR.

**Why this file exists:** the submission is a `git archive` zip, so reviewers never see GitHub PRs. This file is the
in-repo record of findings and evidence that the README's claims point to. It should not repeat what `git log` or the
PR already says.

## How to add an entry

**Milestone** (in the milestone's own PR, before merging):
1. Copy the template below to the top of [Milestones](#milestones).
2. Fill it in from the milestone's §10 section in `CLAUDE.md`, then delete that section and its row in the §10 table.
3. Move the milestone's rows from `CLAUDE.md` §11 into its **Evidence** table.

**Dependency PR** (Dependabot or manual, after merging): add one row at the top of
[Dependency updates](#dependency-updates). Write a note only when something broke or a rule changed.

**Rules**
- **Keep:** decisions and why · surprises and bugs found · before/after numbers with the command that produced them.
- **Leave out:** commit lists (use `git log`) · step-by-step narration · anything already in the PR that a reviewer
  doesn't need.
- **Evidence:** every row needs a command, in its own column or stated once above the table. Append rows only. Never edit a number after it's recorded. If a number was wrong, add a correcting
  row or a bullet in "Found along the way".
- **Length:** aim for ≤ 40 lines per milestone.

```markdown
## M<N> — <Title>
**Merged:** YYYY-MM-DD · **PR:** [#<n>](https://github.com/kennethsarip/sedaro-nano/pull/<n>)

<One or two sentences: what was wrong or missing before, and what works now.>

### What changed
- **M<N>.1 <short name>:** <what was done, plus the key decision and why, in one line>

### Found along the way
- <surprise, bug, wrong assumption or corrected plan>

### Evidence
| Date | Metric | Command | Before | After |
|---|---|---|---|---|

**Re-verify:** <one command>
```

---

# Milestones

## M9 — Ship
**Merged:** 2026-11-25 · **PR:** [#24](https://github.com/kennethsarip/sedaro-nano/pull/24)

The working product looked like a prototype, still carried upstream's blocking `/simulation` path, and had no
finished README or packaging. Now it has one design system that passes axe, no legacy code, a README with
screenshots, a repeatable demo and a clean zip.

### What changed
- **M9.2 Legacy removed:** `/simulation`, its model and tests, and the API's `GET /` page. Migration 0003 drops
  `legacy_simulations`, and its downgrade restores the empty table. The only CORS test went through `/simulation`, so
  CORS moved to live endpoints, with an allowed origin, a rejected origin, the exposed `Location` and a preflight.
- **M9.1 Restyle and accessibility,** to the developer's choices (asked first): a sidebar shell, IBM Plex
  (self-hosted), bordered near-black panels, a teal accent and amber for warnings, and one Plotly theme. The run
  page is a one-screen dashboard. The builder gets a live x–y preview whose geometry and label placement are pure
  and tested. A run watched live now shows its stats when it ends (one re-read, not a poll). axe-core runs in every
  page test.
- **M9.3 Final README:** a TL;DR, how it fits together, 5 screenshots from `make demo` data and the results table.
  "Tools & AI usage" is left for the author. A fresh clone works with `cp .env.example .env && make up`.
- **M9.4:** `make demo` seeds the pages, and `make dist` zips `git archive HEAD` and blocks node_modules / target /
  __pycache__ / venvs / .env. The timed video script is in `CLAUDE.md` §10.

### Found along the way
- A real-browser axe pass (contrast on) found what jsdom can't: faint grey at 3.3:1, white on teal at 2.6:1, and
  run links whose accessible name didn't contain their visible text. All fixed: 0 violations.
- Screenshots caught layout bugs the tests couldn't: a full-width preview square on narrow screens, controls stranded
  under three charts, and preview names colliding when a planet starts next to its star.
- Mutation checks caught tests that couldn't fail: a label test that passed on `NaN` coordinates, and an easy
  scenario where every name fit in its first spot. Both were rewritten to force each rule (4 of 4 caught).
  Bound checks the 12 % margin made unreachable were removed.
- The Vite dev server's file watcher served stale modules in this environment. Visual checks ran on
  `vite build` + `vite preview` instead.

### Evidence
| Date | Metric | Command | Before | After |
|---|---|---|---|---|
| 2026-11-25 | Accessibility, real browser: axe-core 4.14 (WCAG 2.0/2.1 A + AA, best practice, colour contrast included) on the builder, history, run, compare and sweep pages, 1440×900 (M9.1 (on `a42b71c`)) | Playwright (scratch folder, not a project dependency) loads each page from `vite preview` against the compose API and runs `axe.run(document)` | — | first pass: 6 violation types (faint grey #5d6773 at 3.3:1, white on teal at 2.6:1, run links whose name didn't contain their text) → **0** after the fixes |
| 2026-11-25 | Automated tests (M9.1) | `make check` | — | 536: 311 pytest, 15 cargo, 210 vitest (6 of them axe checks, one per main page + the shell) |
| 2026-11-25 | Fresh clone works with one command (M9.3 (`a8af97c`)) | `git clone --branch m9-ship <repo> sedaro-nano-fresh && cd sedaro-nano-fresh && cp .env.example .env && make up`, then press **Run simulation** in a browser (Playwright) | — | healthy in ~40 s (cached layers); its own empty database; the run page streamed to `succeeded`, 501 / 501 steps, 0 console errors |
| 2026-11-25 | Submission zip (M9.4 (`d4aa3b3`)) | `make dist` | — | 207 files, 1.7 MB; no node_modules / target / __pycache__ / venv / dist / .env (the check blocks each, allows `.env.example`) |
| 2026-11-25 | Automated tests (M9 (`a8af97c`)) | `make check` | — | 541: 311 pytest, 15 cargo, 215 vitest |

**Re-verify:** `make check`; then `make up && make demo` and open the URLs it prints.

---

## M8 — Scale
**Merged:** 2026-11-25 · **PR:** [#23](https://github.com/kennethsarip/sedaro-nano/pull/23)

"Workers scale horizontally" was a design claim with no number behind it. Now one command measures it: the same
20-run sweep is 2.0× faster with 4 workers than with 1, and container CPU shows what stops it reaching 4×.

### What changed
- **M8.1 Worker scaling benchmark:** `scripts/bench_sweep.sh` scales the compose `worker` service and submits a sweep.
  It times the sweep from the POST until `GET /sweeps/{id}/stream` sends `done`: one connection, so the script
  doesn't poll either. It fails if any run didn't succeed or the queue wasn't idle, and restores the original worker
  count.
- **Scope (decided 2026-11-25):** M8.0 (faster frame writes) and M8.2 (Kubernetes on kind) were deferred for the time
  budget. They moved with their full plans to future work F1/F2 in `CLAUDE.md` §10, and continuous deployment was
  added as F3. All three are in the README's "What I'd do with more time".

### Found along the way
- Scaling is sublinear, and the database write path is why. Workers sit at 35–56 % CPU waiting on Postgres, and
  throughput tracks Postgres's CPU (1.8× ≈ 2.0×) while Postgres uses only 208 % of 1,200 %. So it isn't CPU-bound
  either: the limit is somewhere in the shared frame-write path, which wasn't profiled. That is F1's first step.
- Run-to-run noise on Docker Desktop is about ±10 % (1 worker: 16.8–19.3 s across four sweeps). Hence medians of 3.

### Evidence
| Date | Metric | Command | Before | After |
|---|---|---|---|---|
| 2026-11-25 | M8.1 worker scaling: one 20-run sweep (Earth–Moon, Moon `velocity.y` 0.8–1.2×, 5,000 iterations each), POST → sweep stream `done`, every run succeeded; 12-CPU M3 Pro, Docker Desktop (`76c2e21`) | `WORKERS="1 2 4" scripts/bench_sweep.sh` (median of 3) | — | 1 worker **17.43 s** (16.78 / 17.43 / 18.07) · 2 workers **11.70 s** (11.26 / 11.70 / 12.81) · 4 workers **8.69 s** (9.19 / 7.92 / 8.69): **2.0×** at 4, 1.5× at 2. A later 4-worker re-run: 10.71 / 8.29 s; the 1-worker re-run during the sampling below: 19.29 s |
| 2026-11-25 | Why sublinear: container CPU during a sweep, mean of 6 `docker stats` samples (`76c2e21`) | `docker stats --no-stream` every ~1 s while `scripts/bench_sweep.sh` runs | — | 1 worker: Postgres 113 %, worker 56 % · 4 workers: Postgres 208 %, workers 35–48 % each. Workers wait on the database about half the time, and throughput tracks Postgres's work (1.8× CPU ≈ 2.0× throughput), but Postgres is not CPU-bound (208 % of 1,200 %). Where inside its write path the limit is was not measured; that is F1 |
| 2026-11-25 | Automated tests (`76c2e21`) | `make check` | — | 518: 311 pytest, 15 cargo, 192 vitest |

**Re-verify:** `make up && WORKERS="1 4" scripts/bench_sweep.sh`

---

## M7 — History, compare, sweeps
**Merged:** 2026-11-25 · **PR:** [#22](https://github.com/kennethsarip/sedaro-nano/pull/22) (replaces closed #20)

Runs could only be watched one at a time, by URL, with no measure of their quality. Now each run carries quality
stats, past runs are browsable, any two play on one clock, and a sweep varies one parameter across 2–20 runs.

### What changed
- **M7.1 Run quality stats:** pure `app/stats.py` accumulates energy drift and closest approach per step. The worker
  feeds it while streaming (never reloading the run) and stores the result in the transaction that ends the run:
  on success, and on cancel over the frames kept. A failed run's stats stay null. Only complete lockstep rounds are
  measured, because pairing states mid-round would report distances that never existed.
- **M7.2 Sweeps API:** `POST /sweeps` validates every derived scenario, then inserts the sweep, its runs and one
  `runs_queued` NOTIFY in one transaction. The sweepable fields are derived from the `AgentInit` model.
- **M7.3 History page** `/runs`: keyset-paged (a stack of visited cursors gives "Newer"), with drift above 1e-3
  flagged. It refreshes only on request: no polling.
- **M7.4 Compare** `/compare?a&b`: `useRunPlayback` is split into `useRunSource` + `useRunCursor`, so two runs share
  one clock by *time*, not step number. The pure `mergeTimelines` plays at the finer run's pace. B draws dashed over A.
- **M7.5 Sweep UI:** a sweep option in the builder (range or list), plus `/sweeps/:id` with SVG thumbnails, stat-vs-value
  charts and "Compare extremes". It is kept live by a new `GET /sweeps/{id}/stream`.

### Found along the way
- One SSE stream per run can't serve a 20-run sweep: browsers allow ~6 HTTP/1.1 connections per host, and timer
  polling is ruled out. Hence a sweep-level stream that LISTENs on every run's channel and sends only status changes.
- Contract changes (§8, before the code): `stats` moved into `RunSummary`, so a list doesn't need one GET per row.
  `closest_approach` is nullable (a single body has no pair).
- A sweep's runs share one `created_at`, so value order comes from each run's own scenario, not insert order.
- Mutation checks found three tests that couldn't fail. (1) A retried-run stats test was dropped, because no code
  change could break it. (2) The tests' 50 ms keepalive re-read hid a broken LISTEN, so a long-keepalive test was
  added. (3) The "two at most" cap in the history's `toggle` was unreachable behind disabled checkboxes, so it was
  removed.
- A flaky sweep-page test (1 in ~4 full runs): it emitted before the stream's effect ran, and an effect still
  pending could outlive `unstubAllGlobals`. Fixed by waiting for the stream and unmounting before unstubbing.

### Evidence
| Date | Metric | Command | Before | After |
|---|---|---|---|---|
| 2026-11-25 | cost of accumulating run stats per step: best of 5, `simulate()` with a no-op `on_frame` vs `RunStats.add` (M7.1 (on `780f31a`)) | `cd app && uv run …` loop over `worker.simulate`, DEFAULT_SCENARIO × 5000 and `bench.ring_scenario(32)` × 500 | — | 2 bodies 0.067 → 0.080 s (+19 %, 13 ms) · 32 bodies 1.754 → 1.869 s (+6.5 %) |
| 2026-11-25 | known-answer check: Kepler ellipse e = 0.5 from apoapsis r = 1, 400 steps (~1.2 orbits) (M7.1) | `pytest tests/test_stats.py` | — | closest approach = r_p = 1/3 within 0.1 %, at T/2 within 1 %; energy drift < 1e-4 |
| 2026-11-25 | "You verify" on the compose stack (1 worker): Earth–Moon, Moon `velocity.y` × {0.8 … 1.2} of 0.13, 2000 iterations (M7.5) | `make up`, then `POST /sweeps` and read `GET /sweeps/{id}/stream` to `done` | — | 5 runs succeeded in 2.1 s, 9 `runs` events on one connection; drift 7.0e-6 … 5.6e-5; closest approach 30.9 (vy 0.104) → 61.1 (vy ≥ 0.13, the start) |

**Re-verify:** `make check`, then the "You verify" flow: `make up`, sweep the Moon's `velocity.y` over 5 values in the
builder, open `/runs`, and "Compare extremes" on the sweep page.

---

## M6 — Prove performance & harden
**Merged:** 2026-11-25 · **PR:** [#18](https://github.com/kennethsarip/sedaro-nano/pull/18)

Speed claims had no evidence, a run was invisible between API, queue and worker, and every container ran as root on
1.7–2 GB images. Now `make profile` records flamegraphs, a run is one Jaeger trace from POST to last frame insert, the
sim builds 16–122× and steps 17–29% faster (frames bit-identical), idle workers start a run in 7 ms, and the stack
runs production-mode, non-root and read-only.

### What changed
- **M6.3–M6.4:** the parser takes `--batch` (one process per build, no cross-run cache: names are user input).
  `make profile` runs py-spy in Docker on any git ref; `scripts/perf_shares.py` gave the shares that gated M6.6–M6.9.
- **M6.7–M6.8:** queries compile to closures and the fixpoint runs once at build (same order, golden-tested). One
  snapshot read per round, only in lockstep: off lockstep a lagging agent's commit can span another's t.
- **M6.1–M6.2:** per-app TracerProvider + per-engine `EngineTracer` (the global instrumentor works once per process).
  The run row carries the POST's `traceparent`; health checks, idle polling and heartbeats are untraced.
- **M6.6:** `POST /runs` NOTIFYs `runs_queued`; idle workers LISTEN, with a 5 s poll and polling on a broken listener.
- **M6.5:** multi-stage slim images, uid 10001 / nginx-unprivileged 101, read-only FS, `cap_drop: ALL`; `make dev`.
- **Lockfiles:** pip-tools layout (`requirements*.in` → `make lock`), required before adding OpenTelemetry.

### Found along the way
- **Frame inserts are 85% of a run**, simulation 14%: M6's sim work sped up the 14%. Now M8.0.
- **M6.9 dropped** (developer's call): a lockstep Clock sees only the previous dt (`agent!` reads steps before t)
  and slows 2-body runs ~30–40%. Unbuilt alternative: identical absolute `agent!` inputs, computed once per snapshot.
- M6.7 gained −25%, not the profile's ~55%: closure calls still cost. gunicorn 27's control socket under `$HOME`
  fails in a read-only container (disabled). A mixed-session README total (−33%) was re-measured as −26%.
- One suite hang with an intermediate buggy version never recurred: 0 hangs in 15 later full runs. Root cause unknown.

### Evidence
Sim numbers: `cd app && uv run --no-project --python 3.12 python bench.py {build|step} 2 8 32` (best of 3–5; A/B rows
alternate two worktrees in one session). Docker rows: an isolated compose project (`COMPOSE_PROJECT_NAME=sedaro-m6check`).
| Date | Metric | Command | Before | After |
|---|---|---|---|---|
| 2026-11-24 | Simulator build, 2 / 8 / 32 bodies | `bench.py build 2 8 32 --repeat 5` | 61.1 / 257.4 / 1074.4 ms (`7aa5a75`) | **3.7 / 4.3 / 8.8 ms** |
| 2026-11-24 | Step cost per body-step, 2 / 8 / 32 bodies × 2000 (M6.7+M6.8) | `bench.py step … --iterations 2000 --repeat 5`, A/B vs `e009184` | 8.4–8.7 / 20.9–21.7 / 128–130 µs | **6.2–6.4 / 15.0–15.1 / 107–108 µs** (−26 / −29 / −17%) |
| 2026-11-24 | …of which M6.7 alone / M6.8 alone | same, A/B vs the commit before each | — | −25 / −16 / ~0% · −9 / −24 / −11% |
| 2026-11-24 | Frames unchanged by M6.7/M6.8 | `pytest tests/test_sim_golden.py` (SHA-256 of every frame) | — | bit-identical |
| 2026-11-24 | Top of `simulate()`, 2 bodies | `make profile` + `perf_shares.py --within simulator.py:Simulator.simulate` | `__getitem__` 86% self (`e221a6f`) | no store function > 8.1% self |
| 2026-11-24 | M6.6–M6.9 gate, 2 bodies × 50000 / 32 × 500 | same | — | `find` 30.6 / 6.6% · `read` 14.7 / 10.2% · `timestep_manager` 6.9 / 62.6% |
| 2026-11-24 | One run as one trace (Earth–Moon × 5,000) | `make obs`, then Jaeger `/api/v3/traces` | two log lines | 1 trace, 261 spans, API + worker |
| 2026-11-24 | Where `run.execute` (851 ms) goes | sum of span durations | — | `db.frames.insert` 723 ms (85%) · `sim.step` 122 ms (14%) |
| 2026-11-25 | Queue wait, idle worker, 10 runs | `POST /runs`, `started_at − created_at` | median 657 ms, max 722 | **median 7 ms, max 9** |
| 2026-11-25 | Image size: app / web | `docker images` | 1.74 GB / 2 GB | **315 MB / 97.9 MB** |
| 2026-11-25 | Process uid: app, worker / web / db | `docker compose exec … id -u` · `docker compose top` | 0 / 0 / 70 | **10001 / 101 / 70** |
| 2026-11-25 | Hardened stack end to end | `docker compose up --build --wait`, a run, its stream, `/runs/<id>` | — | healthy; 21 frame events + `done`; SPA route 200 |
| 2026-11-25 | Tests (pytest / cargo / vitest) | `make test` | 201 / 9 / 113 | **250 / 14 / 113** |

**Re-verify:** `make obs`, run the figure-8 preset, open Jaeger at http://localhost:16686 → `sedaro-nano-worker`.

## M5 — Live playback UI
**Merged:** 2026-11-24 · **PR:** [#17](https://github.com/kennethsarip/sedaro-nano/pull/17)

The UI was a hardcoded two-body form whose plot appeared only after the run finished. Now you build a 1–32-agent
scenario (or start from a preset), press Run, and watch the orbits draw themselves as frames stream in, under one
playback clock with play/pause, scrubbing, 0.25–8× and follow-live.

### What changed
- **M5.1 Typed client:** `api/types.ts` mirrors §8; `client.ts` is the only HTTP code and turns every failure (422
  field errors, other Problems, non-JSON bodies, an unreachable API) into a typed `ApiError`.
- **M5.2 Builder:** names checked live against the grammar's ID rule; a 422 lands on the field its path names (agents
  matched by ID, `.[key]` = the name) and focus moves there. The form model is pure functions. `lodash` and
  `@radix-ui/react-form` left with the old form.
- **M5.3 Stream → buffer:** frames go into per-agent `Float64Array`s **indexed by step**, outside React state. Writes
  by step are idempotent, so replays, retried runs and `/frames` windows can overlap in any order. Renders are capped
  at one per animation frame.
- **M5.4 Clock + scrubbing:** a pure clock driven by `requestAnimationFrame`; 1× = the run's initial steps at 120/s.
  Long finished runs (>3,000 steps) load a power-of-two `stride` overview first; landing in a hole ahead of the stream
  fetches one 500-step window from `/frames`.
- **M5.5 Playback page:** 3D paths + dots, speed and distance-from-barycentre over a trailing 10 s window, cancel, and
  an `aria-live` status. Paths are thinned to ≤ 1,500 points per body; charts redraw at most every 50 ms.

### Found along the way
- The server's `event: error` and EventSource's own connection error share the name `error`; only the server's has
  `data`. And a stream must be closed on `done`, or the browser reconnects to the ended stream forever.
- A finished run's clock stopped at t = 0 before any data arrived (an empty timeline counted as "finished"). Opening
  a finished run also fetched `/frames` windows the replay was already sending. The page tests caught both.
- When Chrome gives up reconnecting, a new EventSource can't send `Last-Event-ID`, so it replays from the start: 1 of
  4 restart tests re-sent 4,600 steps (dropped by the buffer). A `?last_event_id=` fallback on the server would fix it.
- Testing Library's label queries are quadratic: 9.5 s for 32 agents, against 218 ms to render them.

### Evidence
Browser rows: headless Chrome 158 driven by `puppeteer-core` 25 (software WebGL); scripts in the PR description.
| Date | Metric | Command | Before | After |
|---|---|---|---|---|
| 2026-11-24 | Submit → first frames on screen (figure-8) | `e2e.mjs` | after the run (no live view) | 1.27 s |
| 2026-11-24 | API restarted mid-run (5 bodies × 20,000 steps), 4 times | `restart.mjs` | — | 100,005/100,005 frames each time, 0 gaps |
| 2026-11-24 | 8 bodies × 5,000 steps: frame rate while streaming / at 8× | `smooth.mjs` | — | 57.7 fps (p95 16.8 ms) / 57.4 fps (p95 33.2 ms) |
| 2026-11-24 | Scrub to 90% while the replay is at step 8,600 of 20,001 | `scrub.mjs` | — | 2 requests; agent A's dot equals `/frames` exactly |
| 2026-11-24 | Web tests / mutations caught | `cd web && npx vitest run` · `scripts/mutate.py` | 9 | 113 / 72 of 72 |

**Re-verify:** `docker compose up --build`, open http://localhost:3030, pick the figure-8 preset, Run.

## M4 — Live data path
**Merged:** 2026-11-24 · **PR:** [#15](https://github.com/kennethsarip/sedaro-nano/pull/15)

Results only existed once a run finished, the simulator only knew Body1/Body2, and it slowed quadratically with run
length. Now frames stream to Postgres in batches as they're computed and out to any listener over SSE, with exact
resume via `Last-Event-ID`. The simulator handles 1–32 bodies and runs 22.8× faster. Presets and cancel are in.

### What changed
- **Decisions before building** (developer-approved, §8 updated first): `/frames` pages by `seq`, because start
  times tie at t = 0. A crashed run's frames are deleted and recomputed identically. gunicorn moved into M4.5.
  Cancelled runs keep their partial frames.
- **M4.1 `on_frame` hook:** one callback per committed step, in order. An exception from it stops the run.
- **M4.2 Indexed store:** sorted by start with a running max of ends. Lookups binary-search and scan back only while
  a record can still reach the key. Same interface and result order.
- **M4.3 N bodies:** `body_agents(ids)` makes every body attract all the others, with one `agent!(X)` query per
  body. The dt is the min free-fall time over all pairs, bit-identical from every body, which preserves lockstep.
  The physics uses plain floats.
- **M4.4 Streaming writes:** a pure `FrameBuffer`. Each batch and its `NOTIFY` commit in one transaction under the
  run's row lock (ownership checked per batch). `keep_history=False` bounds memory. Migration 0002 changes the PK to
  `(run_id, seq)`, adds `step` and an index on `(run_id, t_end)`. Adds `GET /runs/{id}/frames`.
- **M4.5 SSE:** the stream LISTENs before reading, re-reads the table on every wake-up, and reads status before
  frames. Ends with `done`/`error`. The API runs on gunicorn gthread.
- **M4.6:** `GET /presets` (Earth–Moon, figure-8, inner solar system) and `POST /runs/{id}/cancel`.

### Found along the way
- **The store fix alone gave 8.5×, short of 10×.** The remaining cost was numpy overhead on 3-vectors. The first
  N-body version (numpy) even made 2-body runs 1.5× slower. Plain floats reached 22.8×. The trade-off: 32 bodies is
  2× slower than the numpy version, because every body recomputes the same O(N²) dt. Future fix: compute dt once
  per round.
- **Fast test polling masked missing NOTIFYs.** A 50 ms test keepalive made broken streams fail fast, but it also
  let a stream with no NOTIFY (or no LISTEN) pass. The notification tests now use a 60 s keepalive plus a deadline.
- **Three stream mutations first showed up only as hangs.** The test reader now caps events and fails fast.
- **First-frame latency is mostly the worker's 1 s idle poll.** The worker could LISTEN for new runs (follow-up).
- **Flask's JSON sorts keys**, so preset agents are listed alphabetically, consistent with the sorted `agent_ids`.

### Evidence
| Date | Metric | Command | Before | After |
|---|---|---|---|---|
| 2026-11-24 | simulate 500 / 2000 / 5000, 2 bodies, best of 3, build excluded | `bench.py` in `app/`: `Simulator(QRangeStore(), initial_state(DEFAULT_SCENARIO)).simulate(n)` | 0.068 / 0.530 / 3.527 s (`b97f1ed`; 2000→5000: 6.7×) | **0.016 / 0.063 / 0.155 s** (2.5×, linear; **22.8×** at 5000, 11.5× vs upstream's 1.78 s) |
| 2026-11-24 | Indexed store only (M2 physics) | same | 3.527 s | 0.413 s (8.5×) |
| 2026-11-24 | Store's own time in simulate(5000) | cProfile, summing `store.py` functions | 3.097 s | 0.120 s |
| 2026-11-24 | Body-step cost, 2 / 8 / 32 bodies, 500 iterations | `benchn.py`: Sun + planets ring | 2 bodies only | 24 / 55 / 433 µs (numpy version: 67 / 90 / 215 µs) |
| 2026-11-24 | Migration 0002 on the dev DB's real M3 frames | `alembic upgrade head` | — | 70,014 rows backfilled in ~2 s, 0 nulls |
| 2026-11-24 | Time-range page on a 10,002-frame run | `EXPLAIN ANALYZE` | bitmap on `run_id`, 8,032 rows filtered, 5.3 ms | `Index Scan using ix_frames_run_id_t_end`, 2.5 ms |
| 2026-11-24 | First data in a client, 2 bodies × 5,000 | Python client: `POST /runs`, read `/stream` | after the run (5.8–6.8 s) | first frames 0.44–0.95 s; complete 1.4–2.4 s |
| 2026-11-24 | Drop + resume, figure-8 × 20,000 (Docker, gunicorn) | `curl -sN --max-time 1.5`, then `-H "Last-Event-ID: <id>"` | — | dropped at seq 7199 mid-run → 60,003 frames, unique, contiguous |
| 2026-11-24 | Cancel a 5-body run mid-way (Docker) | `POST /runs/<id>/cancel` | — | cancelled at the next batch, 32,000 frames kept, stream ends `done {cancelled}` |
| 2026-11-24 | Tests (pytest / cargo / vitest) | `make test` | 108 / 9 / 9 | **201 / 9 / 9** |
| 2026-11-24 | Mutations caught | `python3 scripts/mutate.py <lists in PR #15>` | — | all caught, plus 3 equivalent store mutants (explained in the PR) |

**Re-verify:** `make test-py`. Then `docker compose up --build`, post the figure-8 preset with 20,000 iterations,
`curl -N …/stream`, Ctrl-C, and resume with `Last-Event-ID`.

## M3 — Runs as background jobs
**Merged:** 2026-11-24 · **PR:** [#14](https://github.com/kennethsarip/sedaro-nano/pull/14)

Each simulation ran inside its HTTP request and was saved as one JSON string in SQLite, and only the latest run could be
read. Now `POST /runs` queues the run in Postgres and returns `202` in milliseconds. A separate worker process runs it
and stores one frame row per agent per step, and every run is listed with its status.

### What changed
- **M3.1 Postgres:** `db` + one-shot `migrate` compose services. The `runs`/`frames`/`sweeps` schema (§7) comes from a
  hand-written Alembic migration, and a test checks that the models and the migration agree.
- **M3.2 App factory:** `create_app()` with blueprints in `app/api/`. Strict Pydantic models validate request
  bodies: agent IDs follow the query grammar, there's no `"1"`→`1.0` coercion, and NaN/Infinity are rejected. Every
  error is a `Problem` with dotted field paths. Plain SQLAlchemy replaces Flask-SQLAlchemy, because the worker isn't
  a Flask app.
- **M3.3 Runs API:** `POST/GET /runs`, `GET /runs/{id}`, `GET /healthz`. The list uses keyset pagination on
  `(created_at, id)`, so pages never overlap even when the runs of a sweep share a timestamp.
- **M3.4 Worker:** claims with `FOR UPDATE SKIP LOCKED`, sends a heartbeat every 5 s, and requeues stale (> 30 s) runs,
  failing them after 3 attempts. Only the owning worker can finish a run. SIGTERM finishes the current run.
- **M3.5 Legacy:** `/simulation` moved unchanged into `api/legacy.py`, now stored in Postgres.

### Found along the way
- **A restarted container reused its worker ID** (same hostname, PID 1), so it would have looked like the owner of
  its dead predecessor's runs. IDs now include a random suffix.
- **Flask's test client sorts JSON keys** when it serializes `json=`, which hid an ordering bug from a test. Tests
  that care about key order now send raw JSON.
- **The 2-workers × 10-runs test can't reliably catch a missing row lock:** the race window is too small. The
  deterministic guard is a test that holds a row lock and checks that `claim` skips that row. The claim also
  re-checks `status = 'queued'`, so a lost race returns no row instead of a double claim.
- **Postgres won't put a `CASE` of strings into an enum column.** The branches are `CAST` to `run_status`.
- **Body1/Body2 are still hardcoded** in the simulator until M4.3, so other agent IDs fail the run with `KeyError`.

### Evidence
| Date | Metric | Command | Before | After |
|---|---|---|---|---|
| 2026-11-24 | Submit latency | `curl -w '%{time_total}'`: legacy `POST /simulation` (500 it.) vs `POST /runs` (5,000 it.), 3 runs each | 0.18–0.28 s, blocks until done | **0.007–0.018 s** |
| 2026-11-24 | Runs retrievable | `GET /runs` | latest only | **all, paginated** |
| 2026-11-24 | 5,000-iteration run, end to end in the worker (store still quadratic until M4.2) | `docker compose logs worker`, started → succeeded | — | 5.8–6.8 s, 10,002 frames |
| 2026-11-24 | Crash recovery | `docker compose kill worker` mid-run, then `up -d worker` | — | requeued after 30 s, succeeded, `attempts = 2` |
| 2026-11-24 | Tests (pytest / cargo / vitest) | `make test` | 32 / 9 / 9 | **108 / 9 / 9** |
| 2026-11-24 | Mutations caught | `python3 scripts/mutate.py <list in PR #14>` | — | **all caught**, plus 2 equivalent mutants (explained in the PR) |

**Re-verify:** `make test-py`. Then `docker compose up --build`, `POST /runs`, and `GET /runs/<id>`.

## T1 — Test hardening
**Merged:** 2026-11-24 · **PR:** [#13](https://github.com/kennethsarip/sedaro-nano/pull/13)

A mutation audit (deliberately breaking code to see whether any test notices) found behavior that could break
silently. Every public behavior now has a test, and every new test is proven to fail when its behavior breaks.

### What changed
- **T1.1–T1.2 Physics helpers:** timestep clamps and formula. The drift averages old and new velocity. The kick uses
  half-step positions, pulls toward the other body, and is equal and opposite. `initial_state` doesn't mutate its
  input. The default momentum is ~0.
- **T1.3 Engine:** dependency-ordered execution, deadlock detection, rejected `prev!`/tuple production, nested field
  production, the initial frame, and `parse_query` raising on bad input. The tests swap in custom agents with
  `monkeypatch`, so the engine is tested on its own.
- **T1.4 Parser:** every query form serializes to the AST the simulator reads, plus comma rules, whitespace and
  malformed input. A test runs the real binary: JSON on stdout, non-zero exit on a parse error.
- **T1.5 Frontend:** the form's POST payload and navigation, the results page's plot data and table, and the
  `API_URL` fallback. Plotly is stubbed, since jsdom has no WebGL.
- **`scripts/mutate.py`:** the mutation harness, so any test's proof can be re-run. **CI:** every job times out
  after 15 minutes.

### Found along the way
- **Two existing M2 guard tests (lockstep, determinism) pass on the old code by design:** the old code already had
  those properties. Proven instead by mutation. Hence the two-part rule in `CLAUDE.md` §13.
- **False MISSED from stale bytecode:** two same-length mutations within one second reused Python's cached `.pyc`
  (keyed on 1 s mtime + size). The harness now clears caches and disables bytecode writes.
- **A removed deadlock check makes its test hang, not fail.** Hence the CI job timeouts.
- **Testing Library wasn't unmounting between tests** (it needs Vitest globals), so output leaked across tests.
  `test-setup.ts` now calls `cleanup` explicitly.

### Evidence
| Date | Metric | Command | Before | After |
|---|---|---|---|---|
| 2026-11-24 | Tests (pytest / cargo / vitest) | `make test` | 14 / 2 / 1 | **32 / 9 / 9** |
| 2026-11-24 | Mutations caught (Python / Rust / web) | `python3 scripts/mutate.py <list in PR #13>` | — | **17/17 · 9/9 · 11/11** |
| 2026-11-24 | Pre-M2 physics vs the M2 physics suite | M2 tests run on `d97b281` with name aliases | — | 7 of 9 fail (2 are guards, mutation-proven) |

**Re-verify:** `make test`, then re-run the PR #13 mutation list with `scripts/mutate.py`.

## M2 — Correct physics
**Merged:** 2026-11-24 · **PR:** [#10](https://github.com/kennethsarip/sedaro-nano/pull/10)

The simulation ran but gave wrong answers: one body ignored gravity, every step was 100 time units, and energy drifted
8.7 % over 17 orbits. Now both bodies orbit their shared centre of mass, energy holds to 1e-5, and runs are
byte-identical.

### What changed
- **M2.1 Mutual gravity:** both bodies get their state managers from one template, `body_state_managers(other)`, so
  Body1 is no longer bound to `identity`.
- **M2.2 Adaptive dt:** `dt = 0.02 · √(r³ / (G·M))`, a fraction of the free-fall time (~314 steps per orbit). Chosen
  over the planned distance/speed rule because it can't blow up when relative speed is ~0, and it's symmetric, so
  both bodies compute the same dt.
- **M2.3 Drift-kick-drift leapfrog:** textbook Velocity Verlet needs the other body's *new* position mid-step, which
  the one-snapshot-per-step design can't provide. DKD only needs the shared snapshot.
- **M2.4 One set of defaults:** `DEFAULT_SCENARIO` is the only definition. Body2 mass is 0.0123, the only value that
  gives ~zero total momentum, so the backend's 0.123 was the typo.
- **M2.5 Exact snapshot reads:** `QRangeStore.before(t)` (`low < t ≤ high`) replaces reading at `t − 0.001`, which
  returned stale states once steps dropped below 0.001.
- **M2.6 Grammar:** `[a-zA-z0-9]` → `[a-zA-Z0-9]`. `A-z` also matched `` [ \ ] ^ _ ` ``.

### Found along the way
- **Hidden integrator bug:** position and velocity advanced by the *previous* step's dt while the clock used the
  current one.
- **The "±2 % radius" criterion was wrong.** The default Moon orbit is elliptical: its starting speed 0.13 is above
  the circular 0.1288, so the separation genuinely swings 61.07–66.59. The test instead checks that the closest and
  farthest points stay the same orbit after orbit (within 0.1 %).
- **Accuracy costs steps:** 17 orbits now take 5,000 steps instead of 500, i.e. 1.88 s instead of 0.03 s, because
  the store lookup is still quadratic. M4.2 fixes the store.
- **Baseline correction:** the original build makes 20 parser calls, not 10. The 0.195 s was a cold start. Warm,
  the build takes ~0.08 s.
- Both new regression tests (close encounter, grammar) were confirmed to fail on the old code.

### Evidence
Measured from `app/` with `uv run --python 3.12 --with numpy`, running
`Simulator(QRangeStore(), initial_state(DEFAULT_SCENARIO)).simulate(n)`. "Before" is the original physics.

| Date | Metric | Before | After |
|---|---|---|---|
| 2026-11-24 | Max energy error, ~17 orbits (t ≈ 50,000) | 8.7 % (500 steps, dt 100) | **8.7e-6** (5,000 adaptive steps) |
| 2026-11-24 | Earth–Moon separation over 17 orbits | 0.98–142 (flung apart) | **61.07–66.59** (stable ellipse) |
| 2026-11-24 | Step size | always 100 | 9.49–10.80 |
| 2026-11-24 | Total momentum drift (relative) | Body1 ignored gravity | < 1e-9 (test) |
| 2026-11-24 | Energy error at equal step count (prototype) | 1.5e-3 (old integrator) | 8.7e-6 (DKD) |
| 2026-11-24 | simulate 500 / 2000 / 5000 steps | 0.03 / 0.31 / 1.78 s | 0.04 / 0.39 / 1.88 s (store still quadratic) |
| 2026-11-24 | Build, warm, 5 runs | 0.08–0.10 s, 20 parser calls | 0.06–0.08 s, 20 parser calls |
| 2026-11-24 | Tests | 4 pytest, 1 cargo | **14 pytest, 2 cargo** |
| 2026-11-25 | Correction to the separation row: 0.98–142 is the Moon's distance from the origin while Earth drifts off, not from Earth (re-measured on `e221a6f`, see `CLAUDE.md` §11) | separation 57.90–74.36 (original defaults: Moon mass 0.123); Earth moves 74.85 from its start | 61.07–66.59 (unchanged); Earth moves at most 5.75 (the default start's small net momentum) |

**Re-verify:** `make test` (see `app/tests/test_sim_physics.py`).

## M1 — Safety net
**Merged:** 2026-11-24 · **PR:** [#1](https://github.com/kennethsarip/sedaro-nano/pull/1)

The repo had no CI, no lint, almost no tests, and 28 known-vulnerable dependencies. Now every change runs lint,
tests, audits and a Docker build in CI, and the vulnerability count is 0.

### What changed
- **M1.1 Makefile:** one entry point (`lint`, `test`, `audit`, `check`, `fmt`, `build`, `up`). Python runs via `uv`
  pinned to 3.12, so no virtualenv is needed and it matches the container.
- **M1.2 Linters:** ruff, `cargo fmt` + `clippy -D warnings`, eslint + typescript-eslint. Existing Python was
  reformatted in its own `style:` commit.
- **M1.3 Tests:** pytest in `app/tests/` (store doctests no longer run on import), legacy API smoke tests, vitest +
  Testing Library.
- **M1.4–M1.5 CI:** `.github/workflows/ci.yml` runs Rust, Python, web, audit and Docker jobs in parallel on every PR
  and push to `main`. `.github/dependabot.yml` opens weekly grouped update PRs.
- **M1.6 Vulnerabilities:** `npm audit fix`, plus the major upgrades it couldn't do (Vite 5→7, React Router 6→7,
  Vitest 4, Plotly 2→4), flask-cors 5→6, keccak 0.1.5→0.1.6.

### Found along the way
- **Real bug:** `GET /simulation` returned JSON as `text/html`. It only worked because the browser called `.json()`
  anyway. Fixed, with a test.
- **Plotly 3+ dropped string titles,** so chart titles would have silently vanished. Switched to `{ text: … }`.
- **Vitest 3 pulled in a critical `tinypool` vulnerability,** so we went straight to Vitest 4.
- **Docker reused stale `node_modules`** from an anonymous volume after upgrades. `make up` now passes
  `--renew-anon-volumes`.
- **`gh` targeted Sedaro's repo** because two remotes are configured. CLAUDE.md now requires `--repo` on PR commands.

### Evidence
| Date | Metric | Command | Before | After |
|---|---|---|---|---|
| 2026-11-24 | npm vulnerabilities | `cd web && npm audit` | 24 (2 critical, 14 high) | **0** |
| 2026-11-24 | Python vulnerabilities | `make audit` (pip-audit) | 3 (flask-cors 5.0.1) | **0** |
| 2026-11-24 | Rust advisories | `make audit` (cargo audit) | 1 (keccak 0.1.5) | **0** |
| 2026-11-24 | Full local check | `time make check` | — | green in 22 s |
| 2026-11-24 | CI run on PR #1 | Actions run 45495734993 | — | 5 jobs green in 2 min 25 s |

**Re-verify:** `make check`.

## M0 — Foundation
**Merged:** 2026-11-24 · direct to `main` (`025101c`, `0359f02`), before CI existed

Set up a private copy of Sedaro's repo, made it configurable, measured the original code, and wrote the plan.

### What changed
- **Private repo:** `kennethsarip/sedaro-nano` is `origin`. Sedaro's repo is a fetch-only `upstream`. A GitHub fork
  wasn't possible, because forks of public repos can't be private.
- **Env-driven config:** ports, CORS origins and the frontend's API URL come from `.env`. Fixed `container_name`s
  were removed.
- **`scripts/worktree.sh`:** a second worktree with its own ports and compose project, for parallel milestones.

### Evidence
The original code's baseline numbers stay in `CLAUDE.md` §11, because later milestones use them as "before".

| Date | Metric | Command | Value |
|---|---|---|---|
| 2026-11-24 | Stack smoke test after env changes | `docker compose up`; `POST /simulation` | 200 in 0.11 s, 1001 frames, CORS correct |

---

# Dependency updates
Newest first. One row per merged dependency PR. Merge only with every check green, Docker build included
(`CLAUDE.md` §12).

| Merged | PR | Change | Notes |
|---|---|---|---|
| 2026-11-25 | [#19](https://github.com/kennethsarip/sedaro-nano/pull/19) | Node 20 → 24 LTS (web build stage, dev server, CI) | Node 20 was past end of life. Not in the production image (static nginx) |
| 2026-11-24 | [#7](https://github.com/kennethsarip/sedaro-nano/pull/7) | Rust crates: lalrpop 0.22 → 0.23.2 (+ transitive) | First run failed the Docker build: a new transitive crate needs Rust ≥ 1.85 (2024 edition) but the image was `rust:1.84`. The Rust CI job passed because it uses the latest toolchain. Green after #3 merged and the branch was updated from `main` |
| 2026-11-24 | [#3](https://github.com/kennethsarip/sedaro-nano/pull/3) | Docker builder `rust:1.84` → `rust:1.99` | Prerequisite for #7. **Rule:** the image must stay ≥ 1.85 |
| 2026-11-24 | [#6](https://github.com/kennethsarip/sedaro-nano/pull/6) | `actions/setup-node` 4 → 7 | CI only |
| 2026-11-24 | [#4](https://github.com/kennethsarip/sedaro-nano/pull/4) | `astral-sh/setup-uv` 6 → 7 | CI only |
| 2026-11-24 | [#2](https://github.com/kennethsarip/sedaro-nano/pull/2) | `actions/checkout` 4 → 7 | CI only |
| 2026-11-24 | [#8](https://github.com/kennethsarip/sedaro-nano/pull/8) | Python: flask 3.1, Flask-SQLAlchemy 3.1, numpy 2.5.5; dev: pytest 9.2, ruff 0.17, pip-audit 2.10 | Tests and lint pass unchanged |
