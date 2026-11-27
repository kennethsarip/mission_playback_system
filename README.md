# Sedaro Nano: Live Mission Playback

I turned Sedaro Nano from a simulation that ran inside a single web request into a **live mission playback**
platform, where simulations of up to 32 bodies run as background jobs and stream into the browser as they compute.

## Start here
| | |
|---|---|
| 📄 **Write-up** | [**`WRITEUP.pdf`**](WRITEUP.pdf), in this folder: the key changes, why I made them, and how I used Claude Code and the other tools (about 2 pages) |
| 🎥 **Video** | [**Watch on Loom**](https://www.loom.com/share/0f2a8889c0774a0f9c3627cceefd1316): the app in action and the key design decisions |
| ▶️ **Run it** | [Run it](#run-it), below: one command with Docker |
| 📊 **Results** | [Results](#results), below |
| 🗂️ **Detail** | [`BUILT_HISTORY.md`](BUILT_HISTORY.md) records each build phase with its decisions and evidence, and [`CLAUDE.md`](CLAUDE.md) is the build guide Claude Code worked from |

![The run page: a five-body inner solar system replaying on one clock](files/screenshots/run.png)

## Run it
### What you need
- **Docker Desktop** (or Docker Engine with the Compose plugin), running. Python, Rust and Node are not needed on
  your machine: everything is built inside the containers.
- A few GB of free disk for the first build, and ideally 4 GB or more of memory for Docker.
- Free ports **3030** (web app), **8000** (API) and **5432** (database). To use other ports, see
  [If something goes wrong](#if-something-goes-wrong).

### Start it
1. Unzip the submission (or clone the repository) and open a terminal in the `sedaro-nano` folder.
2. Create the settings file from the example:
   ```sh
   cp .env.example .env
   ```
3. Build and start everything (database, migrations, API, one worker and the web app):
   ```sh
   docker compose up --build -d --wait
   ```
   The first build takes several minutes, because it compiles the Rust query parser and the web app. The command
   returns once every service is healthy. Later starts take seconds.
4. Open **http://localhost:3030**.

### Try it
1. In the builder, pick a preset such as **Earth–Moon** (or add your own bodies) and press **Run simulation**.
2. The run page opens straight away and draws the orbits as they are computed. Use **Pause**, drag the timeline,
   change the speed, or tick **Follow live**.
3. **Run history** in the sidebar lists every run. Tick two runs and press **Compare 2 runs** to play them on one
   clock.
4. Back in the builder, tick **Run as a sweep**, pick a body and a field to vary (in the Earth–Moon preset,
   `Body2` and `velocity.y` is the Moon's starting speed), enter a start, stop and count, and run it. The sweep page
   fills in as each run finishes.

To fill every page with examples in one go, run `scripts/demo.sh` (needs `curl` and `python3`, which macOS and
most Linux systems have). It starts one run per preset and a five-value sweep, and prints the links to open.

### Stop it
```sh
docker compose down        # stops everything; saved runs are kept for next time
docker compose down -v     # stops everything and deletes the saved runs
```

### If something goes wrong
- **A port is already in use.** Change it in `.env` and start again. `WEB_PORT` and `CORS_ORIGINS` must change
  together, `API_PORT` and `VITE_API_URL` must change together (the API address is built into the web app, so
  rebuild with `docker compose up --build -d --wait`), and `PG_PORT` can change on its own.
- **The build is very slow or Docker stops responding.** Give Docker more memory or disk in Docker Desktop's
  settings, or stop other running containers.
- **The page loads but runs never start.** Check that every service is up with `docker compose ps`, and read the
  logs with `docker compose logs app worker`.

### Optional commands
These use `make` (built into macOS and Linux). `make check` also needs uv, Node and Rust installed locally.

| Command | What it does |
|---|---|
| `make obs` | The stack plus Jaeger tracing at http://localhost:16686, where each run is one timeline |
| `docker compose up -d --scale worker=3` | Runs three workers instead of one |
| `scripts/bench_sweep.sh` | Times one 20-run sweep with 1 and 4 workers (the stack must be up) |
| `make dev` | The same stack with hot reload, for development |
| `make check` | The lint, tests and audits that CI runs |
| `make writeup` | Rebuilds `WRITEUP.pdf` (needs [tectonic](https://tectonic-typesetting.github.io)) |
| `make dist` | Builds the submission zip from the committed files |

| Builder with live preview | Sweep: one run per value |
|---|---|
| ![Builder](files/screenshots/builder.png) | ![Sweep](files/screenshots/sweep.png) |
| **Run history** | **Compare two runs on one clock** |
| ![History](files/screenshots/history.png) | ![Compare](files/screenshots/compare.png) |

## Results
| Metric | Original | Now |
|---|---|---|
| Max energy error over 17 orbits | 8.7 % | **0.00087 %** |
| Earth's drift from its start, over 17 orbits | 74.85 in a straight line (Earth ignored gravity) | **5.75** (the default start's small net momentum) |
| Simulate 500 / 2,000 / 5,000 steps | 0.03 / 0.31 / 1.78 s, growing quadratically | **0.016 / 0.063 / 0.155 s**, growing linearly |
| Build a simulation, 2 / 8 / 32 bodies | 61 / 257 / 1,074 ms | **3.7 / 4.3 / 8.8 ms** |
| Submit a run | 0.18–0.28 s, blocking until the run finished | **0.007–0.018 s**, queued for a worker |
| First results on screen | after the whole run | **1.27 s** after pressing Run |
| Wait before a worker starts a queued run | median 657 ms | **median 7 ms** |
| A 20-run sweep with 1 / 2 / 4 workers | one run at a time, inside the request | **17.4 / 11.7 / 8.7 s** |
| Container images, API and worker / web | 1.74 GB / 2 GB, running as root | **315 MB / 98 MB**, non-root, read-only |
| Known-vulnerable dependencies | 27 (24 npm, 3 Python) | **0** |
| Automated tests, each shown to fail when its behaviour breaks | 4 pytest + 1 cargo | **541** |
| Accessibility violations on the main pages (axe, WCAG A/AA) | not measured | **0** |

Each number traces to the command that produced it in [`BUILT_HISTORY.md`](BUILT_HISTORY.md) or
[`CLAUDE.md`](CLAUDE.md) §11.

## What I'd do with more time
- **Faster frame writes.** Saving results is 85 % of a run's time and the reason four workers give only a 2×
  speedup. A prototype showed Postgres `COPY` is only about 20 % faster than the current inserts, so the next step
  is profiling the Python side that builds the rows.
- **Kubernetes.** Two API replicas, several workers and Postgres with a persistent volume on a local cluster, so
  losing one API instance no longer takes the UI down. Workers already recover the runs of a crashed worker.
- **Continuous deployment.** On merge, publish the images tagged with the commit, deploy them to staging, run a
  smoke test and promote the same images to production, with rollback by redeploying the previous tag.

## Tools and AI usage
How I used Claude Code and the other tools is described in the last section of
[`WRITEUP.pdf`](WRITEUP.pdf).
