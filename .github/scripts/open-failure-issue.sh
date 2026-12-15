#!/usr/bin/env bash
# Opens an issue when a scheduled workflow fails (E67), so the owner hears of it whatever
# their Actions email settings: GitHub emails a scheduled run's failure only to whoever last
# changed its schedule, and only if that's turned on. The issue mentions the repository's
# owner, which notifies them. One issue a day per workflow: later failures that day add
# nothing, so an hourly check doesn't send 24 notices.
#
#   open-failure-issue.sh "Health check failed"   (needs GH_TOKEN, GH_REPO, RUN_URL)
set -euo pipefail

title="$1 ($(date -u +%Y-%m-%d))"
open=$(gh issue list --state open --search "\"$title\" in:title" --json title --jq "[.[] | select(.title == \"$title\")] | length")
if [ "$open" != "0" ]; then
  echo "already open: $title"
  exit 0
fi
{
  echo "@$GITHUB_REPOSITORY_OWNER this scheduled run failed: $RUN_URL"
  echo
  echo "What it checks and what to do are in docs/RUNBOOK.md. Close this issue once it's dealt with."
} > "$RUNNER_TEMP/failure.md"
gh issue create --title "$title" --body-file "$RUNNER_TEMP/failure.md"
