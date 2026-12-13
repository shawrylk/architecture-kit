import { strict as assert } from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { allowedCount, baseline, check, countLines, loadBaseline, matchGlob } from "../../templates/vendor/size/size-ratchet.mjs";

const templatePath = fileURLToPath(new URL("../../templates/vendor/size/size-ratchet.mjs", import.meta.url));
const INCLUDE = ["**/*.ts", "**/*.tsx", "**/*.mts", "**/*.mjs", "**/*.dart"];
const EXCLUDE = ["**/*.d.ts", "**/*.g.dart", "**/*.freezed.dart", "**/generated/**", "node_modules/**"];
const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "pipe", encoding: "utf8" }).trim();
const lines = (count) => "x\n".repeat(count);
const baselineText = (files, settings = {}) => JSON.stringify({ limit: 800, include: INCLUDE, exclude: EXCLUDE, files, ...settings }, null, 2) + "\n";
const exception = (file, maxLines, until) => ({ file, maxLines, reason: "hotfix", until, decidedBy: "a person" });

const repo = (t) => {
  const root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "size-ratchet-")));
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
const commit = (root, date, message = "change") => {
  git(root, "add", "-A");
  const stamp = date + "T12:00:00Z";
  execFileSync("git", ["commit", "-q", "-m", message], { cwd: root, stdio: "pipe", env: { ...process.env, GIT_COMMITTER_DATE: stamp, GIT_AUTHOR_DATE: stamp } });
};
const branch = (root, name = "feature") => git(root, "checkout", "-q", "-b", name);
const seed = (t, sources, entries, settings) => {
  const root = repo(t);
  for (const [file, count] of Object.entries(sources)) put(root, file, lines(count));
  if (entries) put(root, "size-baseline.json", baselineText(entries, settings));
  commit(root, "2026-11-01", "base");
  return root;
};
const run = (root, extra = {}) => {
  const out = [];
  const result = check({ base: "main", cwd: root, say: (line) => out.push(line), summary: undefined, ...extra });
  return { ...result, out };
};

test("S1 a new file passes at the limit and fails one line over", (t) => {
  const root = seed(t, { "keep.ts": 1 }, {});
  branch(root);
  put(root, "a.ts", lines(800));
  commit(root, "2026-12-05");
  assert.equal(run(root).exitCode, 0);
  put(root, "a.ts", lines(801));
  commit(root, "2026-12-06");
  const result = run(root);
  assert.equal(result.exitCode, 1);
  assert.deepEqual(result.failures, [{ rule: "growth", file: "a.ts", allowed: 800, actual: 801 }]);
});

test("S2 a baseline file that grows fails with the witness", (t) => {
  const root = seed(t, { "big.ts": 900 }, { "big.ts": 900 });
  branch(root);
  put(root, "big.ts", lines(901));
  commit(root, "2026-12-05");
  const result = run(root);
  assert.deepEqual(result.failures, [{ rule: "growth", file: "big.ts", allowed: 900, actual: 901 }]);
  assert.ok(result.out.some((line) => /FAIL growth .*allowed 900, actual 901/.test(line)));
});

test("S3 a shrunk baseline file is stale until baseline runs", (t) => {
  const root = seed(t, { "big.ts": 900 }, { "big.ts": 900 });
  branch(root);
  put(root, "big.ts", lines(850));
  commit(root, "2026-12-05");
  const result = run(root);
  assert.deepEqual(result.failures, [{ rule: "stale", file: "big.ts", found: 900, expected: 850 }]);
  assert.ok(result.out.some((line) => /FAIL stale big\.ts: baseline has 900, size:baseline writes 850/.test(line)));
  assert.deepEqual(baseline({ base: "main", cwd: root, say: () => {} }), { exitCode: 0, files: { "big.ts": 850 } });
  commit(root, "2026-12-06");
  assert.equal(run(root).exitCode, 0);
});

test("S4 a branch that raises its own entry fails", (t) => {
  const root = seed(t, { "big.ts": 900 }, { "big.ts": 900 });
  branch(root);
  put(root, "size-baseline.json", baselineText({ "big.ts": 950 }));
  commit(root, "2026-12-05");
  const result = run(root);
  assert.equal(result.exitCode, 1);
  assert.ok(result.failures.some((failure) => failure.rule === "self-raise" && failure.file === "big.ts"));
});

test("S5 renames keep the entry and growth still fails", (t) => {
  const root = seed(t, { "old.ts": 900 }, { "old.ts": 900 });
  branch(root);
  git(root, "mv", "old.ts", "new.ts");
  baseline({ base: "main", cwd: root, say: () => {} });
  commit(root, "2026-12-05");
  assert.equal(run(root).exitCode, 0);
  git(root, "checkout", "-q", "main");
  branch(root, "grown");
  git(root, "mv", "old.ts", "new.ts");
  appendFileSync(path.join(root, "new.ts"), "x\n");
  commit(root, "2026-12-06");
  const result = run(root);
  assert.ok(result.failures.some((failure) => failure.rule === "growth" && failure.file === "new.ts" && failure.allowed === 900 && failure.actual === 901));
});

test("S6 a deleted baseline file is stale until baseline runs", (t) => {
  const root = seed(t, { "gone.ts": 900 }, { "gone.ts": 900 });
  branch(root);
  git(root, "rm", "-q", "gone.ts");
  commit(root, "2026-12-05");
  assert.deepEqual(run(root).failures, [{ rule: "stale", file: "gone.ts", found: 900, expected: null }]);
  baseline({ base: "main", cwd: root, say: () => {} });
  commit(root, "2026-12-06");
  assert.equal(run(root).exitCode, 0);
});

test("S7 an exception allows growth up to maxLines only", (t) => {
  const root = seed(t, { "big.ts": 900 }, { "big.ts": 900 });
  branch(root);
  put(root, "size-exceptions.json", JSON.stringify([exception("big.ts", 950, "2027-01-15")]));
  put(root, "big.ts", lines(950));
  commit(root, "2026-12-05");
  assert.equal(run(root).exitCode, 0);
  assert.equal(loadBaseline(null, root).files["big.ts"], 900);
  put(root, "big.ts", lines(951));
  commit(root, "2026-12-06");
  assert.deepEqual(run(root).failures, [{ rule: "growth", file: "big.ts", allowed: 950, actual: 951 }]);
});

test("S8 expiry uses the date ref and is stable", (t) => {
  const root = seed(t, { "big.ts": 900 }, { "big.ts": 900 });
  branch(root);
  put(root, "size-exceptions.json", JSON.stringify([exception("big.ts", 950, "2026-12-01")]));
  commit(root, "2026-12-02");
  const head = git(root, "rev-parse", "HEAD");
  const first = run(root);
  assert.deepEqual(first.failures, [{ rule: "expired", file: "big.ts", allowed: 900, actual: 900 }]);
  assert.deepEqual(run(root), first);
  git(root, "checkout", "-q", "main");
  put(root, "other.txt", "other\n");
  commit(root, "2026-12-10");
  git(root, "checkout", "-q", "-b", "merged", "feature");
  const stamp = "2026-12-20T12:00:00Z";
  execFileSync("git", ["merge", "-q", "--no-ff", "-m", "merge", "main"], { cwd: root, stdio: "pipe", env: { ...process.env, GIT_COMMITTER_DATE: stamp, GIT_AUTHOR_DATE: stamp } });
  assert.notEqual(git(root, "rev-parse", "HEAD"), head);
  assert.deepEqual(run(root, { dateRef: head }), first);
});

test("S8b the date ref decides expiry and the later HEAD date does not", (t) => {
  const root = seed(t, { "big.ts": 900 }, { "big.ts": 900 });
  branch(root);
  put(root, "size-exceptions.json", JSON.stringify([exception("big.ts", 950, "2026-12-15")]));
  commit(root, "2026-12-02");
  const head = git(root, "rev-parse", "HEAD");
  put(root, "other.txt", "other\n");
  commit(root, "2026-12-20");
  assert.equal(run(root, { dateRef: head }).exitCode, 0);
  const late = run(root);
  assert.equal(late.exitCode, 1);
  assert.deepEqual(late.failures, [{ rule: "expired", file: "big.ts", allowed: 900, actual: 900 }]);
});

test("S9 generated Dart files are ignored", (t) => {
  const root = seed(t, { "keep.ts": 1 }, {});
  branch(root);
  put(root, "lib/a.g.dart", lines(900));
  commit(root, "2026-12-05");
  assert.equal(run(root).exitCode, 0);
});

test("S10 a missing final line feed counts the same", () => {
  assert.equal(countLines("a\nb"), 2);
  assert.equal(countLines("a\nb\n"), 2);
  assert.equal(countLines(""), 0);
});

test("S11 adoption checks only the recompute", (t) => {
  const root = seed(t, { "big.ts": 900 });
  branch(root);
  put(root, "size-baseline.json", baselineText({ "big.ts": 900 }));
  commit(root, "2026-12-05");
  assert.equal(run(root).exitCode, 0);
  put(root, "size-baseline.json", baselineText({ "big.ts": 899 }));
  commit(root, "2026-12-06");
  assert.deepEqual(run(root).failures, [{ rule: "stale", file: "big.ts", found: 899, expected: 900 }]);
});

test("S12 the summary lists a changed exception", (t) => {
  const root = seed(t, { "big.ts": 900 }, { "big.ts": 900 });
  branch(root);
  put(root, "size-exceptions.json", JSON.stringify([exception("big.ts", 950, "2027-01-15")]));
  commit(root, "2026-12-05");
  const summary = path.join(root, "..", path.basename(root) + "-summary.md");
  t.after(() => rmSync(summary, { force: true }));
  assert.equal(run(root, { summary }).exitCode, 0);
  const text = readFileSync(summary, "utf8");
  assert.match(text, /big\.ts/);
  assert.match(text, /2027-01-15/);
});

test("S13 a raised limit on the branch does not apply", (t) => {
  const root = seed(t, { "keep.ts": 1 }, {});
  branch(root);
  put(root, "size-baseline.json", baselineText({}, { limit: 100000 }));
  put(root, "a.ts", lines(801));
  commit(root, "2026-12-05");
  const result = run(root);
  assert.deepEqual(result.failures, [{ rule: "growth", file: "a.ts", allowed: 800, actual: 801 }]);
  assert.ok(result.out.some((line) => /setting limit changed.*800 -> 100000/.test(line)));
});

for (const [name, settings, expected] of [
  ["S14 a narrowed include on the branch does not apply", { include: INCLUDE.filter((glob) => glob !== "**/*.ts") }, "include"],
  ["S15 a widened exclude on the branch does not apply", { exclude: [...EXCLUDE, "**/*"] }, "exclude"],
]) test(name, (t) => {
  const root = seed(t, { "keep.ts": 1 }, {});
  branch(root);
  put(root, "size-baseline.json", baselineText({}, settings));
  put(root, "a.ts", lines(801));
  commit(root, "2026-12-05");
  const result = run(root);
  assert.deepEqual(result.failures, [{ rule: "growth", file: "a.ts", allowed: 800, actual: 801 }]);
  const before = JSON.stringify(expected === "include" ? INCLUDE : EXCLUDE);
  const after = JSON.stringify(settings[expected]);
  assert.ok(result.out.some((line) => line.includes("setting " + expected + " changed") && line.includes(before) && line.includes(after)));
});

test("S16 a failure prints the options and a filled exception", (t) => {
  const root = seed(t, { "keep.ts": 1 }, {});
  branch(root);
  put(root, "a.ts", lines(801));
  commit(root, "2026-12-11");
  const { out } = run(root);
  for (const option of [/1\. Split the file/, /2\. Remove the growth/, /3\. Add an exception/]) assert.ok(out.some((line) => option.test(line)), String(option));
  const json = out.find((line) => line.includes('"maxLines"'));
  assert.deepEqual(JSON.parse(json.slice(json.indexOf("{"))), { file: "a.ts", maxLines: 801, reason: "<fill in>", until: "2027-01-10", decidedBy: "<fill in>" });
});

test("S17 importing the module runs nothing", (t) => {
  const root = seed(t, { "keep.ts": 1 }, {});
  const before = readFileSync(path.join(root, "size-baseline.json"), "utf8");
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", "await import(process.argv[1])", pathToFileURL(templatePath).href, "check"], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "");
  assert.equal(readFileSync(path.join(root, "size-baseline.json"), "utf8"), before);
});

test("R1 a path with a space and a non-ASCII name is counted", (t) => {
  const root = seed(t, { "keep.ts": 1 }, {});
  branch(root);
  put(root, "src/a b/ü.ts", lines(801));
  commit(root, "2026-12-05");
  assert.deepEqual(run(root).failures, [{ rule: "growth", file: "src/a b/ü.ts", allowed: 800, actual: 801 }]);
});

test("R2 CRLF counts one line per line feed", () => {
  assert.equal(countLines("a\r\nb\r\n"), 2);
});

test("R3 no merge base exits 2 and names fetch-depth", (t) => {
  const root = seed(t, { "keep.ts": 1 }, {});
  const result = run(root, { base: "does-not-exist" });
  assert.equal(result.exitCode, 2);
  assert.ok(result.out.some((line) => /fetch-depth: 0/.test(line)));
});

test("R4 a malformed exception exits 2 with its index", (t) => {
  const root = seed(t, { "keep.ts": 1 }, {});
  branch(root);
  for (const text of ['[{ "file": "a.ts" }]', JSON.stringify([exception("a.ts", 900, "tomorrow")]), JSON.stringify([exception("a.ts", 900, "2026-13-45")]), JSON.stringify([exception("a.ts", 900, "2026-02-30")]), "[", '{"file":"a.ts"}']) {
    put(root, "size-exceptions.json", text);
    commit(root, "2026-12-05");
    const result = run(root);
    assert.equal(result.exitCode, 2, text);
    assert.ok(result.out.some((line) => /size-exceptions\.json/.test(line)), text);
    if (text.startsWith("[{") || text.startsWith('[{"')) assert.ok(result.out.some((line) => /size-exceptions\.json entry 0/.test(line)), text);
  }
});

test("G1 matchGlob follows the documented rules", () => {
  for (const [pattern, file] of [["**/*.ts", "a.ts"], ["**/*.ts", "x/y/a.ts"], ["**/generated/**", "a/generated/b.ts"], ["node_modules/**", "node_modules/x/y.js"]]) assert.ok(matchGlob(pattern, file), pattern + " " + file);
  for (const [pattern, file] of [["**/*.ts", "a.tsx"], ["*.ts", "x/a.ts"], ["node_modules/**", "a/node_modules/x.js"]]) assert.ok(!matchGlob(pattern, file), pattern + " " + file);
});

test("allowedCount picks the exception, then the baseline entry after a rename, then the limit", () => {
  const base = { limit: 800, include: INCLUDE, exclude: EXCLUDE, files: { "old.ts": 900 } };
  const exceptions = [exception("old.ts", 950, "2026-12-10"), exception("new.ts", 990, "2026-12-01")];
  const renames = new Map([["new.ts", "old.ts"]]);
  assert.deepEqual(allowedCount("old.ts", base, exceptions, "2026-12-05", renames), { allowed: 950, source: "exception" });
  assert.deepEqual(allowedCount("new.ts", base, exceptions, "2026-12-05", renames), { allowed: 900, source: "baseline" });
  assert.deepEqual(allowedCount("c.ts", base, exceptions, "2026-12-05", renames), { allowed: 800, source: "limit" });
});

const merge = (root) => {
  git(root, "checkout", "-q", "main");
  git(root, "merge", "-q", "--ff-only", "feature");
};
const unrelatedBranchPasses = (root) => {
  branch(root, "other");
  put(root, "b.ts", lines(10));
  commit(root, "2026-12-08");
  const result = run(root);
  assert.deepEqual(result.failures, []);
  assert.equal(result.exitCode, 0);
};

test("T1 a branch that lowers the limit and runs baseline passes, and so does a later branch", (t) => {
  const root = seed(t, { "a.ts": 600 }, {});
  branch(root);
  put(root, "size-baseline.json", baselineText({}, { limit: 500 }));
  commit(root, "2026-12-05");
  assert.deepEqual(baseline({ base: "main", cwd: root, say: () => {} }), { exitCode: 0, files: { "a.ts": 600 } });
  commit(root, "2026-12-06");
  assert.deepEqual(run(root).failures, []);
  merge(root);
  unrelatedBranchPasses(root);
});

test("T2 a branch that lowers the limit without baseline fails stale", (t) => {
  const root = seed(t, { "a.ts": 600 }, {});
  branch(root);
  put(root, "size-baseline.json", baselineText({}, { limit: 500 }));
  commit(root, "2026-12-05");
  assert.deepEqual(run(root).failures, [{ rule: "stale", file: "a.ts", found: null, expected: 600 }]);
});

test("T3 an entry above the merge-base count still fails self-raise", (t) => {
  const root = seed(t, { "a.ts": 600 }, {});
  branch(root);
  put(root, "size-baseline.json", baselineText({}, { limit: 500 }));
  put(root, "a.ts", lines(700));
  commit(root, "2026-12-05");
  baseline({ base: "main", cwd: root, say: () => {} });
  commit(root, "2026-12-06");
  const result = run(root);
  assert.equal(result.exitCode, 1);
  assert.deepEqual(result.failures, [{ rule: "self-raise", file: "a.ts", allowed: null, actual: 700 }]);
});

test("T4 a branch that raises the limit and runs baseline passes, and so does a later branch", (t) => {
  const root = seed(t, { "a.ts": 900 }, { "a.ts": 900 });
  branch(root);
  put(root, "size-baseline.json", baselineText({ "a.ts": 900 }, { limit: 1000 }));
  commit(root, "2026-12-05");
  assert.deepEqual(baseline({ base: "main", cwd: root, say: () => {} }), { exitCode: 0, files: {} });
  commit(root, "2026-12-06");
  assert.deepEqual(run(root).failures, []);
  merge(root);
  unrelatedBranchPasses(root);
});

const cli = (root, args, bin = templatePath) => spawnSync(process.execPath, [bin, ...args], { cwd: root, encoding: "utf8" });

test("C1 the CLI runs through a symlinked directory", (t) => {
  const root = seed(t, { "keep.ts": 1 }, {});
  branch(root);
  put(root, "a.ts", lines(801));
  commit(root, "2026-12-05");
  const link = path.join(root, "..", path.basename(root) + "-link");
  symlinkSync(path.dirname(templatePath), link, "dir");
  t.after(() => rmSync(link, { force: true }));
  const result = cli(root, ["check", "--base", "main"], path.join(link, "size-ratchet.mjs"));
  assert.equal(result.status, 1);
  assert.match(result.stdout, /FAIL growth a\.ts: allowed 800, actual 801/);
});

test("C2 the CLI with no mode exits 2 and prints the usage", (t) => {
  const root = seed(t, { "keep.ts": 1 }, {});
  const result = cli(root, []);
  assert.equal(result.status, 2);
  assert.match(result.stdout, /usage: node size-ratchet\.mjs/);
});

test("C3 the last --base wins", (t) => {
  const root = seed(t, { "keep.ts": 1 }, {});
  const result = cli(root, ["check", "--base", "no-such-ref", "--base", "main"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /ok, 1 files counted/);
});

test("S18 the options name no repository file", (t) => {
  const root = seed(t, { "keep.ts": 1 }, {});
  branch(root);
  put(root, "a.ts", lines(801));
  commit(root, "2026-12-11");
  const { out } = run(root);
  const option = out.find((line) => /1\. Split the file/.test(line));
  assert.ok(option.includes("split.config.json"), option);
  assert.ok(!out.some((line) => line.includes("server/storage.ts")), out.join("\n"));
});

test("S19 baseline and check name each untracked file over the limit that they do not count", (t) => {
  const root = seed(t, { "keep.ts": 1 }, {});
  branch(root);
  put(root, "big.ts", lines(900));
  put(root, "small.ts", lines(5));
  put(root, "types.d.ts", lines(900));
  put(root, "notes.txt", lines(900));
  const said = [];
  assert.deepEqual(baseline({ base: "main", cwd: root, say: (line) => said.push(line) }), { exitCode: 0, files: {} });
  const note = "size-ratchet: note: big.ts has 900 lines and is not tracked by git, so it is not counted. Run git add first.";
  assert.deepEqual(said.filter((line) => line.includes("not tracked")), [note]);
  const { out } = run(root);
  assert.deepEqual(out.filter((line) => line.includes("not tracked")), [note]);
});
