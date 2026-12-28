#!/usr/bin/env bash
# Stops a release unless CI passed for exactly this commit on main. Waits while CI is still running.
# Usage: scripts/tests_passed.sh <owner/repo> <commit>   (needs gh with permission to read Actions)
set -euo pipefail
repo=$1 sha=$2
for ((i = 0; i < ${TRIES:-60}; i++)); do
  # The newest run counts; running CI again on GitHub updates that same run.
  run=$(gh api "repos/$repo/actions/workflows/ci.yml/runs?head_sha=$sha&branch=main&event=push&per_page=1" \
    --jq '.workflow_runs[0] | if . == null then "none" else .status + " " + (.conclusion // "-") + " " + .html_url end')
  read -r status conclusion url <<< "$run"
  case "$status" in
    completed)
      if [ "$conclusion" = success ]; then echo "The tests passed for this version: $url"; exit 0; fi
      echo "::error::Not released: the tests for this version ended with '$conclusion'. Run them again at $url, then run this deploy again."
      exit 1 ;;
    none) # A push to main and its tag can arrive together, so give CI a minute to appear.
      if ((i >= 3)); then echo "::error::Not released: no tests ran for this version on main. Release a commit that is on main."; exit 1; fi
      echo "No tests found yet for this version." ;;
    *) echo "The tests are still running ($status)." ;;
  esac
  sleep "${PAUSE:-30}"
done
echo "::error::Not released: the tests are still running. Run this deploy again when they are done."
exit 1
