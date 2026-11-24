# WS-C — Platform (deep): CI, observability, security, clustering

> Status: ☐ todo · ◐ in progress · ✅ done. Update it in the same commit as the task.

**Goal:** a quality gate every workstream relies on, tracing that *proves* the performance work, hardened
containers, and a horizontally scaled deployment. **Languages:** YAML (GitHub Actions, Compose, Kustomize),
Dockerfile, Makefile, shell, Python (OpenTelemetry).
**Skills shown:** CI/CD, observability, evidence-based performance work, security basics, deployment and scaling.
**Owns:** `.github/**`, `Makefile`, `*/Dockerfile`, `.dockerignore`, `infra/**`, `scripts/**`, `app/telemetry.py`,
`app/pyproject.toml` (ruff), `.env.example`. Also `docker-compose.yml` and `app/requirements.txt` **from Phase 2 on**.
In `app/app.py`, add only the one `init_telemetry(app)` line.

## Depends on
| Needs | From | Until it's on `main` |
|---|---|---|
| D0 `npm run lint|test|build` | WS-D | CI web job runs `tsc --noEmit` + `vite build` only |
| B2 `create_app()` | WS-B | Build `telemetry.py` + unit test. Wire it in after the merge |
| B4 worker + `runs.traceparent` | WS-B | Trace the request side only |
| P1/P2 perf fixes | WS-A | Record "before" profiles now (upstream code). "After" profiles come once they merge |

## Provides
| ID | Interface | Used by |
|---|---|---|
| C1 | `make check` (= lint + test across Python, Rust, web) | everyone's definition of done |
| C3 | CI on every PR to `origin` | merge gate |
| C4 | `init_telemetry(app)` + `tracer` helper for custom spans | B (worker spans), A (optional `sim.*` spans) |

## Starting point (as cloned)
No CI, no tests beyond doctests, no lint config. The API container runs `flask run --debug` as root. SQLite inside
the container. Two `logging.info` timers are the only telemetry.

**Known-vulnerable dependencies (audited 2026-11-24).** A *vulnerability* here means a publicly disclosed security
flaw (a CVE / GitHub advisory) in a specific version of a third-party package the app installs. Upgrading to a
patched version removes it. Nothing checks for these today.
- **Frontend (npm): 24 = 2 critical, 14 high, 6 moderate, 2 low.** Nearly all are *transitive* (pulled in by other
  packages); `npm audit` reports a non-breaking fix for every one. Most relevant to us:
  - `plotly.js` / `maplibre-gl` (critical): XSS (attacker-controlled script) via a sanitizer bypass in the charting stack.
  - `vite` / `esbuild` (high/moderate): any website can send requests to the **dev server** and read the responses, plus `server.fs.deny` bypass → local file disclosure while `npm start` runs.
  - `react-router` / `react-router-dom` (high): open redirects / XSS via crafted paths.
  - `lodash` (high, direct dependency): prototype pollution and code injection via `_.template`.
  - Others are DoS (ReDoS / quadratic parsing) or build-time only: `rollup`, `postcss`, `js-yaml`, `picomatch`, `nanoid`, `browserslist`, `serialize-javascript`, `source-map-js`, `probe-image-size`, `ajv`, `@babel/*`, `webpack`.
- **Backend (pip): `flask-cors` 5.0.1 has 3 advisories** (PYSEC-2026-1383/1384/1385, CORS policy handling), fixed in 6.0.0. That's a major bump past the current `~=5.0.0` pin.
- **Rust:** not audited yet (`cargo audit` comes with C10).

**Who fixes what (ownership):** WS-C *detects and gates* (C10). The upgrades land in the owners' files: npm in
WS-D (D0), `flask-cors` in WS-B (B1, since `requirements.txt` is B's in Phase 1). *Phase 0 (done on `main`):* env-driven ports,
CORS and API URL, no `container_name`, `scripts/worktree.sh`.

## Tasks
| Phase | ID | Task | Acceptance criteria | Status |
|---|---|---|---|---|
| 1 | C1 | `Makefile`: `lint`, `test`, `check`, `up`, `down`, `profile` | `make check` = exactly what CI runs | ☐ |
| 1 | C2 | ruff (py 3.12, line 100), `cargo fmt --check`, `cargo clippy -D warnings` | Violations in other WSs' files go to them as Handoffs, not drive-by fixes | ☐ |
| 1 | C3 | GitHub Actions: parallel `python` (ruff, pytest + Postgres service), `rust` (cached), `web`, `docker` build. Runs on PR + main. Concurrency cancel | Green on a PR. Wall time in Evidence | ☐ |
| 1 | C10 | Dependency audit job: `pip-audit`, `npm audit --audit-level=high`, `cargo audit`, plus `.github/dependabot.yml` | Runs on every PR and fails on high/critical. After D0 + B1 land: 0 high/critical (Evidence row) | ☐ |
| 2 | C4 | `telemetry.py`: OTel SDK, Flask + SQLAlchemy instrumentation, OTLP from env. Jaeger in compose (`--profile obs`) | Request trace shows DB spans | ☐ |
| 2 | C5 | Spans `sim.build`, `sim.step[batch]`, `db.frames.insert`. Worker joined via `traceparent` | One trace covers POST → worker → frames | ☐ |
| 2 | C6 | `make profile`: fixed scenario + `py-spy` flamegraph. Before/after for P1 and P2 | Evidence rows + screenshots for the README | ☐ |
| 2 | C7 | Production containers: gunicorn `gthread`, no `--debug`, separate `worker` service, healthchecks, `depends_on: service_healthy` | Cold `docker compose up` works | ☐ |
| 2 | C11 | Hardening: non-root `USER`, slim multi-stage images (no toolchain shipped), `.dockerignore` excludes `.env` | `id -u` ≠ 0 in every container. Image sizes in Evidence | ☐ |
| 3 | C8 | `--scale worker=4` benchmark: a 20-run sweep vs 1 worker | Evidence row | ☐ |
| 3 | C9 | `infra/k8s/` Kustomize (api ×2, worker ×N, Postgres StatefulSet, Jaeger) + `scripts/kind-up.sh` *(first to cut)* | Killing an api pod keeps the UI up. Killing a worker → run reclaimed | ☐ |

## Evidence
| Date | Commit | Metric | Command | Value |
|---|---|---|---|---|
| 2026-11-24 | `e221a6f` (upstream) | npm vulnerabilities | `cd web && npm audit` | 24 (2 critical, 14 high, 6 moderate, 2 low) |
| 2026-11-24 | `e221a6f` (upstream) | Python vulnerabilities | `cd app && uvx --python 3.12 pip-audit -r requirements.txt` | 3 (`flask-cors` 5.0.1 → fix 6.0.0) |

## Handoffs
—

## Do not
Break the single-command reviewer path (`docker compose up --build`), make observability mandatory (it's opt-in via a
profile), or fix lint in files you don't own.
