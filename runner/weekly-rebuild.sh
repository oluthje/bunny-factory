#!/usr/bin/env bash
# The weekly snapshot rebuild, run by launchd (runner/launchd/install.sh) every Sunday at 03:00.
#
#   runner/weekly-rebuild.sh   build from origin/main, push, point the factory at it, prune
#
# It builds from a worktree of its own (../bunny-factory-weekly-snapshot, detached at origin/main),
# so the snapshot matches what's deployed whatever state this checkout is in. Then:
#   - logs the Daytona CLI in with DAYTONA_API_KEY (its own login expires)
#   - runner/build-snapshot.sh, which pushes the snapshot
#   - fly secrets set FACTORY_SNAPSHOT=<new>; FACTORY_SNAPSHOT in .env too
#   - deletes all but the newest 2 snapshots, keeping one to roll back to
# It skips the run if Docker isn't running. Each run writes runner/out/weekly-<stamp>.log and
# runner/out/weekly-status, and shows a macOS notification (and a Slack message when
# SLACK_WEBHOOK_URL is set in .env).
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

REPO=$(cd "$(dirname "$0")/.." && pwd)
ENV_FILE=${ENV_FILE:-$REPO/.env}
BUILD_TREE=${BUILD_TREE:-$(dirname "$REPO")/bunny-factory-weekly-snapshot}
FLY_APP=${FLY_APP:-oscar-bunny-factory}
KEEP=2
OUT=$REPO/runner/out
STAMP=$(date +%Y%m%d-%H%M)
mkdir -p "$OUT"
LOG=$OUT/weekly-$STAMP.log
exec >>"$LOG" 2>&1
echo "weekly rebuild $STAMP"

set -a; source "$ENV_FILE"; set +a
DT=${DAYTONA_CLI:-daytona-v0}
PREFIX=${SNAPSHOT_NAME:-bunny-agent}-warm-

notify() { # notify ok|failed|skipped "message"
  local title="Bunny snapshot: $1"
  osascript -e "display notification \"$2\" with title \"$title\"" || true
  if [[ -n ${SLACK_WEBHOOK_URL:-} ]]; then
    curl -fsS -X POST -H 'Content-type: application/json' \
      --data "$(jq -n --arg t "$title: $2" '{text: $t}')" "$SLACK_WEBHOOK_URL" >/dev/null || true
  fi
  printf '%s %s %s\n' "$1" "$(date '+%Y-%m-%d %H:%M')" "$2" >"$OUT/weekly-status"
  echo "$1: $2"
}
step=start
trap 'notify failed "failed at $step; see $LOG"' ERR

# One run at a time.
LOCK=$OUT/weekly.lock
mkdir "$LOCK" 2>/dev/null || { notify skipped "another rebuild is running ($LOCK)"; exit 0; }
trap 'rmdir "$LOCK"' EXIT

if ! docker info >/dev/null 2>&1; then notify skipped "Docker isn't running"; exit 0; fi

step="updating the build worktree"
git -C "$REPO" fetch -q origin main
if [[ -d $BUILD_TREE ]]; then
  git -C "$BUILD_TREE" checkout -q --detach origin/main
  git -C "$BUILD_TREE" reset -q --hard origin/main
else
  git -C "$REPO" worktree add -q --detach "$BUILD_TREE" origin/main
fi
echo "building from $(git -C "$BUILD_TREE" rev-parse --short HEAD)"

step="logging in to Daytona"
"$DT" login --api-key "$DAYTONA_API_KEY" >/dev/null

step="building and pushing"
rm -f "$BUILD_TREE/runner/out/latest-snapshot"
ENV_FILE=$ENV_FILE "$BUILD_TREE/runner/build-snapshot.sh"
new=$(cat "$BUILD_TREE/runner/out/latest-snapshot")
[[ $new == "$PREFIX"* ]]

step="setting FACTORY_SNAPSHOT on Fly"
fly secrets set "FACTORY_SNAPSHOT=$new" -a "$FLY_APP"
tmp=$(mktemp)
grep -v '^FACTORY_SNAPSHOT=' "$ENV_FILE" >"$tmp" || true
printf "FACTORY_SNAPSHOT='%s'\n" "$new" >>"$tmp"
cat "$tmp" >"$ENV_FILE"; rm -f "$tmp"

step="pruning old snapshots"
# Stamps sort by time, so the newest $KEEP are the last lines.
old=$("$DT" snapshot list -f json -l 200 2>/dev/null | jq -r --arg p "$PREFIX" '.[].name | select(startswith($p))' \
  | sort | awk -v k="$KEEP" '{a[NR] = $0} END {for (i = 1; i <= NR - k; i++) print a[i]}')
for s in $old; do
  [[ $s == "$new" ]] && continue
  echo "deleting $s"; "$DT" snapshot delete "$s" >/dev/null
done

notify ok "$new is live"
