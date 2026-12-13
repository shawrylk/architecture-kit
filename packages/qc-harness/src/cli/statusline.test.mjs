import test from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";

const script = fileURLToPath(new URL("../../../../user-config/claude/statusline.js", import.meta.url));

function fixture(t, { checkout = true, checkoutName = "project" } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "qc-statusline-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const home = path.join(root, "home");
  const cwd = path.join(root, checkoutName);
  mkdirSync(home);
  mkdirSync(cwd);
  const installed = path.join(home, "statusline.cjs");
  copyFileSync(script, installed);
  if (checkout) execFileSync("git", ["init", "--quiet", cwd]);
  const fleet = path.join(home, "fleet.json");
  const nodeFile = path.join(cwd, ".git", "qc", "fleet", "node.json");
  return {
    fleet, cwd, root, home,
    pairing(value) {
      mkdirSync(path.dirname(nodeFile), { recursive: true });
      writeFileSync(path.join(path.dirname(nodeFile), "pairing.json"), JSON.stringify(value));
    },
    node(value) {
      mkdirSync(path.dirname(nodeFile), { recursive: true });
      writeFileSync(nodeFile, JSON.stringify(value));
    },
    run(dir = cwd, extraEnv = {}, payload = {}) {
      const result = spawnSync(process.execPath, [installed], {
        cwd: dir,
        env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, ".claude"), QC_FLEET_FILE: fleet, ...extraEnv },
        input: JSON.stringify({ workspace: { current_dir: dir }, ...payload }), encoding: "utf8",
      });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stderr, "");
      return result.stdout.replace(/\x1b\[[0-9;]*m/g, "");
    },
  };
}

test("omits the fleet when its file is missing", t => {
  assert.doesNotMatch(fixture(t).run(), /fleet /);
});

test("silently omits unreadable, malformed, and invalid fleet settings", t => {
  const f = fixture(t);
  assert.throws(() => readFileSync(f.root, "utf8"), /EISDIR|EPERM|EACCES/);
  assert.doesNotMatch(f.run(f.cwd, { QC_FLEET_FILE: f.root }), /fleet /);
  for (const value of ["{", "null", "{}", ...["", "UPPER", "has space", "a".repeat(33), 123].map(self => JSON.stringify({ self }))]) {
    writeFileSync(f.fleet, value);
    assert.doesNotMatch(f.run(), /fleet /);
  }
});

test("uses the platform config directory when no fleet override is set", t => {
  const f = fixture(t);
  const xdg = path.join(f.root, "xdg");
  const appdata = path.join(f.root, "appdata");
  for (const [base, self] of [[xdg, "xdg-node"], [appdata, "windows-node"], [path.join(f.home, ".config"), "home-node"]]) {
    mkdirSync(path.join(base, "qc"), { recursive: true });
    writeFileSync(path.join(base, "qc", "fleet.json"), JSON.stringify({ self }));
  }
  assert.match(f.run(f.cwd, { QC_FLEET_FILE: "", XDG_CONFIG_HOME: xdg, APPDATA: appdata }),
    process.platform === "win32" ? /fleet windows-node off / : /fleet xdg-node off /);
  assert.match(f.run(f.cwd, { QC_FLEET_FILE: "", XDG_CONFIG_HOME: "", APPDATA: "" }), /fleet home-node off /);
});

test("shows the name after git and no mark for a live follower", t => {
  const f = fixture(t);
  writeFileSync(f.fleet, JSON.stringify({ self: "dev-1" }));
  f.node({ pid: process.pid, leader: false });
  assert.match(f.run(), / [^\n]+ fleet dev-1 /);
});

test("marks a live leader", t => {
  const f = fixture(t);
  writeFileSync(f.fleet, JSON.stringify({ self: "dev-1" }));
  f.node({ pid: process.pid, leader: true });
  assert.match(f.run(), /fleet dev-1 leader /);
});

test("shows a pending join request for a fleet with a secret", t => {
  const f = fixture(t);
  writeFileSync(f.fleet, JSON.stringify({ self: "dev-1", secret: "test-secret" }));
  f.pairing({ requests: { "dev-2": { code: "012345", seen: Date.now(), allowed: false } } });
  assert.match(f.run(), /fleet dev-1 off join\? dev-2 012345 /);
  writeFileSync(f.fleet, JSON.stringify({ self: "dev-1" }));
  assert.doesNotMatch(f.run(), /join\?/);
});

test("shows the newest request and counts the other pending requests", t => {
  const f = fixture(t);
  writeFileSync(f.fleet, JSON.stringify({ self: "dev-1", secret: "test-secret" }));
  f.pairing({ requests: {
    "dev-2": { code: "123456", seen: Date.now() - 1000 },
    "dev-3": { code: "234567", seen: Date.now() },
  } });
  assert.match(f.run(), /join\? dev-3 234567 \+1 /);
});

test("omits allowed join requests", t => {
  const f = fixture(t);
  writeFileSync(f.fleet, JSON.stringify({ self: "dev-1", secret: "test-secret" }));
  f.pairing({ requests: { "dev-2": { code: "123456", seen: Date.now(), allowed: true } } });
  assert.doesNotMatch(f.run(), /join\?/);
});

test("omits pairing entries older than ten minutes", t => {
  const f = fixture(t);
  for (const secret of ["test-secret", undefined]) {
    writeFileSync(f.fleet, JSON.stringify({ self: "dev-1", secret }));
    const entry = { code: "123456", seen: Date.now() - 600001 };
    f.pairing({ requests: { "dev-2": entry }, offers: { "dev-3": entry } });
    assert.doesNotMatch(f.run(), /join\?|joining/);
  }
});

test("shows the newest pending offer for a fleet without a secret", t => {
  const f = fixture(t);
  writeFileSync(f.fleet, JSON.stringify({ self: "dev-1" }));
  f.pairing({ offers: {
    "dev-2": { code: "123456", seen: Date.now() - 1000, accepted: false },
    "dev-3": { code: "012345", seen: Date.now(), accepted: false },
  } });
  assert.match(f.run(), /fleet dev-1 off joining dev-3 012345 /);
  assert.doesNotMatch(f.run(), /\+1/);
  writeFileSync(f.fleet, JSON.stringify({ self: "dev-1", secret: "test-secret" }));
  assert.doesNotMatch(f.run(), /joining/);
});

test("omits accepted offers", t => {
  const f = fixture(t);
  writeFileSync(f.fleet, JSON.stringify({ self: "dev-1" }));
  f.pairing({ offers: { "dev-2": { code: "123456", seen: Date.now(), accepted: true } } });
  assert.doesNotMatch(f.run(), /joining/);
});

test("silently ignores missing, malformed, and invalid pairing files", t => {
  const f = fixture(t);
  writeFileSync(f.fleet, JSON.stringify({ self: "dev-1", secret: "test-secret" }));
  assert.match(f.run(), /fleet dev-1 off /);
  f.pairing(null);
  const pairingFile = path.join(f.cwd, ".git", "qc", "fleet", "pairing.json");
  for (const value of ["{", "null", "{}", '{"requests":null}', '{"requests":{"dev-2":null}}']) {
    writeFileSync(pairingFile, value);
    assert.match(f.run(), /fleet dev-1 off /);
  }
  rmSync(pairingFile);
  mkdirSync(pairingFile);
  assert.throws(() => readFileSync(pairingFile, "utf8"), /EISDIR|EPERM|EACCES/);
  assert.match(f.run(), /fleet dev-1 off /);
});

test("marks a live leader in a checkout whose path contains a newline", { skip: process.platform === "win32" }, t => {
  const f = fixture(t, { checkoutName: "project\ncheckout" });
  writeFileSync(f.fleet, JSON.stringify({ self: "dev-1" }));
  f.node({ pid: process.pid, leader: true });
  assert.match(f.run(), /fleet dev-1 leader /);
});

test("marks a live leader when git status fails with an invalid index", t => {
  const f = fixture(t);
  writeFileSync(f.fleet, JSON.stringify({ self: "dev-1" }));
  f.node({ pid: process.pid, leader: true });
  assert.match(f.run(f.cwd, { GIT_INDEX_FILE: "/dev/null" }), /fleet dev-1 leader /);
});

test("shows no fleet mark inside the git directory of a live leader", t => {
  const f = fixture(t);
  writeFileSync(f.fleet, JSON.stringify({ self: "dev-1" }));
  f.node({ pid: process.pid, leader: true });
  const output = f.run(path.join(f.cwd, ".git"));
  assert.match(output, /fleet dev-1 /);
  assert.doesNotMatch(output, /fleet dev-1 (leader|off)/);
});

test("marks a live leader through a symlinked checkout subfolder", t => {
  const f = fixture(t);
  const nested = path.join(f.cwd, "nested");
  const linked = path.join(f.root, "linked-subfolder");
  mkdirSync(nested);
  symlinkSync(nested, linked, process.platform === "win32" ? "junction" : "dir");
  writeFileSync(f.fleet, JSON.stringify({ self: "dev-1" }));
  f.node({ pid: process.pid, leader: true });
  assert.match(f.run(linked), /fleet dev-1 leader /);
});

test("shows no fleet mark outside GIT_WORK_TREE even with GIT_DIR set", t => {
  const f = fixture(t);
  const outside = path.join(f.root, "outside");
  mkdirSync(outside);
  writeFileSync(f.fleet, JSON.stringify({ self: "dev-1" }));
  f.node({ pid: process.pid, leader: true });
  assert.match(f.run(outside, {
    GIT_DIR: path.join(f.cwd, ".git"),
    GIT_WORK_TREE: f.cwd,
  }), /fleet dev-1 /);
});

test("marks missing, malformed, and stopped nodes off", t => {
  const f = fixture(t);
  writeFileSync(f.fleet, JSON.stringify({ self: "dev-1" }));
  assert.match(f.run(), /fleet dev-1 off /);
  for (const value of [null, {}, { pid: -1, leader: true }, { pid: 2147483647, leader: true }, { pid: String(process.pid), leader: true }]) {
    f.node(value);
    assert.match(f.run(), /fleet dev-1 off /);
  }
});

test("shows the fleet without a mark outside a checkout", t => {
  const f = fixture(t, { checkout: false });
  writeFileSync(f.fleet, JSON.stringify({ self: "dev-1" }));
  assert.match(f.run(), /fleet dev-1 /);
});

test("reads the common directory from a linked worktree and nested folder", t => {
  const f = fixture(t);
  execFileSync("git", ["-C", f.cwd, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--quiet", "--allow-empty", "-m", "fixture"]);
  const linked = path.join(f.root, "linked");
  execFileSync("git", ["-C", f.cwd, "worktree", "add", "--quiet", "--detach", linked]);
  const nested = path.join(linked, "nested");
  mkdirSync(nested);
  writeFileSync(f.fleet, JSON.stringify({ self: "dev-1" }));
  f.node({ pid: process.pid, leader: true });
  assert.match(f.run(nested), /fleet dev-1 leader /);
});

function ciFixture(t) {
  const f = fixture(t);
  execFileSync("git", ["-C", f.cwd, "remote", "add", "origin", "https://example.invalid/owner/repo.git"]);
  const branch = execFileSync("git", ["-C", f.cwd, "symbolic-ref", "--short", "HEAD"], { encoding: "utf8" }).trim();
  const cache = path.join(f.cwd, ".git", "qc", "statusline-ci.json");
  const seed = entry => { mkdirSync(path.dirname(cache), { recursive: true }); writeFileSync(cache, JSON.stringify({ [branch]: entry })); };
  const fakeGh = body => {
    const file = path.join(f.root, "fake-gh");
    writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return file;
  };
  return { ...f, branch, cache, seed, fakeGh, entry: () => JSON.parse(readFileSync(cache, "utf8"))[branch] };
}
const checks = (ok, run, fail) => ({ ok, run, fail, total: ok + run + fail });

test("shows no CI state and starts no refresh in a repository without a remote", t => {
  const f = fixture(t);
  assert.doesNotMatch(f.run(), /CI /);
  assert.throws(() => readFileSync(path.join(f.cwd, ".git", "qc", "statusline-ci.json")), /ENOENT/);
});

test("shows running, green and red CI states from a fresh cache, after the git segment", t => {
  const f = ciFixture(t);
  f.seed({ at: Date.now(), checks: checks(12, 1, 1) });
  assert.match(f.run(), new RegExp(`${f.branch}[^\\n]* CI 12/14 ok, 1 run, 1 fail `));
  f.seed({ at: Date.now(), checks: checks(3, 2, 0) });
  assert.match(f.run(), / CI 3\/5 ok, 2 run /);
  f.seed({ at: Date.now(), checks: checks(14, 0, 0) });
  assert.match(f.run(), / CI green /);
  f.seed({ at: Date.now(), checks: checks(12, 0, 2) });
  assert.match(f.run(), / CI red, 2 fail /);
});

test("adds the busy and idle self-hosted runner counts when the cache holds them", t => {
  const f = ciFixture(t);
  f.seed({ at: Date.now(), checks: checks(2, 0, 0), runners: { busy: 3, idle: 1 } });
  assert.match(f.run(), / CI green · runners 3 busy, 1 idle /);
});

test("shows no CI state for an empty entry, a stale entry, zero checks, or the off switch", t => {
  const f = ciFixture(t);
  for (const entry of [
    { at: Date.now() },
    { at: Date.now(), checks: checks(0, 0, 0) },
    { at: Date.now() - 11 * 60 * 1000, asked: Date.now(), checks: checks(5, 0, 0) },
  ]) {
    f.seed(entry);
    assert.doesNotMatch(f.run(), /CI /, JSON.stringify(entry));
  }
  f.seed({ at: Date.now(), checks: checks(5, 0, 0) });
  assert.doesNotMatch(f.run(f.cwd, { QC_STATUSLINE_CI: "0" }), /CI /);
});

test("serves a cache entry between one and ten minutes old and asks for one refresh per minute", t => {
  const f = ciFixture(t);
  const asked = Date.now() - 1000;
  f.seed({ at: Date.now() - 5 * 60 * 1000, asked, checks: checks(4, 0, 0) });
  assert.match(f.run(), / CI green /);
  assert.equal(f.entry().asked, asked);
});

test("the refresh counts check runs and commit statuses, counts online runners, and stores no token", { skip: process.platform === "win32" }, t => {
  const f = ciFixture(t);
  const rollup = [
    { status: "COMPLETED", conclusion: "SUCCESS" }, { status: "COMPLETED", conclusion: "SKIPPED" }, { state: "SUCCESS" },
    { status: "IN_PROGRESS", conclusion: "" }, { status: "QUEUED" }, { state: "PENDING" },
    { status: "COMPLETED", conclusion: "FAILURE" }, { state: "ERROR" },
  ];
  const runners = [{ status: "online", busy: true }, { status: "online", busy: false }, { status: "online", busy: false }, { status: "offline", busy: false }];
  const gh = f.fakeGh(`if [ "$1" = pr ]; then echo '${JSON.stringify({ state: "OPEN", statusCheckRollup: rollup })}'; else echo '${JSON.stringify({ runners })}'; fi`);
  const refresh = extra => spawnSync(process.execPath, [path.join(f.home, "statusline.cjs"), "--refresh-ci", f.cwd, f.branch, f.cache],
    { env: { ...process.env, GH_TOKEN: "secret-token-value", QC_STATUSLINE_GH: gh, ...extra }, encoding: "utf8" });
  const result = refresh();
  assert.equal(result.status, 0); assert.equal(result.stdout + result.stderr, "");
  assert.deepEqual(f.entry().checks, { ok: 3, run: 3, fail: 2, total: 8 });
  assert.deepEqual(f.entry().runners, { busy: 1, idle: 2 });
  assert.doesNotMatch(readFileSync(f.cache, "utf8"), /secret-token-value/);
  assert.match(f.run(), / CI 3\/8 ok, 3 run, 2 fail · runners 1 busy, 2 idle /);
  for (const body of ["exit 1", `echo '${JSON.stringify({ state: "MERGED", statusCheckRollup: rollup })}'`]) {
    assert.equal(refresh({ QC_STATUSLINE_GH: f.fakeGh(body) }).status, 0);
    assert.equal(f.entry().checks, undefined, body);
    assert.doesNotMatch(f.run(), /CI /, body);
  }
});

test("a render does not wait for gh: it records the request, and a later render shows the result", { skip: process.platform === "win32" }, async t => {
  const f = ciFixture(t);
  const gh = f.fakeGh(`sleep 1; if [ "$1" = pr ]; then echo '${JSON.stringify({ state: "OPEN", statusCheckRollup: [{ state: "SUCCESS" }] })}'; else exit 1; fi`);
  assert.doesNotMatch(f.run(f.cwd, { QC_STATUSLINE_GH: gh }), /CI /);
  const first = f.entry();
  assert.ok(first.asked > 0); assert.equal(first.at, undefined);
  f.run(f.cwd, { QC_STATUSLINE_GH: gh });
  assert.equal(f.entry().asked, first.asked);
  for (let i = 0; i < 100 && f.entry().at === undefined; i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.match(f.run(f.cwd, { QC_STATUSLINE_GH: gh }), / CI green /);
});

test("names the machine first and hides it with QC_STATUSLINE_HOST=0", async t => {
  const f = fixture(t);
  const host = (await import("node:os")).hostname().split(".")[0].toUpperCase();
  assert.ok(f.run().startsWith(` ${host} `));
  assert.ok(!f.run(f.cwd, { QC_STATUSLINE_HOST: "0" }).startsWith(` ${host} `));
});

// Captured from Claude Code: used_percentage is 20, but 80,150 tokens is 8% of the 1M window.
const claudeContext = {
  context_window_size: 1000000, used_percentage: 20,
  current_usage: { input_tokens: 2, output_tokens: 207, cache_creation_input_tokens: 621, cache_read_input_tokens: 79527 },
};

test("counts context tokens from current_usage, not from used_percentage", t => {
  const f = fixture(t);
  assert.match(f.run(f.cwd, {}, { context_window: claudeContext }), /◔ 80K\/1000K \(8%\)/);
  mkdirSync(path.join(f.home, ".claude"));
  writeFileSync(path.join(f.home, ".claude", "settings.json"), JSON.stringify({ autoCompactWindow: 300000 }));
  assert.match(f.run(f.cwd, {}, { context_window: claudeContext }), /◔ 80K\/300K \(27%\)/);
});

test("shows the percentage when no request has reported usage yet", t => {
  const f = fixture(t);
  assert.match(f.run(f.cwd, {}, { context_window: { context_window_size: 1000000, used_percentage: 4, current_usage: null } }), /◔ 4%/);
});

test("measures agy context against the agy window and shows the quota agy sends", t => {
  const f = fixture(t);
  mkdirSync(path.join(f.home, ".claude"));
  writeFileSync(path.join(f.home, ".claude", "settings.json"), JSON.stringify({ autoCompactWindow: 300000 }));
  const out = f.run(f.cwd, {}, {
    product: "antigravity",
    context_window: { context_window_size: 1048576, used_percentage: 3, current_usage: { input_tokens: 10627, output_tokens: 24 } },
    quota: { "gemini-5h": { remaining_fraction: 0.78, reset_in_seconds: 12496 }, "gemini-weekly": { remaining_fraction: 0.75 } },
  });
  assert.match(out, /◔ 11K\/1049K \(1%\)/);
  assert.match(out, /✦ agy · 5h 78% · wk 75% · now/);
  const cache = JSON.parse(readFileSync(path.join(f.home, ".gemini", "antigravity-cli", "quota_cache.json"), "utf8"));
  assert.equal(cache.quota["gemini-5h"].remaining_fraction, 0.78);
  // A Claude Code session then shows the quota that agy left.
  assert.match(f.run(), /✦ agy · 5h 78% · wk 75%/);
});
