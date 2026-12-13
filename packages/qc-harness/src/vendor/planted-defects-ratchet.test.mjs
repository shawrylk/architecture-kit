import { strict as assert } from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(new URL("../../../../scripts/planted-defects-ratchet.mjs", import.meta.url));
const LIST = "packages/qc-harness/src/vendor/planted-defects.json";
const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "pipe", encoding: "utf8" }).trim();
const entries = (...ids) => ids.map((id) => ({ id, file: "f.ts", old: "a", new: "b", expect: "C1" }));
const listText = (...ids) => JSON.stringify(entries(...ids), null, 2) + "\n";

const repo = (t) => {
  const root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "defect-ratchet-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.name", "Test");
  git(root, "config", "user.email", "test@example.com");
  return root;
};
const put = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
const commit = (root, message = "change") => {
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", message);
};
const run = (root, args) => spawnSync(process.execPath, [scriptPath, ...args], { cwd: root, encoding: "utf8" });

test("K1 a removed id fails and is named", (t) => {
  const root = repo(t);
  put(root, LIST, listText("D1", "D2", "D3"));
  commit(root, "base");
  git(root, "checkout", "-q", "-b", "feature");
  put(root, LIST, listText("D1", "D3"));
  commit(root);
  const result = run(root, ["--base", "main"]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /missing: D2/);
  assert.doesNotMatch(result.stdout, /missing: D1/);
});

test("K1b each removed id is named, and a changed entry with the same id passes", (t) => {
  const root = repo(t);
  put(root, LIST, listText("D1", "D2", "D3"));
  commit(root, "base");
  git(root, "checkout", "-q", "-b", "feature");
  put(root, LIST, JSON.stringify([{ id: "D2", file: "other.ts", old: "x", new: "y", expect: "C2" }]));
  commit(root);
  const result = run(root, ["--base", "main"]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /missing: D1/);
  assert.match(result.stdout, /missing: D3/);
  assert.doesNotMatch(result.stdout, /missing: D2/);
});

test("K2 an added id passes", (t) => {
  const root = repo(t);
  put(root, LIST, listText("D1", "D2"));
  commit(root, "base");
  git(root, "checkout", "-q", "-b", "feature");
  put(root, LIST, listText("D1", "D2", "D8"));
  commit(root);
  const result = run(root, ["--base", "main"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /ok, 3 ids at HEAD/);
});

test("K3 no list at the merge base passes and prints the ids", (t) => {
  const root = repo(t);
  put(root, "README.md", "base\n");
  commit(root, "base");
  git(root, "checkout", "-q", "-b", "feature");
  put(root, LIST, listText("D1", "D2"));
  commit(root);
  const result = run(root, ["--base", "main"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /no list at the merge base/);
  assert.match(result.stdout, /D1, D2/);
});

test("K4 a bad ref exits 2", (t) => {
  const root = repo(t);
  put(root, LIST, listText("D1"));
  commit(root, "base");
  const result = run(root, ["--base", "no-such-ref"]);
  assert.equal(result.status, 2);
  assert.match(result.stdout, /no-such-ref/);
});

test("K5 a missing --base exits 2 and prints the usage", (t) => {
  const root = repo(t);
  put(root, LIST, listText("D1"));
  commit(root, "base");
  const result = run(root, []);
  assert.equal(result.status, 2);
  assert.match(result.stdout, /usage: node planted-defects-ratchet\.mjs --base <ref>/);
});

test("K6 the ids come from the merge base, not from the tip of the base ref", (t) => {
  const root = repo(t);
  put(root, LIST, listText("D1", "D2"));
  commit(root, "base");
  git(root, "checkout", "-q", "-b", "feature");
  put(root, LIST, listText("D1", "D2", "D3"));
  commit(root);
  git(root, "checkout", "-q", "main");
  put(root, LIST, listText("D1", "D2", "D9"));
  commit(root, "main moves on");
  git(root, "checkout", "-q", "feature");
  const result = run(root, ["--base", "main"]);
  assert.equal(result.status, 0);
});

test("K7 an unreadable list at HEAD exits 2", (t) => {
  const root = repo(t);
  put(root, LIST, listText("D1"));
  commit(root, "base");
  git(root, "checkout", "-q", "-b", "feature");
  put(root, LIST, "{ not json");
  commit(root);
  const result = run(root, ["--base", "main"]);
  assert.equal(result.status, 2);
  assert.match(result.stdout, /planted-defects\.json/);
});

test("K8 a list that is gone at HEAD fails and names each id", (t) => {
  const root = repo(t);
  put(root, LIST, listText("D1", "D2"));
  commit(root, "base");
  git(root, "checkout", "-q", "-b", "feature");
  git(root, "rm", "-q", LIST);
  commit(root);
  const result = run(root, ["--base", "main"]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /missing: D1/);
  assert.match(result.stdout, /missing: D2/);
});

test("K9 a duplicate id at the merge base is counted by multiplicity", (t) => {
  const root = repo(t);
  put(root, LIST, listText("D1", "D1", "D2"));
  commit(root, "base");
  git(root, "checkout", "-q", "-b", "feature");

  // Removing one copy of a duplicate id fails.
  put(root, LIST, listText("D1", "D2"));
  commit(root, "drop one copy");
  const dropped = run(root, ["--base", "main"]);
  assert.equal(dropped.status, 1, dropped.stdout);
  assert.match(dropped.stdout, /missing: D1/);

  // Keeping both copies passes.
  put(root, LIST, listText("D1", "D1", "D2"));
  commit(root, "restore second copy");
  const kept = run(root, ["--base", "main"]);
  assert.equal(kept.status, 0, kept.stdout);
});

test("K10 each ratchet failure line uses the witness form <check>: <message>", (t) => {
  const root = repo(t);
  put(root, LIST, listText("D1", "D2"));
  commit(root, "base");
  git(root, "checkout", "-q", "-b", "feature");
  put(root, LIST, listText("D1"));
  commit(root);
  const result = run(root, ["--base", "main"]);
  assert.equal(result.status, 1);
  const lines = result.stdout.split("\n").filter(Boolean);
  assert.ok(lines.length > 0);
  for (const line of lines) {
    assert.match(line, /^planted-defects-ratchet: FAIL missing: D2\b/, line);
  }
});

test("K11 a bare --base with no value exits 2 and prints the usage", (t) => {
  const root = repo(t);
  put(root, LIST, listText("D1"));
  commit(root, "base");
  const result = run(root, ["--base"]);
  assert.equal(result.status, 2);
  assert.match(result.stdout, /--base needs a ref/);
  assert.match(result.stdout, /usage: node planted-defects-ratchet\.mjs --base <ref>/);
});
