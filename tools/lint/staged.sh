#!/bin/sh
# Lints the staged TypeScript files as the index holds them (the pre-commit hook). The index tree is checked out to a
# temp dir, so the linter sees exactly what is committed, imports included, also when the commit is built from a
# private index (GIT_INDEX_FILE) while the working tree holds other, uncommitted changes.
set -eu
root=$(git rev-parse --show-toplevel)
list=$(mktemp)
tmp=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -rf "$tmp" "$list"' EXIT
git diff --cached --name-only -z --diff-filter=ACMR -- '*.ts' ':!src/gen/' > "$list"
[ -s "$list" ] || exit 0
[ -x "$root/tools/lint/node_modules/.bin/eslint" ] || { echo "lint: tools/lint has no node_modules; run npm install" >&2; exit 1; }
git checkout-index -a --prefix="$tmp/"
ln -s "$root/node_modules" "$tmp/node_modules"
ln -s "$root/tools/lint/node_modules" "$tmp/tools/lint/node_modules"
# generated sources are not tracked (npm run gen): use the working tree's
if [ -d "$root/src/gen" ]; then ln -s "$root/src/gen" "$tmp/src/gen"; fi
cd "$tmp"
# report the repo's paths, not the temp dir's
out=$(xargs -0 tools/lint/node_modules/.bin/eslint -c tools/lint/eslint.config.js --no-warn-ignored < "$list" 2>&1) || {
  printf '%s\n' "$out" | sed "s|$tmp/||g" >&2
  exit 1
}
