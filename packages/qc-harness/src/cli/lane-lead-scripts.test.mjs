import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SKILL = fileURLToPath(new URL("../../../../skills/lane-lead/", import.meta.url));
const script = name => path.join(SKILL, "scripts", name);
const posix = { skip: process.platform === "win32" };

// A remote and a clone with one base commit, so each script meets real git state.
function repository(t) {
  const root = mkdtempSync(path.join(tmpdir(), "qc-lane-lead-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const remote = path.join(root, "remote.git"), clone = path.join(root, "clone");
  const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Lane Test", "-c", "user.email=lane@example.test", ...args], { cwd, encoding: "utf8" }).trim();
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
  execFileSync("git", ["init", "-q", "-b", "main", clone]);
  git(clone, "config", "user.name", "Lane Test"); git(clone, "config", "user.email", "lane@example.test");
  git(clone, "remote", "add", "origin", remote);
  const write = (name, text) => { mkdirSync(path.dirname(path.join(clone, name)), { recursive: true }); writeFileSync(path.join(clone, name), text); };
  const commit = message => { git(clone, "add", "."); git(clone, "commit", "-qm", message); };
  // Each branch starts from main and is pushed, then the clone returns to main.
  const branch = (name, files) => {
    git(clone, "switch", "-q", "-c", name, "main");
    for (const [file, text] of Object.entries(files)) write(file, text);
    commit(name); git(clone, "push", "-q", "origin", name); git(clone, "switch", "-q", "main");
  };
  write("shared.txt", "base\n"); write("src/a.test.mjs", "base\n"); commit("base"); git(clone, "push", "-q", "origin", "main");
  return { root, clone, git, branch };
}

test("the lane-lead skill names each script and puts no changed-line limit in a brief", () => {
  const text = readFileSync(path.join(SKILL, "SKILL.md"), "utf8");
  for (const name of ["lead-check.sh", "build-candidate.sh", "start-when-free.sh"]) {
    assert.ok(text.includes(`scripts/${name}`), name);
    assert.ok(existsSync(script(name)), name);
  }
  assert.match(text, /Put no changed-line limit in a brief/);
  assert.match(text, /A review verdict is not proof/);
});

test("the candidate build merges clean branches and skips and lists a conflict and a missing branch", posix, t => {
  const f = repository(t);
  f.branch("fix/one", { "one.txt": "one\n" });
  f.branch("fix/clash-a", { "shared.txt": "a\n" });
  f.branch("fix/clash-b", { "shared.txt": "b\n" });
  const result = spawnSync("bash", [script("build-candidate.sh"), "wave", "main", "fix/one", "fix/clash-a", "fix/clash-b", "fix/absent"], { cwd: f.clone, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.trim().split("\n");
  assert.deepEqual(lines.slice(0, 4), ["OK fix/one", "OK fix/clash-a", "CONFLICT fix/clash-b: shared.txt ", "MISSING fix/absent"]);
  assert.match(lines[4], /^BUILD END \d\d:\d\dZ merged=2 skipped=2 worktree=.*\.worktree\/wave$/);
  const candidate = path.join(f.clone, ".worktree", "wave");
  assert.equal(f.git(candidate, "rev-parse", "--abbrev-ref", "HEAD"), "candidate/wave");
  assert.equal(readFileSync(path.join(candidate, "shared.txt"), "utf8"), "a\n");
  assert.equal(f.git(candidate, "status", "--porcelain"), "");
  assert.equal(spawnSync("bash", [script("build-candidate.sh"), "wave", "main", "fix/one"], { cwd: f.clone, encoding: "utf8" }).status, 1);
});

test("the lead check runs only the changed test files that still exist, then the type check", posix, t => {
  const f = repository(t);
  f.branch("fix/tests", { "src/new.test.mjs": "new\n", "src/a.test.mjs": "changed\n", "src/skip.test.mjs": "skip\n", "src/code.mjs": "code\n" });
  f.git(f.clone, "switch", "-q", "fix/tests");
  const seen = path.join(f.root, "seen.txt"), typed = path.join(f.root, "typed.txt");
  const run = env => spawnSync("bash", [script("lead-check.sh"), "origin/main", f.clone, path.join(f.root, "absent")], {
    encoding: "utf8",
    env: { ...process.env, LEAD_TEST_CMD: `printf '%s\\n' > ${seen}`, LEAD_TYPECHECK_CMD: `touch ${typed}`, LEAD_TEST_EXCLUDE: "skip", ...env },
  });
  const failing = run({});
  assert.equal(failing.status, 1);
  assert.deepEqual(readFileSync(seen, "utf8").trim().split("\n"), ["src/a.test.mjs", "src/new.test.mjs"]);
  assert.ok(existsSync(typed));
  assert.match(failing.stdout, /clone .* test files: 2\nclone tests exit 0\nclone typecheck exit 0\nabsent MISSING WORKTREE\nCHECK END /);
  const red = spawnSync("bash", [script("lead-check.sh"), "origin/main", f.clone], { encoding: "utf8", env: { ...process.env, LEAD_TEST_CMD: "echo broken assertion; false", LEAD_TYPECHECK_CMD: "false" } });
  assert.equal(red.status, 1);
  assert.match(red.stdout, /clone \| broken assertion\nclone tests exit 1\nclone typecheck exit 1\n/);
  f.git(f.clone, "switch", "-q", "main");
  const none = spawnSync("bash", [script("lead-check.sh"), "origin/main", f.clone], { encoding: "utf8", env: { ...process.env, LEAD_TEST_CMD: "false", LEAD_TYPECHECK_CMD: "true" } });
  assert.equal(none.status, 0);
  assert.match(none.stdout, /clone NO TEST FILES\nclone typecheck exit 0/);
});

test("the waiter starts the command only when a slot is free and never counts a waiter", posix, async t => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-lane-wait-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const mark = `qc-waiter-mark-${process.pid}`, started = path.join(root, "started"), log = path.join(root, "log");
  const waiter = (...extra) => spawnSync("bash", [script("start-when-free.sh"), "--match", mark, "--every", "1", "--log", log, ...extra], { encoding: "utf8", timeout: 20000 });
  assert.equal(waiter().status, 2);
  // The command line of the waiter holds the mark, and the slot limit is 1: only a waiter that ignores itself starts.
  assert.equal(waiter("--max", "1", "--", "sh", "-c", `echo ${mark} > ${started}`).status, 0);
  for (let i = 0; i < 100 && !existsSync(started); i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(readFileSync(started, "utf8").trim(), mark);
  assert.match(readFileSync(log, "utf8"), /^STARTED pid \d+ \d\d:\d\dZ\n$/);
  // Two live runs with one --dir value count as one run. A second run dir fills the second slot.
  const hold = dir => { const child = spawnSync("bash", ["-c", `nohup sh -c 'sleep 4' ${mark} --dir ${dir} > /dev/null 2>&1 &`]); assert.equal(child.status, 0); };
  hold("run-a"); hold("run-a");
  const before = Date.now();
  assert.equal(waiter("--max", "2", "--", "true").status, 0);
  assert.ok(Date.now() - before < 3000, "one run dir leaves a slot free");
  hold("run-b");
  const waitStart = Date.now();
  assert.equal(waiter("--max", "2", "--", "true").status, 0);
  assert.ok(Date.now() - waitStart >= 1000, "two run dirs fill both slots until a run ends");
});
