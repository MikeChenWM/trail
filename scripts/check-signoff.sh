#!/usr/bin/env bash
# Fails when a commit in <base>..<head> has no "Signed-off-by:" line for its author (the Developer
# Certificate of Origin, CONTRIBUTING.md). Merge commits and bots are left out. The DCO workflow runs it
# on every pull request; run it yourself before you push:
#
#   bash scripts/check-signoff.sh main HEAD
set -euo pipefail

base="${1:?Usage: bash scripts/check-signoff.sh <base> <head>}"
head="${2:-HEAD}"
missing=0
checked=0
for c in $(git rev-list --no-merges "$base..$head"); do
  author="$(git log -1 --format='%an <%ae>' "$c")"
  case "$author" in *"[bot]"*) continue ;; esac
  checked=$((checked + 1))
  if ! git log -1 --format='%B' "$c" | grep -qiF "Signed-off-by: $author"; then
    echo "Not signed off by its author ($author): $(git log -1 --format='%h %s' "$c")"
    missing=$((missing + 1))
  fi
done
if [ "$missing" -gt 0 ]; then
  echo
  echo "$missing of $checked commits lack a sign-off. Add it to each with: git rebase --signoff $base"
  echo "then push again (git push --force-with-lease). What it means: https://developercertificate.org"
  exit 1
fi
echo "All $checked commits are signed off."
