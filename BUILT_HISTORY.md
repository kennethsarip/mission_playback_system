# Built history

Completed milestones, newest first. When a milestone merges to `main`, its section moves here from `CLAUDE.md` §10,
together with its evidence rows from §11. Each entry records what was built, why, how it was verified, and anything
surprising along the way. The remaining plan lives in [`CLAUDE.md`](CLAUDE.md).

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
