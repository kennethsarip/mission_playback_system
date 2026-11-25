#!/usr/bin/env bash
# Record a py-spy flamegraph of one simulation into files/perf/<name>.svg, plus its collapsed
# stacks (<name>.folded: one "stack count" line per sampled stack, for computing shares).
#
#   scripts/profile.sh <git-ref | current> <name> <iterations> [bodies]
#
# Runs in Docker (Linux), so it needs no sudo on macOS and uses the production Python. A git ref is
# checked out into a temporary worktree and its app/ is profiled with today's parser binary, whose
# single-query output is unchanged (queries/tests/cli.rs).
set -euo pipefail

if [ $# -lt 3 ]; then
  echo "usage: $0 <git-ref | current> <name> <iterations> [bodies]" >&2
  exit 2
fi
ref=$1 name=$2
shift 2
workload=("$@") # iterations [bodies]

root=$(git rev-parse --show-toplevel)
out="$root/files/perf"
image=sedaro-nano-profile
mkdir -p "$out"
docker build --quiet --target profile -f "$root/app/Dockerfile" -t "$image" "$root" >/dev/null

app="$root/app"
if [ "$ref" != current ]; then
  tmp=$(mktemp -d)
  trap 'git -C "$root" worktree remove --force "$tmp"' EXIT
  git -C "$root" worktree add --quiet --detach "$tmp" "$ref"
  app="$tmp/app"
fi

record() { # <format> <output file>
  # SYS_PTRACE lets py-spy read the profiled process's memory.
  docker run --rm --cap-add SYS_PTRACE \
    -v "$app:/app" -v "$root/scripts/profile_target.py:/profile/target.py:ro" -v "$out:/out" \
    -w /app -e PYTHONPATH=/app "$image" \
    py-spy record --rate 500 --format "$1" -o "/out/$2" -- \
    python /profile/target.py "${workload[@]}"
}
record flamegraph "$name.svg" >/dev/null
record raw "$name.folded" >/dev/null
echo "wrote files/perf/$name.svg and files/perf/$name.folded"
