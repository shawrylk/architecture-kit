#!/usr/bin/env bash
# Lead check: run the test files that a branch changed on a real database, then the type check.
# Usage: lead-check.sh <base ref> <worktree>...
#   <base ref>   the ref that each branch started from, for example origin/main
#   <worktree>   a checkout of one branch, as a path
# Settings (environment):
#   LEAD_TEST_CMD        the test command, which gets the changed test files as arguments.
#                        Default: npx qc throwaway-db -- pnpm exec vitest run
#   LEAD_TYPECHECK_CMD   the type check command. Default: npx qc typecheck
#   LEAD_TEST_PATTERN    the extended regular expression of a test file. Default: \.test\.(ts|tsx|mjs|js)$
#   LEAD_TEST_EXCLUDE    an extended regular expression of test files to skip. Default: none
#   LEAD_CHECK_LOG       the result file. Default: standard output
# Prints one line per result and "CHECK END" last. Exits 1 when a test run or a type check fails.
set -u
[ $# -ge 2 ] || { echo "usage: lead-check.sh <base ref> <worktree>..." >&2; exit 2; }
base=$1; shift
test_cmd=${LEAD_TEST_CMD:-npx qc throwaway-db -- pnpm exec vitest run}
type_cmd=${LEAD_TYPECHECK_CMD:-npx qc typecheck}
pattern=${LEAD_TEST_PATTERN:-'\.test\.(ts|tsx|mjs|js)$'}
exclude=${LEAD_TEST_EXCLUDE:-}
log=${LEAD_CHECK_LOG:-}
failed=0
say() { if [ -n "$log" ]; then echo "$*" >> "$log"; else echo "$*"; fi; }
for worktree in "$@"; do
  name=$(basename "$worktree")
  cd "$worktree" 2>/dev/null || { say "$name MISSING WORKTREE"; failed=1; continue; }
  # A deleted test file cannot run, so the list leaves it out.
  files=()
  while IFS= read -r file; do
    [ -n "$exclude" ] && echo "$file" | grep -qE "$exclude" && continue
    files+=("$file")
  done < <(git diff --name-only --diff-filter=d "$base...HEAD" | grep -E "$pattern")
  say "== $name $(date -u +%H:%MZ) test files: ${#files[@]}"
  if [ ${#files[@]} -eq 0 ]; then
    say "$name NO TEST FILES"
  else
    out=$(mktemp)
    bash -c "$test_cmd \"\$@\"" lead-check "${files[@]}" > "$out" 2>&1; code=$?
    [ $code -ne 0 ] && { failed=1; while IFS= read -r line; do say "$name | $line"; done < <(sed 's/\x1b\[[0-9;]*m//g' "$out" | tail -n 15 | cut -c1-220); }
    say "$name tests exit $code"
    rm -f "$out"
  fi
  bash -c "$type_cmd" > /dev/null 2>&1; code=$?
  [ $code -ne 0 ] && failed=1
  say "$name typecheck exit $code"
done
say "CHECK END $(date -u +%H:%MZ)"
exit $failed
