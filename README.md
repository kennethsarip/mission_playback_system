# Sedaro Nano: Live Mission Playback

> Take-home submission for Sedaro. *In progress: this README is updated as each piece lands. ⏳ marks parts not done yet.*

## TL;DR
Sedaro Nano ran a two-body simulation synchronously inside an HTTP request, stored the whole result as one JSON
string, and showed it only after it finished. Its physics also drifted badly: one body ignored gravity and the
timestep was 100.

I turned it into **live mission playback**:
- Build an N-agent scenario.
- Launch it as a background job.
- Watch it stream in live with play/pause/scrub/speed.
- Compare and sweep runs.

This is backed by a queue-based worker tier, chunked time-series storage, end-to-end tracing, CI, hardened
containers, and a clustered deployment. ⏳

## Run it
```sh
cp .env.example .env
docker compose up --build        # web http://localhost:3030 · api http://localhost:8000
```
⏳ Observability (`--profile obs`), scaling workers, and kind/Kustomize instructions.

## What changed and why
Each subsection is maintained by the workstream that did the work.

<!-- WS-A:readme:start -->
### Simulation correctness & performance
- **Before:** Body1 ignored gravity, the timestep was stuck at 100, Body2's orbit radius swung 0.98–142 (should be ~60), and a run got quadratically slower with length (5,000 iterations: 1.78 s).
- **After:** ⏳
- **Why it matters:** a live playback of wrong physics is worse than no playback.
<!-- WS-A:readme:end -->

<!-- WS-B:readme:start -->
### Data & background jobs
- **Before:** each run executed inside the HTTP request and was saved as one JSON string in one SQLite row. Only the latest run could be retrieved.
- **After:** ⏳
- **Why it matters:** runs survive restarts, scale across workers, and can be queried by time range.
<!-- WS-B:readme:end -->

<!-- WS-C:readme:start -->
### Platform: CI, observability, security, deployment
- **Before:** no CI, no tests beyond doctests, a debug server running as root, and only two timing log lines.
- **After:** ⏳
- **Why it matters:** this is the production-MR quality bar, and performance claims are backed by traces and profiles.
<!-- WS-C:readme:end -->

<!-- WS-D:readme:start -->
### Frontend: scenario builder & live playback
- **Before:** a hardcoded two-body form, with results visible only after the run finished.
- **After:** ⏳
- **Why it matters:** this mirrors Sedaro's Dashboards, a shared clock over streaming time-series data.
<!-- WS-D:readme:end -->

## Key design decisions
- **One headline feature, four layers.** Every change serves live playback, instead of scattered improvements. That keeps it cohesive and gives depth where it matters (data/jobs and platform).
- **Kept Flask, added Pydantic.** Respects the existing code. FastAPI would be a large rewrite with little product gain.
- **Server-Sent Events, not WebSockets.** Data flows one way. SSE gives resume-after-reconnect (`Last-Event-ID`) for free.
- **Postgres as both store and job queue** (`SKIP LOCKED`, `LISTEN/NOTIFY`). One dependency, and queue state is transactional with run state. A dedicated broker would only pay off at much higher throughput.
- **Cached, batched query parsing instead of a native extension.** Most of the win without changing the build system.
- **Kustomize on kind for clustering.** Reviewers can run it locally for free, unlike cloud Terraform.
- **Basic security in scope:** non-root, minimal containers and dependency audits in CI. A full threat model is future work.

## Results
| Metric | Before (upstream) | After |
|---|---|---|
| Simulate 500 / 2000 / 5000 iterations | 0.03 / 0.31 / 1.78 s (quadratic) | ⏳ |
| Simulation build (query parsing) | 0.195 s, one subprocess per query | ⏳ |
| Body2 orbital radius (should be ≈60) | 0.98 – 142 | ⏳ |
| Time until first data visible in the UI | after the whole run | ⏳ |
| Known-vulnerable dependencies (`npm audit`, `pip-audit`) | 24 npm (2 critical, 14 high) + 3 Python | ⏳ |

Commands for every number are in the workstream briefs' *Evidence* sections.

## What I'd do with more time ⏳

## Tools & AI usage ⏳
Built with Claude Code: four parallel sessions, one per workstream, each in its own git worktree. Shared rules live
in [`CLAUDE.md`](CLAUDE.md). Each session's task list, dependencies and interfaces live in
[`docs/workstreams/`](docs/workstreams/). ⏳ What worked, and what I reviewed or changed by hand.
