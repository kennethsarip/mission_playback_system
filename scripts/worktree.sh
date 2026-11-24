#!/usr/bin/env bash
# Create a git worktree for one workstream, with its own branch, ports, and compose project.
#   usage: scripts/worktree.sh <a|b|c|d> <topic>      e.g. scripts/worktree.sh b runs-api
# Port plan is documented in CLAUDE.md §2.
set -euo pipefail

ws="${1:?workstream letter a|b|c|d required}"
topic="${2:?topic required (kebab-case)}"

case "$ws" in
  a) offset=1 ;; b) offset=2 ;; c) offset=3 ;; d) offset=4 ;;
  *) echo "unknown workstream '$ws' (expected a|b|c|d)" >&2; exit 1 ;;
esac

repo_root="$(git rev-parse --show-toplevel)"
wt_root="$(dirname "$repo_root")/$(basename "$repo_root")-wt"
wt_path="$wt_root/ws-$ws"
branch="ws-$ws/$topic"

if [[ -e "$wt_path" ]]; then
  echo "worktree already exists: $wt_path (remove with: git worktree remove $wt_path)" >&2
  exit 1
fi

mkdir -p "$wt_root"
git -C "$repo_root" worktree add -b "$branch" "$wt_path" main

web_port=$((3030 + offset))
api_port=$((8000 + offset))
cat > "$wt_path/.env" <<EOF
COMPOSE_PROJECT_NAME=sedaro-nano-ws-$ws
WEB_PORT=$web_port
API_PORT=$api_port
JAEGER_UI_PORT=$((16686 + offset))
PG_PORT=$((5432 + offset))
VITE_API_URL=http://localhost:$api_port
CORS_ORIGINS=http://localhost:$web_port
EOF

cat <<EOF
Worktree ready: $wt_path  (branch $branch)
  web http://localhost:$web_port   api http://localhost:$api_port
Next:
  cd $wt_path && claude
  First prompt: "Read docs/workstreams/WS-$(echo "$ws" | tr a-z A-Z)-*.md and start Phase 1."
EOF
