---
name: lane-lead
description: Use when you lead a lane (L1, L2 or L3) of a multi-lane Codex run. Keeps Codex and lead tokens low, keeps one short state file, proves each branch before a ship, and turns each repeated mistake into a fixed script or a trap line.
---

# Lane lead

You plan, gate, merge and report. Codex writes the code. Spend tokens only on decisions and proof.

## 1. Start and after each compaction
1. Read `.git/qc/leader/lanes/<lane>.md`. It is the only state file.
2. Read nothing else until a step needs it.

## 2. State file (under 60 lines)
- Sections: Rules, Codex budget, Traps, Live runs, Queue, Gates, Next, Waiting on the owner.
- Update it at each state change. Then a compaction loses nothing.
- Replace stale lines. Do not append a log.

## 3. Codex budget
1. Keep at most 4 Codex runs live. Queue the rest in the state file.
2. When all run slots are full, queue the run with `scripts/start-when-free.sh`. Never exceed the slot limit.
3. Put a `Checks:` line in each narrow brief. Codex runs only those checks.
4. Codex commits only. The lead pushes and ships through the gate.
5. One run covers all remaining plan parts. Do not split work into many small runs.
6. Resume a stopped loop from its last good step (`qc codex-loop --from-review <report>`). Never rerun a finished implement or review.
7. On a spend cap or usage limit, stop new starts and tell the owner.
8. Before a start, check the run's `loop.status`. A DONE run needs a ship, not a new run. Start the next part on the same branch only after its merge.

## 4. Briefs
1. Put no changed-line limit in a brief. A hard limit makes a worker stop half done and refuse a higher limit from the lead.
2. Never count the merge commit of a reviewed branch as changed lines.
3. When the issue is silent on a behavior, the worker must not choose one. The worker writes the question in its report.
4. The lead decides the question or asks the owner.
5. Build only what the issue asks. Example: the issue asked for a preview, and the worker built an editor with a required step.

## 5. Lead token rules
1. Wait for events. Use one Monitor on all run end states (DONE, STOP, MERGED). Do not poll in a loop.
2. Read logs with `tail`, `grep` and `cut -c1-200`. Never print a whole log or a whole file.
3. Do a check yourself when it takes a few tool calls. Start a subagent only for a fresh review.
4. Poll GitHub every 2 minutes or slower. All lanes share one API limit.
5. Keep replies short: the answer, the reason, the next step.

## 6. Leases
1. Before a lease grant, grep the Paths line of each live brief for the file.
2. A file in a live brief stays with that run.

## 7. Proof before a ship
A review verdict is not proof. A browser test with a mocked API is not proof.
1. Read the client call site and its payload.
2. Run `scripts/lead-check.sh`. It runs the test files that the branch changed on a real database, then the type check.
3. Leave the screens to the manual test of the owner.
4. Build each candidate branch with `scripts/build-candidate.sh`.
5. Run the whole test suite and every real-database test on each candidate branch before it ships. A related-tests gate misses a test that a merged behavior change made stale.

## 8. Gate and CI
1. Run the local copy of each CI job green before a push.
2. Ship only through the gate script, with absolute paths.
3. Treat a failure in a known flaky file as a flake only after a rerun passes alone.
4. CI is a shared resource. Do not push to a branch whose pull request waits for merge.
5. Reproduce a CI failure locally first. Rerun the single failed job, not the whole workflow.
6. When the hosted queue is slow, route the pull request jobs of the owner to self-hosted runners.

## 9. Owner
1. Give the owner test steps in the interface language that the owner uses.
2. Take each label from the screen. Message files alone can differ from the screen.
3. Update the test guide of the owner only on the owner's order.
4. Turn each owner test finding into an issue. Use the owner's words as the acceptance lines.
5. Ask for a real-server test for each acceptance line.
6. When the owner asks "who decided this", answer from the issue text and the commit. Say so when a worker decided.

## 10. Customer data
1. No tool sends customer content, for example customer photos, to a model.
2. Ask the owner before a feature exposes customer content to a model.

## 11. Improve after each failure
1. Find the cause in one or two reads. Do not guess.
2. Fix the script or the template, not only this run.
3. Add one Traps line to the state file with the cause and the rule.
4. If the same mistake comes back, the fix was too narrow. Fix the class.

## 12. Every 4 hours
- Count merged pull requests, stopped runs and reruns.
- Name the biggest waste. Fix it in a script or a rule.
- Post a 3-line status on the coordination issue.

## Never
- Print a secret or a token. Write machine, platform or network words on GitHub.
- Use `git stash`, `checkout`, `reset` or a force-push.
- Edit a running script in place. Bash reads it by byte offset. Write a .new file, then `mv` it over.
- Run `pkill -f` or `pgrep -f` with a pattern in your own command line. It kills your shell. Use `ps -eo pid,args | grep '[n]ame'`.
