#!/usr/bin/env bash
# Lists branches whose work is all in main, and deletes them when asked. Never main, never a branch with an open pull request.
# Usage: scripts/tidy_branches.sh <owner/repo> list|delete [extra branches, by name, that may go although they aren't merged]
set -euo pipefail
repo=$1 mode=$2; shift 2
open=$(gh api --paginate "repos/$repo/pulls?state=open&per_page=100" --jq '.[].head.ref')
gone=0
drop() { # branch, why
  if [ "$1" = main ] || grep -qxF -- "$1" <<< "$open"; then return 0; fi
  echo "$mode: $1 ($(git rev-parse --short "origin/$1"), $2)"
  if [ "$mode" = delete ]; then gh api -X DELETE "repos/$repo/git/refs/heads/$1" > /dev/null; fi
  gone=$((gone + 1))
}
while read -r b; do drop "$b" "merged"; done < <(git for-each-ref --merged origin/main --format='%(refname:strip=3)' refs/remotes/origin | grep -vx HEAD)
for b in "$@"; do
  if git show-ref -q --verify "refs/remotes/origin/$b" && ! git merge-base --is-ancestor "origin/$b" origin/main; then drop "$b" "not merged, named by hand"; fi
done
echo "$gone branches."
