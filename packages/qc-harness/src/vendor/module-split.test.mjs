import { strict as assert } from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runVendor } from "../cli/vendor.mjs";
import { census } from "../../templates/vendor/split/census.mjs";
import { formatPlan, plan } from "../../templates/vendor/split/plan.mjs";
import { step } from "../../templates/vendor/split/step.mjs";
import { SplitInputError, closureOf, git, identifiersOf, loadConfig, resolveTarget } from "../../templates/vendor/split/lib.mjs";
import { Project } from "ts-morph";

const FIXTURE_DIR = fileURLToPath(new URL("./fixtures/module-app", import.meta.url));
const TEMPLATES_DIR = fileURLToPath(new URL("../../templates/vendor", import.meta.url));
const PACKAGE_NODE_MODULES = fileURLToPath(new URL("../../node_modules", import.meta.url));
const PLANTED_DEFECTS_FILE = fileURLToPath(new URL("./planted-defects.json", import.meta.url));
const canonicalPath = (value) => realpathSync.native(value).replaceAll("\\", "/");

function moduleRepo(t) {
  const root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "module-split-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(FIXTURE_DIR, root, { recursive: true });
  const out = [];
  const status = runVendor(["split", "size"], {
    cwd: root,
    templatesDir: TEMPLATES_DIR,
    say: (line) => out.push(line),
  });
  assert.equal(status, 0, out.join("\n"));
  // Module mode vendors no class helper. Only the split-class pack writes it.
  assert.ok(!existsSync(path.join(root, "server/storage/define-methods.ts")));
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.name", "Test");
  git(root, "config", "user.email", "test@example.com");
  appendFileSync(path.join(root, ".git/info/exclude"), "node_modules\n.split/\n");
  symlinkSync(PACKAGE_NODE_MODULES, path.join(root, "node_modules"), "junction");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "base");
  execFileSync(process.execPath, ["script/size-ratchet.mjs", "baseline", "--base", "main"], {
    cwd: root,
    encoding: "utf8",
    stdio: "pipe",
  });
  git(root, "add", "size-baseline.json");
  git(root, "commit", "-q", "--amend", "--no-edit");
  git(root, "checkout", "-q", "-b", "step");
  return root;
}

function runScript(root, script, args = []) {
  return spawnSync(process.execPath, ["script/split/" + script, ...args], { cwd: root, encoding: "utf8" });
}

function planTarget(root, target) {
  const c = runScript(root, "census.mjs", ["--target", target]);
  assert.equal(c.status, 0, c.stderr);
  const p = runScript(root, "plan.mjs", ["--target", target]);
  assert.equal(p.status, 0, p.stderr);
  return JSON.parse(readFileSync(path.join(root, ".split/split-plan.json"), "utf8"));
}

function runVerify(root, { full = true, args = ["--base", "main"] } = {}) {
  const env = { ...process.env };
  delete env.SPLIT_FULL_TESTS;
  if (full) env.SPLIT_FULL_TESTS = "1";
  const run = spawnSync(process.execPath, ["script/split/verify.mjs", ...args], { cwd: root, encoding: "utf8", env });
  return { status: run.status, stdout: run.stdout, failures: run.stderr.split("\n").filter(Boolean) };
}

function worktrees(root) {
  return git(root, "worktree", "list", "--porcelain")
    .split(/\r?\n/)
    .filter((line) => line.startsWith("worktree "))
    .map((line) => "worktree " + canonicalPath(line.slice("worktree ".length)));
}

function callDemo(root) {
  const out = execFileSync(
    process.execPath,
    ["--input-type=module", "-e", 'import { runDemo } from "./src/caller.mjs"; console.log(JSON.stringify(runDemo()));'],
    { cwd: root, encoding: "utf8" },
  );
  return JSON.parse(out);
}

function writeRepoFile(root, rel, text) {
  const full = path.join(root, rel);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, text);
}

test("M2 manifest includes verify-module.mjs and templates use posix paths only", () => {
  const manifest = JSON.parse(readFileSync(path.join(TEMPLATES_DIR, "split/manifest.json"), "utf8"));
  assert.ok(manifest.files.some((entry) => entry.from === "verify-module.mjs" && entry.to === "script/split/verify-module.mjs"));
  const source = readFileSync(path.join(TEMPLATES_DIR, "split/verify-module.mjs"), "utf8");
  assert.ok(!/path\.(relative|resolve|win32)\b/.test(source), "verify-module.mjs uses an OS path function");
});

test("ML1 loadConfig and resolveTarget validate module mode and targets", (t) => {
  const dir = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "module-cfg-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const loaded = loadConfig(FIXTURE_DIR);
  assert.equal(loaded.tsconfig, null);
  assert.ok(loaded.targets.worker);
  assert.equal(resolveTarget(loaded, "worker").file, "src/worker.mjs");
  assert.throws(() => resolveTarget(loaded, undefined), SplitInputError);
  assert.throws(() => resolveTarget(loaded, "missing"), SplitInputError);

  writeFileSync(
    path.join(dir, "split.config.json"),
    JSON.stringify({
      mode: "module",
      file: "src/a.mjs",
      targetDir: "src/a",
      stop: [],
      stepsDir: "split-steps",
      sizeScript: "script/size-ratchet.mjs",
      alsoAllowed: [],
      className: "Forbidden",
      commitMessages: { rewrite: "nope", move: "ok" },
    }),
  );
  assert.throws(
    () => loadConfig(dir),
    (error) =>
      error instanceof SplitInputError &&
      error.message.includes("className is forbidden") &&
      error.message.includes("commitMessages.rewrite is forbidden"),
  );
});

test("MC1 census records module declarations and refuses every export default and multi-declarator form", (t) => {
  const root = moduleRepo(t);
  const cfg = resolveTarget(loadConfig(root), "worker");
  const res = census(root, cfg);
  assert.equal(res.mode, "module");
  assert.equal(res.declarations.find((d) => d.name === "workerState")?.refusal, "stop name");
  assert.equal(res.declarations.find((d) => d.name === "runBatch")?.exported, true);
  assert.equal(res.declarations.find((d) => d.name === "normalizeBatchItem")?.exported, false);

  const cases = [
    ["named-fn", "export default function namedDef() { return 1; }\n", "namedDef", "export default"],
    ["anon-fn", "export default function () { return 1; }\n", "default", "export default"],
    ["named-cls", "export default class DefBox {}\n", "DefBox", "export default"],
    ["expr", "const v = 1;\nexport default v;\n", "default", "export default"],
    ["as-default", "function helper() { return 1; }\nexport { helper as default };\n", "default", "export default"],
    ["multi-decl", "const a = 1, b = 2;\nexport function useA() { return a; }\n", "a, b", "multiple declarators"],
  ];
  for (const [label, code, expectedName, expectedReason] of cases) {
    const sub = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "mc-refuse-")));
    t.after(() => rmSync(sub, { recursive: true, force: true }));
    cpSync(FIXTURE_DIR, sub, { recursive: true });
    writeFileSync(
      path.join(sub, "split.config.json"),
      JSON.stringify({
        mode: "module",
        file: "src/case.mjs",
        targetDir: "src/case",
        stop: [],
        stepsDir: "split-steps",
        sizeScript: "script/size-ratchet.mjs",
        alsoAllowed: [],
        tsconfig: null,
        commitMessages: { move: "split: {group}" },
      }),
    );
    writeFileSync(path.join(sub, "src/case.mjs"), code);
    git(sub, "init", "-q", "-b", "main");
    git(sub, "config", "user.name", "Test");
    git(sub, "config", "user.email", "test@example.com");
    git(sub, "add", "-A");
    git(sub, "commit", "-q", "-m", "base");
    const out = census(sub, resolveTarget(loadConfig(sub), undefined));
    const entry = out.declarations.find((d) => d.name === expectedName);
    assert.ok(entry, label + ": expected declaration " + expectedName);
    assert.equal(entry.refusal, expectedReason, label);
    const planned = plan(sub, resolveTarget(loadConfig(sub), undefined), out);
    assert.ok(planned.options.E.refused.some((r) => r.declaration === expectedName && r.reason === expectedReason), label);
  }
});

test("MP1 plan builds Option E on worker and Option H parts on helpers", (t) => {
  const root = moduleRepo(t);
  const workerPlan = planTarget(root, "worker");
  assert.deepEqual(
    workerPlan.options.E.groups.map((g) => g.name),
    ["run-batch", "summarize-batch"],
  );
  assert.equal(workerPlan.options.E.shared.length, 1);
  assert.equal(workerPlan.options.E.shared[0].target, "src/worker/shared/round-value.mjs");
  assert.ok(workerPlan.options.E.refused.some((r) => r.declaration === "resetWorker" && r.reason.includes("workerState")));

  const helpersPlan = planTarget(root, "helpers");
  assert.equal(helpersPlan.options.E.groups.length, 0);
  assert.ok(helpersPlan.options.E.refused.some((r) => r.declaration === "buildReport" && r.reason.includes("use Option H")));
  assert.deepEqual(
    helpersPlan.options.H.groups.map((g) => g.name),
    ["helpers-helpers-a", "helpers-helpers-b"],
  );
  assert.equal(helpersPlan.options.H.shared[0].target, "src/helpers/shared/clean-text.mjs");
  for (const g of helpersPlan.options.H.groups) {
    assert.ok(g.lines <= helpersPlan.limit, `${g.name} exceeded limit: ${g.lines}`);
  }
  const text = formatPlan(helpersPlan);
  assert.match(text, /Option E \(limit 60 lines\)/);
  assert.match(text, /Option H \(limit 60 lines\)/);
});

test("MS1 two Option E steps on worker pass verify and preserve runtime exports", (t) => {
  const root = moduleRepo(t);
  const before = callDemo(root);
  planTarget(root, "worker");

  const start = git(root, "rev-parse", "HEAD");
  const step1 = runScript(root, "step.mjs", ["E", "run-batch", "--target", "worker", "--base", "main"]);
  assert.equal(step1.status, 0, step1.stderr);
  assert.equal(git(root, "rev-list", "--count", start + "..HEAD"), "1");
  assert.equal(git(root, "log", "-1", "--format=%s"), "split(worker): move run-batch to src/worker (split-steps/0001-run-batch.json)");
  const spec1 = JSON.parse(readFileSync(path.join(root, "split-steps/0001-run-batch.json"), "utf8"));
  assert.equal(spec1.mode, "module");
  assert.deepEqual(spec1.reexports, { runBatch: "src/worker/run-batch.mjs" });

  const v1 = runVerify(root);
  assert.equal(v1.status, 0, v1.failures.join("\n"));
  assert.match(v1.stdout, /passes C0 to C8 and the lockfile check/);
  assert.deepEqual(callDemo(root), before);

  // Merge step 1 and run step 2 (summarize-batch reuses shared/format-metric.mjs).
  git(root, "update-ref", "refs/heads/main", "HEAD");
  planTarget(root, "worker");
  const step2 = runScript(root, "step.mjs", ["E", "summarize-batch", "--target", "worker", "--base", "main"]);
  assert.equal(step2.status, 0, step2.stderr);
  const v2 = runVerify(root);
  assert.equal(v2.status, 0, v2.failures.join("\n"));
  assert.deepEqual(callDemo(root), before);
});

test("MS2 Option H steps on helpers shrink source below limit and preserve runtime output", (t) => {
  const root = moduleRepo(t);
  const before = callDemo(root);
  planTarget(root, "helpers");

  const s1 = runScript(root, "step.mjs", ["H", "helpers-helpers-a", "--target", "helpers", "--base", "main"]);
  assert.equal(s1.status, 0, s1.stderr);
  const spec1 = JSON.parse(readFileSync(path.join(root, "split-steps/0001-helpers-helpers-a.json"), "utf8"));
  assert.deepEqual(spec1.reexports, {});
  const v1 = runVerify(root);
  assert.equal(v1.status, 0, v1.failures.join("\n"));
  assert.deepEqual(callDemo(root), before);

  git(root, "update-ref", "refs/heads/main", "HEAD");
  const nextPlan = planTarget(root, "helpers");
  assert.deepEqual(nextPlan.options.H.groups.map((g) => g.name), ["helpers-helpers"]);
  const s2 = runScript(root, "step.mjs", ["H", "helpers-helpers", "--target", "helpers", "--base", "main"]);
  assert.equal(s2.status, 0, s2.stderr);
  const v2 = runVerify(root);
  assert.equal(v2.status, 0, v2.failures.join("\n"));
  assert.deepEqual(callDemo(root), before);

  const baseline = JSON.parse(readFileSync(path.join(root, "size-baseline.json"), "utf8"));
  assert.equal(baseline.files["src/helpers.mjs"], undefined);
  const ratchet = spawnSync(process.execPath, ["script/size-ratchet.mjs", "check", "--base", "main"], { cwd: root, encoding: "utf8" });
  assert.equal(ratchet.status, 0, ratchet.stdout);
});

test("MV1 C6 catches syntax errors in changed .mjs files and MV2 C5 checks types when tsconfig is set", (t) => {
  const root = moduleRepo(t);
  planTarget(root, "worker");
  assert.equal(runScript(root, "step.mjs", ["E", "run-batch", "--target", "worker", "--base", "main"]).status, 0);
  const target = path.join(root, "src/worker/run-batch.mjs");
  writeFileSync(target, readFileSync(target, "utf8") + "\nfunction broken( {\n");
  git(root, "commit", "-q", "-am", "syntax error");
  const badSyntax = runVerify(root);
  assert.equal(badSyntax.status, 1);
  assert.ok(badSyntax.failures.some((line) => line.startsWith("C6 syntax:")), badSyntax.failures.join("\n"));

  // TS module-mode fixture with non-null tsconfig.
  const tsRoot = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "ts-module-")));
  t.after(() => rmSync(tsRoot, { recursive: true, force: true }));
  writeRepoFile(tsRoot, "package.json", '{ "name": "ts-mod", "private": true, "type": "module" }\n');
  writeRepoFile(tsRoot, "tsconfig.json", JSON.stringify({ compilerOptions: { target: "ES2022", module: "ESNext", moduleResolution: "Bundler", strict: true, noEmit: true }, include: ["src/**/*.ts"] }));
  writeRepoFile(tsRoot, "size-baseline.json", JSON.stringify({ limit: 800, include: ["src/**/*.ts"], exclude: [], files: {} }));
  writeRepoFile(tsRoot, "split.config.json", JSON.stringify({
    mode: "module",
    file: "src/mod.ts",
    targetDir: "src/mod",
    stop: [],
    stepsDir: "split-steps",
    sizeScript: "script/size-ratchet.mjs",
    alsoAllowed: [],
    tsconfig: "tsconfig.json",
    commitMessages: { move: "split: {group}" },
  }));
  writeRepoFile(tsRoot, "src/mod.ts", "function helper(n: number): number {\n  return n + 1;\n}\nexport function compute(n: number): number {\n  return helper(n);\n}\n");
  assert.equal(runVendor(["split", "size"], { cwd: tsRoot, templatesDir: TEMPLATES_DIR, say: () => {} }), 0);
  git(tsRoot, "init", "-q", "-b", "main");
  git(tsRoot, "config", "user.name", "Test");
  git(tsRoot, "config", "user.email", "test@example.com");
  symlinkSync(PACKAGE_NODE_MODULES, path.join(tsRoot, "node_modules"), "junction");
  writeRepoFile(tsRoot, ".git/info/exclude", "node_modules\n.split/\n");
  git(tsRoot, "add", "-A");
  git(tsRoot, "commit", "-q", "-m", "base");
  git(tsRoot, "checkout", "-q", "-b", "step");
  const cfg = loadConfig(tsRoot);
  census(tsRoot, cfg);
  const cRes = runScript(tsRoot, "census.mjs");
  assert.equal(cRes.status, 0, cRes.stderr);
  assert.equal(runScript(tsRoot, "plan.mjs").status, 0);
  const sRes = step(tsRoot, cfg, { option: "E", group: "compute", base: "main" });
  assert.equal(sRes.commits.length, 1);
  const vRes = runVerify(tsRoot);
  assert.equal(vRes.status, 0, vRes.failures.join("\n"));
});

const MODULE_DEFECTS = JSON.parse(readFileSync(PLANTED_DEFECTS_FILE, "utf8")).filter((entry) => entry.mode === "module");

test("MD0 the module planted defects are D16 to D24 and each names a check", () => {
  assert.deepEqual(
    MODULE_DEFECTS.map((entry) => entry.id),
    ["D16", "D17", "D18", "D19", "D20", "D21", "D22", "D23", "D24"],
  );
  for (const entry of MODULE_DEFECTS) {
    assert.match(entry.expect, /^C[0-7]$/, entry.id);
    if (!entry.delete) assert.notEqual(entry.old, entry.new, entry.id);
  }
});

for (const entry of MODULE_DEFECTS) {
  test(entry.id + " a planted defect in " + entry.file + " fails " + entry.expect, (t) => {
    const root = moduleRepo(t);
    planTarget(root, "worker");
    const stepped = runScript(root, "step.mjs", ["E", "run-batch", "--target", "worker", "--base", "main"]);
    assert.equal(stepped.status, 0, stepped.stderr);

    const target = path.join(root, entry.file);
    if (entry.delete) {
      assert.ok(existsSync(target), entry.id + ": file must exist before delete: " + entry.file);
      rmSync(target);
    } else {
      const text = readFileSync(target, "utf8");
      assert.equal(text.split(entry.old).length - 1, 1, entry.id + ": old text must occur exactly once in " + entry.file);
      writeFileSync(target, text.replace(entry.old, () => entry.new));
    }
    if (entry.add) writeRepoFile(root, entry.add.file, entry.add.text);
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "plant " + entry.id);
    const result = runVerify(root);
    assert.equal(result.status, 1, entry.id + " passed verify");
    assert.ok(result.failures.some((line) => line.startsWith(entry.expect + " ")), entry.id + ":\n" + result.failures.join("\n"));
    assert.equal(worktrees(root).length, 1);
  });
}

test("MJ1 a name that only a JSDoc type uses is in the closure, so plan refuses what C4 refuses", () => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { allowJs: true } });
  const source = project.createSourceFile("/m.mjs", [
    "export function aliasMap(text) { return new Map([[text, text]]); }",
    "/** @param {{aliases?: ReturnType<typeof aliasMap>}} options */",
    "export function resolve(options) { return options; }",
    "",
  ].join("\n"));
  const tops = new Map(source.getStatements().map((statement) => [statement.getFunctions?.()[0]?.getName?.() ?? statement.getName?.(), statement]));
  const resolve = tops.get("resolve");
  assert.ok(identifiersOf(resolve).has("aliasMap"), "the JSDoc type names aliasMap");
  assert.equal(closureOf(["resolve"], tops, ["aliasMap"]).stopHit?.uses, "aliasMap");
});
