import { strict as assert } from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// The block ladder: each vendored tool runs alone, by its real command, in a throwaway repository.
// Each block proves three things: the same input gives the same bytes, bad input changes nothing,
// and a planted defect fails with a named reason.

const QC = fileURLToPath(new URL("../cli/qc.mjs", import.meta.url));
const FIXTURE = fileURLToPath(new URL("./fixtures/storage-app", import.meta.url));
const NODE_MODULES = fileURLToPath(new URL("../../node_modules", import.meta.url));
const TSC = path.join(NODE_MODULES, "typescript", "bin", "tsc");
const DATE = "2026-12-11T12:00:00Z";
const ENV = { ...process.env, GIT_AUTHOR_DATE: DATE, GIT_COMMITTER_DATE: DATE };

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe", env: ENV }).trim();
const run = (cwd, args, env = {}) => {
  const result = spawnSync(process.execPath, args, { cwd, encoding: "utf8", env: { ...ENV, ...env } });
  return { code: result.status, out: result.stdout + result.stderr };
};
const qc = (cwd, ...args) => run(cwd, [QC, ...args]);
const read = (root, file) => readFileSync(path.join(root, file), "utf8");
const put = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
const lines = (count) => Array.from({ length: count }, (_, at) => "export const v" + at + " = " + at + ";").join("\n") + "\n";
const status = (root) => git(root, "status", "--porcelain", "--untracked-files=all").split("\n").filter((line) => line !== "" && !line.includes(".split/")).join("\n");
const snapshot = (root) => ({ head: git(root, "rev-parse", "HEAD"), status: status(root) });
const commitAll = (root, message) => {
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", message);
};

function emptyRepo(t) {
  const root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "block-ladder-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.name", "Test");
  git(root, "config", "user.email", "test@example.com");
  put(root, "package.json", '{ "name": "ladder", "private": true }\n');
  commitAll(root, "init");
  return root;
}

function splitRepo(t) {
  const root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "block-ladder-split-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(FIXTURE, root, { recursive: true });
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.name", "Test");
  git(root, "config", "user.email", "test@example.com");
  appendFileSync(path.join(root, ".git/info/exclude"), "node_modules\n");
  symlinkSync(NODE_MODULES, path.join(root, "node_modules"), "junction");
  assert.equal(qc(root, "vendor", "size", "split", "split-class").code, 0);
  commitAll(root, "init");
  return root;
}

function planned(t) {
  const root = splitRepo(t);
  assert.equal(run(root, ["script/split/census.mjs"]).code, 0);
  assert.equal(run(root, ["script/split/plan.mjs"]).code, 0);
  git(root, "checkout", "-q", "-b", "step");
  return root;
}

const STEP = ["script/split/step.mjs", "T", "drawing-strokes-b", "--issue", "7", "--base", "main"];
const VERIFY = ["script/split/verify.mjs", "--base", "main"];
const FULL = { SPLIT_FULL_TESTS: "1" };

test("B1 qc vendor: writes stamped files, repeats byte for byte, and refuses bad input", (t) => {
  const root = emptyRepo(t);
  let result = qc(root, "vendor", "size");
  assert.equal(result.code, 0, result.out);
  assert.match(read(root, "script/size-ratchet.mjs").split("\n")[0], /^\/\/ Vendored from architecture-harness \S+ \(templates\/vendor\/size\/size-ratchet\.mjs\)/);
  const first = read(root, "script/size-ratchet.mjs");
  assert.equal(qc(root, "vendor", "size").code, 0);
  assert.equal(read(root, "script/size-ratchet.mjs"), first, "B1.2 a second run gives the same bytes");
  assert.equal(qc(root, "vendor", "--check", "size").code, 0, "B1.3");
  put(root, "script/size-ratchet.mjs", first + "// edit\n");
  result = qc(root, "vendor", "--check", "size");
  assert.equal(result.code, 1, "B1.4");
  assert.match(result.out, /script\/size-ratchet\.mjs differs/);
  rmSync(path.join(root, "script/size-ratchet.mjs"));
  result = qc(root, "vendor", "--check", "size");
  assert.equal(result.code, 1, "B1.8");
  assert.match(result.out, /script\/size-ratchet\.mjs is missing/);
  assert.equal(qc(root, "vendor", "nope").code, 2, "B1.6");
  assert.equal(qc(root, "vendor").code, 2, "B1.7");

  const mixed = emptyRepo(t);
  assert.equal(qc(mixed, "vendor", "size", "split").code, 0);
  const lib = read(mixed, "script/split/lib.mjs");
  put(mixed, "script/split/lib.mjs", lib.replace(/architecture-harness \S+ /, "architecture-harness 0.0.1 "));
  result = qc(mixed, "vendor", "--check", "size");
  assert.equal(result.code, 1, "B1.9");
  assert.match(result.out, /version mismatch/);

  const owned = emptyRepo(t);
  put(owned, "script/size-ratchet.mjs", "mine\n");
  result = qc(owned, "vendor", "size");
  assert.equal(result.code, 1, "B1.5");
  assert.equal(read(owned, "script/size-ratchet.mjs"), "mine\n");
});

test("B2 size-ratchet: baseline, growth, ratchet down, self-raise, exceptions and bad input", (t) => {
  const root = emptyRepo(t);
  assert.equal(qc(root, "vendor", "size").code, 0);
  const ratchet = (...args) => run(root, ["script/size-ratchet.mjs", ...args]);
  put(root, "size-baseline.json", JSON.stringify({ limit: 10, include: ["src/**/*.ts"], exclude: [], files: {} }, null, 2) + "\n");
  put(root, "src/small.ts", lines(5));
  put(root, "src/big.ts", lines(20));
  git(root, "add", "-A");
  assert.equal(ratchet("baseline", "--base", "HEAD").code, 0);
  const written = read(root, "size-baseline.json");
  assert.deepEqual(JSON.parse(written).files, { "src/big.ts": 20 }, "B2.1");
  assert.equal(ratchet("baseline", "--base", "HEAD").code, 0);
  assert.equal(read(root, "size-baseline.json"), written, "B2.2");
  commitAll(root, "base");
  git(root, "checkout", "-q", "-b", "work");
  assert.equal(ratchet("check", "--base", "main").code, 0, "B2.3");
  assert.equal(status(root), "", "B2.4 check writes no file");

  put(root, "src/big.ts", lines(21));
  let result = ratchet("check", "--base", "main");
  assert.equal(result.code, 1, "B2.5");
  assert.match(result.out, /FAIL growth src\/big\.ts: allowed 20, actual 21/);
  put(root, "src/big.ts", lines(18));
  result = ratchet("check", "--base", "main");
  assert.equal(result.code, 1, "B2.6");
  assert.match(result.out, /FAIL stale src\/big\.ts/);
  assert.equal(ratchet("baseline", "--base", "main").code, 0);
  assert.equal(ratchet("check", "--base", "main").code, 0, "B2.7");
  assert.equal(JSON.parse(read(root, "size-baseline.json")).files["src/big.ts"], 18);
  commitAll(root, "shrink");

  put(root, "src/big.ts", lines(25));
  const raised = JSON.parse(read(root, "size-baseline.json"));
  raised.files["src/big.ts"] = 25;
  put(root, "size-baseline.json", JSON.stringify(raised, null, 2) + "\n");
  result = ratchet("check", "--base", "main");
  assert.equal(result.code, 1, "B2.8");
  assert.match(result.out, /FAIL self-raise src\/big\.ts/);
  git(root, "checkout", "-q", "--", ".");

  put(root, "src/new.ts", lines(12));
  git(root, "add", "src/new.ts");
  result = ratchet("check", "--base", "main");
  assert.equal(result.code, 1, "B2.9");
  assert.match(result.out, /FAIL growth src\/new\.ts: allowed 10, actual 12/);
  const entry = { file: "src/new.ts", maxLines: 12, reason: "test", decidedBy: "owner" };
  put(root, "size-exceptions.json", JSON.stringify([{ ...entry, until: "2027-01-05" }]));
  assert.equal(ratchet("check", "--base", "main").code, 0, "B2.10");
  put(root, "size-exceptions.json", JSON.stringify([{ ...entry, until: "2026-01-05" }]));
  result = ratchet("check", "--base", "main");
  assert.equal(result.code, 1, "B2.11");
  assert.match(result.out, /FAIL expired src\/new\.ts/);

  assert.equal(ratchet("check", "--base", "no-such-ref").code, 2, "B2.12 bad ref");
  assert.equal(ratchet("check").code, 2, "B2.12 no --base");
  put(root, "size-baseline.json", "{ broken");
  assert.equal(ratchet("check", "--base", "main").code, 2, "B2.12 broken JSON");
});

test("B3 B4 census and plan: same bytes twice, no source change, bad input stops", (t) => {
  const root = splitRepo(t);
  assert.equal(run(root, ["script/split/census.mjs"]).code, 0, "B3.1");
  const census = read(root, ".split/split-census.json");
  assert.equal(run(root, ["script/split/census.mjs"]).code, 0);
  assert.equal(read(root, ".split/split-census.json"), census, "B3.2");
  assert.equal(status(root), "", "B3.3");
  assert.equal(run(root, ["script/split/plan.mjs"]).code, 0, "B4.1");
  const plan = read(root, ".split/split-plan.json");
  assert.equal(run(root, ["script/split/plan.mjs"]).code, 0);
  assert.equal(read(root, ".split/split-plan.json"), plan, "B4.2");
  const { sourceSha256, ...rest } = JSON.parse(plan);
  assert.match(sourceSha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(rest, JSON.parse(readFileSync(fileURLToPath(new URL("./fixtures/expected-plan.json", import.meta.url)), "utf8")), "B4.3");
  assert.equal(status(root), "", "B4.4");
  rmSync(path.join(root, ".split/split-census.json"));
  let result = run(root, ["script/split/plan.mjs"]);
  assert.equal(result.code, 2, "B4.5");
  assert.match(result.out, /split-census\.json: not found/);
  put(root, "split.config.json", read(root, "split.config.json").replace('"AppStorage",', '"NoSuchClass",'));
  result = run(root, ["script/split/census.mjs"]);
  assert.equal(result.code, 2, "B3.4");
  assert.match(result.out, /class NoSuchClass not found/);
});

test("B5 step: refuses bad input with no change, moves in two commits, rolls back, repeats exactly", (t) => {
  const root = planned(t);
  const start = snapshot(root);
  put(root, "server/storage.ts", read(root, "server/storage.ts") + "// touched\n");
  commitAll(root, "touch");
  let result = run(root, STEP);
  assert.equal(result.code, 2, "B4.6 a stale plan");
  assert.match(result.out, /the plan is stale/);
  git(root, "reset", "-q", "--hard", start.head);

  result = run(root, STEP.filter((arg, at) => at !== 3 && at !== 4));
  assert.equal(result.code, 2, "B5.1");
  assert.deepEqual(snapshot(root), start);
  put(root, "server/db.ts", read(root, "server/db.ts") + "// dirty\n");
  assert.equal(run(root, STEP).code, 2, "B5.2");
  assert.equal(git(root, "rev-parse", "HEAD"), start.head);
  git(root, "checkout", "-q", "--", "server/db.ts");
  assert.equal(run(root, ["script/split/step.mjs", "T", "no-such-group", "--issue", "7", "--base", "main"]).code, 2, "B5.3");
  assert.deepEqual(snapshot(root), start);

  result = run(root, STEP);
  assert.equal(result.code, 0, result.out);
  const subjects = git(root, "log", "--format=%s", start.head + "..HEAD").split("\n");
  assert.equal(subjects.length, 2, "B5.4 two commits");
  assert.match(subjects[1], /^Rewrite drawing-strokes-b methods in place \(#7, /);
  assert.match(subjects[0], /^Move drawing-strokes-b methods to their file \(#7, /);
  assert.equal(status(root), "");
  const typecheck = spawnSync(process.execPath, [TSC, "--noEmit", "-p", "."], { cwd: root, encoding: "utf8" });
  assert.equal(typecheck.status, 0, "B5.5 " + typecheck.stdout);

  const again = planned(t);
  assert.equal(run(again, STEP).code, 0);
  assert.equal(git(again, "rev-parse", "HEAD^{tree}", "HEAD~1^{tree}"), git(root, "rev-parse", "HEAD^{tree}", "HEAD~1^{tree}"), "B5.7");

  const broken = planned(t);
  put(broken, "split.config.json", read(broken, "split.config.json").replace("script/size-ratchet.mjs", "script/missing.mjs"));
  commitAll(broken, "break the size script");
  const before = snapshot(broken);
  result = run(broken, STEP);
  assert.equal(result.code, 1, "B5.6");
  assert.deepEqual(snapshot(broken), before, "B5.6 rolls back");
  assert.equal(result.out.trim().split("\n").length, 1, "F3 one reason line: " + result.out);
});

test("B6 verify: passes a good step and fails each planted defect with its check", (t) => {
  const root = planned(t);
  assert.equal(run(root, STEP).code, 0);
  const good = run(root, VERIFY, FULL);
  assert.equal(good.code, 0, good.out);
  assert.match(good.out, /passes C0 to C5, C8 and the lockfile check/);
  assert.equal(run(root, VERIFY, FULL).out, good.out, "B6.2 same output twice");
  assert.equal(git(root, "worktree", "list").split(/\r?\n/).length, 1, "B6.2 no worktree left");
  assert.equal(status(root), "");
  let result = run(root, VERIFY, { SPLIT_FULL_TESTS: "0" });
  assert.equal(result.code, 1, "B6.3");
  assert.match(result.out, /a step needs the full test suite/);
  assert.equal(run(root, ["script/split/verify.mjs", "--base", "no-such-ref"], FULL).code, 2, "B6.8 bad base");
  assert.equal(run(root, ["script/split/verify.mjs"]).code, 2, "B6.8 no --base");

  const head = git(root, "rev-parse", "HEAD");
  const planted = (edit) => {
    git(root, "reset", "-q", "--hard", head);
    edit();
    commitAll(root, "planted");
    return run(root, VERIFY, FULL);
  };
  result = planted(() => put(root, "server/storage/drawing-strokes-b.ts", read(root, "server/storage/drawing-strokes-b.ts").replace("id <= 0", "id < 0")));
  assert.equal(result.code, 1, "B6.5");
  assert.match(result.out, /C2 tokens: deleteDrawingStroke differs/);
  result = planted(() => put(root, "server/db.ts", read(root, "server/db.ts") + "// extra\n"));
  assert.equal(result.code, 1, "B6.6");
  assert.match(result.out, /C0 scope: server\/db\.ts \(M\)/);
  result = planted(() => put(root, "server/storage.ts", read(root, "server/storage.ts") + "export const extra = 1;\n"));
  assert.equal(result.code, 1, "B6.7");
  assert.match(result.out, /C3 rest: server\/storage\.ts differs/);

  const none = splitRepo(t);
  git(none, "checkout", "-q", "-b", "no-step");
  result = run(none, VERIFY, FULL);
  assert.equal(result.code, 0, "B6.4");
  assert.match(result.out, /no new step spec/);
});

test("B7 define-methods: adds a method shaped like a class method and throws on a name defined twice", (t) => {
  const root = splitRepo(t);
  put(root, "probe/define-methods.ts", read(root, "server/storage/define-methods.ts"));
  put(root, "probe/probe.ts", [
    'import { defineStorageMethods } from "./define-methods";',
    "class S { async real(): Promise<number> { return 1; } }",
    "interface S { added(): number; }",
    "defineStorageMethods(S, { added(this: S) { return 2; } });",
    'const real = Object.getOwnPropertyDescriptor(S.prototype, "real")!;',
    'const added = Object.getOwnPropertyDescriptor(S.prototype, "added")!;',
    "const errors: string[] = [];",
    "for (const methods of [{ added() { return 3; } }, { real() { return 3; } }]) {",
    "  try { defineStorageMethods(S, methods); } catch (error) { errors.push((error as Error).message); }",
    "}",
    "console.log(JSON.stringify({ call: new S().added(), sameShape: [\"enumerable\", \"writable\", \"configurable\"].every((key) => (real as any)[key] === (added as any)[key]), errors }));",
    "",
  ].join("\n"));
  put(root, "probe/tsconfig.json", JSON.stringify({ compilerOptions: { target: "ES2022", module: "commonjs", strict: true, outDir: "out" }, include: ["*.ts"] }));
  const compiled = spawnSync(process.execPath, [TSC, "-p", "probe"], { cwd: root, encoding: "utf8" });
  assert.equal(compiled.status, 0, compiled.stdout);
  const probe = run(root, ["probe/out/probe.js"]);
  assert.equal(probe.code, 0, probe.out);
  assert.deepEqual(JSON.parse(probe.out), {
    call: 2,
    sameShape: true,
    errors: ["Storage method added is defined twice", "Storage method real is defined twice"],
  });
});
