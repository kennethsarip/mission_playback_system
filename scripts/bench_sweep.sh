#!/usr/bin/env bash
# M8.1 worker-scaling benchmark: the same sweep with 1 worker vs 4 (CLAUDE.md §10).
#
#   make up                     # the stack must be running (production mode)
#   scripts/bench_sweep.sh      # or: WORKERS="1 2 4" RUNS=20 ITERATIONS=5000 REPEAT=3 scripts/bench_sweep.sh
#
# For each worker count it scales the compose `worker` service, submits a RUNS-value sweep of the
# preset's lightest body's starting speed, and times it from the POST until GET /sweeps/{id}/stream
# says `done` (one connection, no polling). Every run must succeed, or the script fails. It prints
# the median of REPEAT sweeps per worker count, then restores the original number of workers.
set -euo pipefail

cd "$(dirname "$0")/.."
# Ports come from .env when present, the same values docker compose uses.
if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi
API="${API_URL:-http://localhost:${API_PORT:-8000}}"
WORKERS="${WORKERS:-1 4}"
RUNS="${RUNS:-20}"
ITERATIONS="${ITERATIONS:-5000}"
REPEAT="${REPEAT:-3}"
PRESET="${PRESET:-earth-moon}"

die() {
  echo "bench_sweep: $*" >&2
  exit 1
}

curl -sf "$API/healthz" >/dev/null || die "the API at $API is not healthy: start the stack with 'make up'"

original=$(docker compose ps -q worker | wc -l | tr -d ' ')
restore() { docker compose up -d --no-deps --scale "worker=${original}" worker >/dev/null 2>&1 || true; }
trap restore EXIT

# The sweep body: RUNS evenly spaced starting speeds, 0.8× to 1.2× the preset's value.
body=$(curl -sf "$API/presets" | python3 -c '
import json, sys
preset_id, runs, iterations = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
presets = {p["id"]: p for p in json.load(sys.stdin)["presets"]}
if preset_id not in presets:
    sys.exit(f"bench_sweep: no preset {preset_id!r} (have: {sorted(presets)})")
scenario = presets[preset_id]["scenario"]
agent = min(scenario["agents"], key=lambda a: scenario["agents"][a]["mass"])
v = scenario["agents"][agent]["velocity"]["y"] or 0.1
values = [round(v * (0.8 + 0.4 * i / (runs - 1)), 9) for i in range(runs)]
print(json.dumps({"base": scenario, "param_path": f"agents.{agent}.velocity.y",
                  "values": values, "iterations": iterations}))
' "$PRESET" "$RUNS" "$ITERATIONS")

idle() {
  curl -sf "$API/runs?limit=100" | python3 -c '
import json, sys
busy = [r["id"] for r in json.load(sys.stdin)["items"] if r["status"] in ("queued", "running")]
sys.exit(1 if busy else 0)'
}

# One sweep: seconds from POST /sweeps until its stream ends with `done`.
time_sweep() {
  local start id end
  start=$(python3 -c 'import time; print(time.monotonic())')
  id=$(curl -sf -X POST "$API/sweeps" -H 'Content-Type: application/json' -d "$body" |
    python3 -c 'import json, sys; print(json.load(sys.stdin)["id"])')
  # The server closes the stream after `done`; --max-time bounds a stuck sweep.
  curl -sfN --max-time 1800 "$API/sweeps/$id/stream" | grep -q '^event: done' || die "sweep $id never finished"
  end=$(python3 -c 'import time; print(time.monotonic())')
  curl -sf "$API/sweeps/$id" | python3 -c '
import json, sys
runs = json.load(sys.stdin)["runs"]
bad = [(r["id"], r["status"]) for r in runs if r["status"] != "succeeded"]
sys.exit(f"bench_sweep: runs did not succeed: {bad}" if bad else 0)'
  python3 -c "print(f'{$end - $start:.2f}')"
}

echo "bench_sweep: $RUNS runs × $ITERATIONS iterations ($PRESET), median of $REPEAT, on $(docker info --format '{{.NCPU}}') CPUs"
printf '%-8s %-24s %s\n' workers 'seconds (each sweep)' median
for n in $WORKERS; do
  docker compose up -d --no-deps --wait --scale "worker=${n}" worker >/dev/null 2>&1 || die "could not scale to $n workers"
  running=$(docker compose ps -q --status running worker | wc -l | tr -d ' ')
  [[ "$running" == "$n" ]] || die "asked for $n workers, $running are running"
  idle || die "other runs are queued or running: they would skew the timing"
  times=()
  for _ in $(seq "$REPEAT"); do
    times+=("$(time_sweep)")
  done
  median=$(printf '%s\n' "${times[@]}" | sort -n | awk '{a[NR]=$1} END {print (NR % 2) ? a[(NR+1)/2] : (a[NR/2] + a[NR/2+1]) / 2}')
  printf '%-8s %-24s %s\n' "$n" "${times[*]}" "$median"
done
