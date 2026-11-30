#!/usr/bin/env bash
# Waiter: start a queued run when a run slot is free. Use it when all run slots are full.
# Usage: start-when-free.sh [--max <n>] [--match <text>] [--every <seconds>] [--log <file>] [--out <file>] -- <command>...
#   --max     the slot limit. Default: 4
#   --match   the text that the command line of a live run contains. Default: codex-loop
#   --every   the seconds between two counts. Default: 60
#   --log     the file that gets one "STARTED" line. Default: standard output
#   --out     the file that gets the output of the command. Default: /dev/null
# Runs with the same --dir value count as one run. A waiter never counts as a run.
# Example: start-when-free.sh --out "$RUN/loop.out" -- npx qc codex-loop --dir "$RUN" --brief implement.md
set -u
max=4; match=codex-loop; every=60; log=; out=/dev/null
while [ $# -gt 0 ]; do
  case $1 in
    --max) max=$2; shift 2;;
    --match) match=$2; shift 2;;
    --every) every=$2; shift 2;;
    --log) log=$2; shift 2;;
    --out) out=$2; shift 2;;
    --) shift; break;;
    *) echo "usage: start-when-free.sh [--max <n>] [--match <text>] [--every <seconds>] [--log <file>] [--out <file>] -- <command>..." >&2; exit 2;;
  esac
done
[ $# -ge 1 ] && [ "$max" -ge 1 ] 2>/dev/null || { echo "start-when-free.sh: needs --max of 1 or more and a command after --" >&2; exit 2; }
# The text goes to awk through the environment, so the count never matches its own command line.
live() {
  ps -eo pid=,args= | MATCH="$match" awk '
    index($0, ENVIRON["MATCH"]) && !index($0, "start-when-free") {
      key = $1
      for (i = 2; i < NF; i++) if ($i == "--dir") key = $(i + 1)
      seen[key] = 1
    }
    END { n = 0; for (k in seen) n++; print n }'
}
while [ "$(live)" -ge "$max" ]; do sleep "$every"; done
nohup "$@" > "$out" 2>&1 &
line="STARTED pid $! $(date -u +%H:%MZ)"
if [ -n "$log" ]; then echo "$line" >> "$log"; else echo "$line"; fi
