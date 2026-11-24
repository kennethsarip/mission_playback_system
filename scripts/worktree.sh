#!/usr/bin/env bash
# Create a second worktree for a parallel milestone (CLAUDE.md §12, e.g. M6 alongside M5).
#   usage: scripts/worktree.sh <slot 1-4> <branch>      e.g. scripts/worktree.sh 1 m6-observability
# Each slot gets its own ports and compose project so its stack can run next to main's (3030/8000).
set -euo pipefail

slot="${1:?slot 1-4 required}"
branch="${2:?branch name required (e.g. m6-observability)}"
[[ "$slot" =~ ^[1-4]$ ]] || { echo "slot must be 1-4" >&2; exit 1; }

repo_root="$(git rev-parse --show-toplevel)"
wt_path="$(dirname "$repo_root")/$(basename "$repo_root")-wt/$branch"
[[ -e "$wt_path" ]] && { echo "already exists: $wt_path (remove: git worktree remove $wt_path)" >&2; exit 1; }

mkdir -p "$(dirname "$wt_path")"
git -C "$repo_root" worktree add -b "$branch" "$wt_path" main

web_port=$((3030 + slot)); api_port=$((8000 + slot))
cat > "$wt_path/.env" <<EOF
COMPOSE_PROJECT_NAME=sedaro-nano-$slot
WEB_PORT=$web_port
API_PORT=$api_port
PG_PORT=$((5432 + slot))
JAEGER_UI_PORT=$((16686 + slot))
VITE_API_URL=http://localhost:$api_port
CORS_ORIGINS=http://localhost:$web_port
EOF

cat <<EOF
Worktree ready: $wt_path  (branch $branch)
  web http://localhost:$web_port   api http://localhost:$api_port
Next: code "$wt_path"   then run \`claude\` in its terminal and name the milestone to build (CLAUDE.md §10).
Remove when merged: git worktree remove "$wt_path" && git branch -d $branch
EOF
