#!/usr/bin/env bash
# Candidate build: merge a list of reviewed branches into one new worktree. A branch with a conflict is skipped and listed.
# Usage: build-candidate.sh <name> <base branch> <branch>...
#   <name>          the name of the candidate. The worktree is <repo root>/.worktree/<name>.
#   <base branch>   the remote branch that the candidate starts from, for example main
#   <branch>        a reviewed remote branch, in merge order
# Run it inside the repository. The repository root comes from git.
# Settings (environment):
#   CANDIDATE_REMOTE   the remote. Default: origin
#   CANDIDATE_DIR      the worktree path. Default: <repo root>/.worktree/<name>
#   CANDIDATE_BRANCH   the new local branch. Default: candidate/<name>
#   CANDIDATE_LOG      the result file. Default: standard output
# Prints "OK <branch>", "CONFLICT <branch>: <files>" or "MISSING <branch>", then "BUILD END".
# Exits 1 when the worktree cannot start, else 0. Read the list to see what the candidate holds.
set -u
[ $# -ge 3 ] || { echo "usage: build-candidate.sh <name> <base branch> <branch>..." >&2; exit 2; }
name=$1; base=$2; shift 2
remote=${CANDIDATE_REMOTE:-origin}
root=$(git rev-parse --show-toplevel) || exit 1
dir=${CANDIDATE_DIR:-$root/.worktree/$name}
branch=${CANDIDATE_BRANCH:-candidate/$name}
log=${CANDIDATE_LOG:-}
say() { if [ -n "$log" ]; then echo "$*" >> "$log"; else echo "$*"; fi; }
git -C "$root" fetch -q "$remote" "$base" || { say "FETCH FAIL $base"; exit 1; }
git -C "$root" worktree add -q -b "$branch" "$dir" "$remote/$base" > /dev/null 2>&1 || { say "WORKTREE FAIL $dir"; exit 1; }
merged=0; skipped=0
for b in "$@"; do
  if ! git -C "$dir" fetch -q "$remote" "$b" 2>/dev/null; then say "MISSING $b"; skipped=$((skipped + 1)); continue; fi
  if git -C "$dir" merge -q --no-edit "$remote/$b" > /dev/null 2>&1; then
    say "OK $b"; merged=$((merged + 1))
  else
    say "CONFLICT $b: $(git -C "$dir" diff --name-only --diff-filter=U | tr '\n' ' ')"
    git -C "$dir" merge --abort 2>/dev/null
    skipped=$((skipped + 1))
  fi
done
say "BUILD END $(date -u +%H:%MZ) merged=$merged skipped=$skipped worktree=$dir"
