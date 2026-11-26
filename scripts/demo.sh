#!/usr/bin/env bash
# Seed a clean demo through the API (the stack must be up: `make up`): one run of each preset and a
# five-value sweep of the Moon's starting speed, so every page has something to show. Prints the
# URLs to open. Safe to run again: it only adds runs.
set -euo pipefail

cd "$(dirname "$0")/.."
if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi
API="${API_URL:-http://localhost:${API_PORT:-8000}}"
WEB="${WEB_URL:-http://localhost:${WEB_PORT:-3030}}"

curl -sf "$API/healthz" >/dev/null || { echo "demo: the API at $API is not healthy: start the stack with 'make up'" >&2; exit 1; }

curl -sf "$API/presets" | python3 -c '
import json, sys, urllib.request
api, web = sys.argv[1], sys.argv[2]
presets = {p["id"]: p["scenario"] for p in json.load(sys.stdin)["presets"]}

def post(path, body):
    req = urllib.request.Request(api + path, data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req) as resp:
        return json.load(resp)

for preset_id in ("earth-moon", "inner-solar-system", "figure-eight"):
    run = post("/runs", {"scenario": presets[preset_id], "iterations": 3000})
    print(f"run    {preset_id:<20} " + web + "/runs/" + run["id"])

base = presets["earth-moon"]
moon = min(base["agents"], key=lambda a: base["agents"][a]["mass"])
v = base["agents"][moon]["velocity"]["y"]
values = [round(v * f, 4) for f in (0.8, 0.9, 1.0, 1.1, 1.2)]
sweep = post("/sweeps", {"base": base, "param_path": f"agents.{moon}.velocity.y", "values": values,
                         "iterations": 2000})
print(f"sweep  {moon} velocity.y {values}  " + web + "/sweeps/" + sweep["id"])
print(f"history                     {web}/runs")
' "$API" "$WEB"
