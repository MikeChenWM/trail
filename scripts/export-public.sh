#!/usr/bin/env bash
# Makes the public repository's tree from a ref here (main by default): its files without what stays private
# (PRIVATE below: the cloud's site), as one commit with none of this repository's history.
#
#   bash scripts/export-public.sh <folder> [ref]
#
# A folder that doesn't exist becomes a new repository whose first commit is that tree. A clone of the public
# repository gets the tree as its next commit on the branch it's on, with whatever the export no longer has taken
# out. Any other folder is refused, and so is a tree that fails checks/public.test.ts. The commit's author is
# PUBLIC_AUTHOR ("Name <address>"), else who git commits here as when that address is GitHub's no-reply one,
# else that name with the no-reply address for PUBLIC_GITHUB (the account the repository lives under). A new
# repository commits as the same author from then on. Nothing is pushed: read the commit, then push it by hand.
set -euo pipefail

# What never goes public (docs/design.md, Licenses and Releases).
PRIVATE=(apps/site)

out="${1:?Usage: bash scripts/export-public.sh <folder> [ref]}"
ref="${2:-main}"
here="$(cd "$(dirname "$0")/.." && pwd)"
git -C "$here" rev-parse --verify --quiet "$ref^{commit}" >/dev/null || { echo "No commit $ref here." >&2; exit 1; }

if [ -e "$out" ]; then
  [ -d "$out/.git" ] || { echo "$out exists and isn't a clone of the public repository; give a new folder or the clone." >&2; exit 1; }
  [ -z "$(git -C "$out" status --porcelain)" ] || { echo "$out has changes of its own; commit or drop them first." >&2; exit 1; }
  git -C "$out" rev-parse --verify --quiet HEAD >/dev/null || { echo "$out has no commit yet." >&2; exit 1; }
  [ "$(git -C "$(cd "$out" && pwd)" rev-parse --show-toplevel)" != "$(git -C "$here" rev-parse --show-toplevel)" ] || { echo "$out is this repository." >&2; exit 1; }
  fresh=""
else
  fresh=1
fi

github="${PUBLIC_GITHUB:-MikeChenWM}"
ident="$(git -C "$here" var GIT_AUTHOR_IDENT | sed 's/> .*/>/')"
case "$ident" in
  *@users.noreply.github.com\>) here_author="$ident" ;;
  *) here_author="${ident% <*} <$github@users.noreply.github.com>" ;;
esac
author="${PUBLIC_AUTHOR:-$here_author}"
[[ "$author" =~ ^[^\<]+\ \<[^\>]+\>$ ]] || { echo "PUBLIC_AUTHOR must read \"Name <address>\"." >&2; exit 1; }

# The tree, made apart first, so a refused export leaves the folder as it was.
tree="$(mktemp -d)"
trap 'rm -rf "$tree"' EXIT
git -C "$here" archive --format=tar "$ref" | tar -x -C "$tree"
for p in "${PRIVATE[@]}"; do rm -rf "${tree:?}/$p"; done
# The lockfile no longer names the packages taken out; nothing is fetched to say so.
(cd "$tree" && pnpm install --lockfile-only --offline >/dev/null 2>&1) || { echo "The lockfile couldn't be written without ${PRIVATE[*]}: run pnpm install here first." >&2; exit 1; }
for p in "${PRIVATE[@]}"; do
  ! grep -q "^  $p:" "$tree/pnpm-lock.yaml" || { echo "pnpm-lock.yaml still names $p." >&2; exit 1; }
done

# The same check every merge runs, on exactly what goes out, with this checkout's packages lent for it.
[ -f "$tree/checks/public.test.ts" ] || { echo "$ref has no checks/public.test.ts; refusing to export it unchecked." >&2; exit 1; }
git -C "$tree" init -q -b main
lent=()
for d in "$here/node_modules" "$here"/apps/*/node_modules "$here"/packages/*/node_modules; do
  [ -d "$d" ] || continue
  to="$tree/${d#"$here"/}"
  [ -d "$(dirname "$to")" ] && ln -s "$d" "$to" && lent+=("$to")
done
ok=1
(cd "$tree" && git add -A && "$here/node_modules/.bin/vitest" run --dir checks public.test.ts >/dev/null 2>&1) || ok=0
rm -f ${lent[@]+"${lent[@]}"}
rm -rf "$tree/.git"
[ "$ok" = 1 ] || { echo "The tree of $ref fails checks/public.test.ts; run it here to see why. Nothing was exported." >&2; exit 1; }

name="${author% <*}"
email="${author##*<}"; email="${email%>}"
when="$(git -C "$here" log -1 --format=%cI "$ref")"
if [ -n "$fresh" ]; then
  mkdir -p "$out"
  git -C "$out" init -q -b main
  git -C "$out" config user.name "$name"
  git -C "$out" config user.email "$email"
fi
# The clone's files become the tree's, its .git aside: what the export no longer has goes too.
find "$out" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
(cd "$tree" && tar -cf - .) | (cd "$out" && tar -xf -)
(
  cd "$out"
  git add -A
  if [ -z "$fresh" ] && git diff --cached --quiet; then echo "$out: already $ref's tree. Nothing to commit."; exit 0; fi
  GIT_AUTHOR_NAME="$name" GIT_AUTHOR_EMAIL="$email" GIT_AUTHOR_DATE="$when" \
  GIT_COMMITTER_NAME="$name" GIT_COMMITTER_EMAIL="$email" GIT_COMMITTER_DATE="$when" \
    git -c commit.gpgsign=false commit -q -m "$([ -n "$fresh" ] && echo Trail || echo "Trail as of ${when%%T*}")"
  echo "$out: one commit by $author, $(git ls-files | wc -l | tr -d ' ') files, from $ref without ${PRIVATE[*]}. Nothing pushed."
)
