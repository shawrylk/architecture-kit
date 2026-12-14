import { strict as assert } from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Project } from "ts-morph";
import { runVendor } from "../cli/vendor.mjs";
import { census } from "../../templates/vendor/split/census.mjs";
import { formatPlan, plan } from "../../templates/vendor/split/plan.mjs";
import { step } from "../../templates/vendor/split/step.mjs";
import {
  SplitInputError,
  camel,
  closureOf,
  declName,
  firstDiff,
  git,
  importTable,
  instanceName,
  kebab,
  loadConfig,
  scanTokens,
  sha256,
  topLevel,
} from "../../templates/vendor/split/lib.mjs";

const FIXTURE_DIR = fileURLToPath(new URL("./fixtures/storage-app", import.meta.url));
const TEMPLATES_DIR = fileURLToPath(new URL("../../templates/vendor", import.meta.url));
const PACKAGE_NODE_MODULES = fileURLToPath(new URL("../../node_modules", import.meta.url));
const EXPECTED_PLAN_FILE = fileURLToPath(new URL("./fixtures/expected-plan.json", import.meta.url));
const STAMP_PREFIX = "// Vendored from architecture-harness ";
const normalizePath = (value) => value.replaceAll("\\", "/");
const canonicalPath = (value) => normalizePath(realpathSync.native(value));

function fixtureRepo(t) {
  const root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "split-fixture-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(FIXTURE_DIR, root, { recursive: true });
  const vendorOut = [];
  const status = runVendor(["split", "split-class", "size"], {
    cwd: root,
    templatesDir: TEMPLATES_DIR,
    say: (line) => vendorOut.push(line),
  });
  assert.equal(status, 0, vendorOut.join("\n"));
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.name", "Test");
  git(root, "config", "user.email", "test@example.com");
  // The fixture .gitignore has "node_modules/", which does not match a symlink. Exclude it here.
  appendFileSync(path.join(root, ".git/info/exclude"), "node_modules\n");
  symlinkSync(PACKAGE_NODE_MODULES, path.join(root, "node_modules"), "junction");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "base");
  // The size script needs a commit to find a merge base, so the baseline joins the base commit by amend.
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

test("L1 kebab and camel convert names per the naming rules", () => {
  assert.equal(kebab("drawingStrokes"), "drawing-strokes");
  assert.equal(kebab("DrawingStrokes"), "drawing-strokes");
  assert.equal(camel("drawing-strokes"), "drawingStrokes");
  assert.equal(camel("drawing-strokes-a"), "drawingStrokesA");
});

test("L2 firstDiff returns null when equal and names the differing index with context", () => {
  assert.equal(firstDiff(["a", "b"], ["a", "b"]), null);
  const diff = firstDiff(["a", "b"], ["a", "c"]);
  assert.ok(diff !== null);
  assert.match(diff, /^1 /);
  assert.ok(diff.includes("a b"));
  assert.ok(diff.includes("a c"));
  const lenDiff = firstDiff(["a", "b"], ["a", "b", "c"]);
  assert.ok(lenDiff !== null);
  assert.match(lenDiff, /^2 /);
});

test("L3 loadConfig throws SplitInputError naming missing className", (t) => {
  const dir = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "split-config-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const raw = JSON.parse(readFileSync(path.join(FIXTURE_DIR, "split.config.json"), "utf8"));
  delete raw.className;
  writeFileSync(path.join(dir, "split.config.json"), JSON.stringify(raw, null, 2));
  assert.throws(
    () => loadConfig(dir),
    (error) => error instanceof SplitInputError && error.message.includes("className"),
  );
  raw.className = "AppStorage";
  raw.stop = "storage";
  delete raw.commitMessages.move;
  writeFileSync(path.join(dir, "split.config.json"), JSON.stringify(raw, null, 2));
  assert.throws(
    () => loadConfig(dir),
    (error) => error instanceof SplitInputError && error.message.includes("stop") && error.message.includes("commitMessages.move"),
  );
  assert.throws(() => loadConfig(path.join(dir, "missing")), SplitInputError);
  const loaded = loadConfig(FIXTURE_DIR);
  assert.equal(loaded.className, "AppStorage");
  assert.equal(loaded.file, "server/storage.ts");
});

test("L4 instanceName finds storage and closureOf detects a stopHit on the fixture", () => {
  const config = loadConfig(FIXTURE_DIR);
  const project = new Project({
    tsConfigFilePath: path.join(FIXTURE_DIR, "tsconfig.json"),
    skipAddingFilesFromTsConfig: true,
  });
  const sf = project.addSourceFileAtPath(path.join(FIXTURE_DIR, config.file));
  assert.equal(instanceName(sf, "AppStorage"), "storage");
  assert.equal(instanceName(sf, "MissingClass"), null);

  const tops = topLevel(sf);
  assert.ok(tops.has("withPageGuard"));
  assert.equal(declName(tops.get("withPageGuard")), "withPageGuard");

  const shared = closureOf(["withPageGuard"], tops, config.stop);
  assert.deepEqual(shared, { names: ["withPageGuard", "assertValidPage"], stopHit: null });

  const stopped = closureOf(["readThroughStorage"], tops, config.stop);
  assert.deepEqual(stopped.stopHit, { name: "readThroughStorage", uses: "storage" });

  const imports = importTable(sf);
  assert.deepEqual(imports.get("eq"), { spec: "./conditions", typeOnly: false, kind: "named", imported: "eq" });
  assert.deepEqual(imports.get("DrawingStroke"), {
    spec: "../shared/schema",
    typeOnly: true,
    kind: "named",
    imported: "DrawingStroke",
  });

  assert.deepEqual(scanTokens("const x = 1; // comment\n"), ["const", "x", "=", "1", ";"]);
  assert.deepEqual(scanTokens("const s = `a\r\nb`;\r\n"), scanTokens("const s = `a\nb`;\n"));
  assert.equal(sha256("abc").length, 64);
});

test("L5 fixtureRepo produces a clean git tree with stamped vendored files", (t) => {
  const root = fixtureRepo(t);
  assert.equal(git(root, "status", "--porcelain"), "");
  assert.equal(git(root, "rev-parse", "--abbrev-ref", "HEAD"), "step");
  assert.ok(existsSync(path.join(root, "script/split/lib.mjs")));
  assert.ok(existsSync(path.join(root, "server/storage/define-methods.ts")));

  const splitManifest = JSON.parse(readFileSync(path.join(TEMPLATES_DIR, "split/manifest.json"), "utf8"));
  const sizeManifest = JSON.parse(readFileSync(path.join(TEMPLATES_DIR, "size/manifest.json"), "utf8")), classManifest = JSON.parse(readFileSync(path.join(TEMPLATES_DIR, "split-class/manifest.json"), "utf8"));
  for (const entry of [...splitManifest.files, ...sizeManifest.files, ...classManifest.files]) {
    if (entry.repoOwned) continue;
    const target = path.join(root, entry.to);
    assert.ok(existsSync(target), `expected vendored file ${entry.to}`);
    const firstLine = readFileSync(target, "utf8").split("\n", 1)[0];
    assert.ok(firstLine.startsWith(STAMP_PREFIX), `expected stamp on ${entry.to}, got: ${firstLine}`);
  }

  const baseline = JSON.parse(readFileSync(path.join(root, "size-baseline.json"), "utf8"));
  assert.ok(baseline.files["server/storage.ts"] > 60);
  execFileSync(process.execPath, ["script/size-ratchet.mjs", "check", "--base", "main"], {
    cwd: root,
    encoding: "utf8",
    stdio: "pipe",
  });
});

test("L6 the vendored fixture typechecks with tsc and no outside package", (t) => {
  const root = fixtureRepo(t);
  const tsc = path.join(PACKAGE_NODE_MODULES, "typescript/bin/tsc");
  const result = spawnSync(process.execPath, [tsc, "-p", "tsconfig.json"], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("L7 git trims its output and throws on failure, and runMain sets the exit code", (t) => {
  const root = fixtureRepo(t);
  assert.equal(git(root, "rev-parse", "--abbrev-ref", "HEAD"), "step");
  assert.throws(() => git(root, "rev-parse", "--verify", "no-such-ref"), /failed/);

  const libUrl = new URL("../../templates/vendor/split/lib.mjs", import.meta.url).href;
  const run = (body) => spawnSync(process.execPath, ["--input-type=module", "-e", `import { runMain, SplitInputError } from ${JSON.stringify(libUrl)}; ${body}`], { encoding: "utf8" });
  const input = run('await runMain(() => { throw new SplitInputError("bad input"); });');
  assert.equal(input.status, 2);
  assert.match(input.stderr, /bad input/);
  const other = run('await runMain(async () => { throw new Error("broken"); });');
  assert.equal(other.status, 1);
  assert.match(other.stderr, /broken/);
  assert.equal(run("await runMain(() => 0);").status, 0);
  assert.equal(run("await runMain(async () => 3);").status, 3);
});

// The sha256 of the blob of server/storage.ts at HEAD: the hash that census, plan and step use.
function headSha(root) {
  return sha256(execFileSync("git", ["cat-file", "blob", "HEAD:server/storage.ts"], { cwd: root, encoding: "utf8" }));
}

function planOf(root) {
  const config = loadConfig(root);
  return plan(root, config, census(root, config));
}

function writeRepoFile(root, relative, text) {
  const target = path.join(root, relative);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, text);
}

function groupOf(result, option, name) {
  return result.options[option].groups.find((group) => group.name === name);
}

test("P2 census refuses the method that uses this and names the reason", (t) => {
  const root = fixtureRepo(t);
  const result = census(root, loadConfig(root));
  const byName = new Map(result.methods.map((method) => [method.name, method]));
  assert.deepEqual([...byName.keys()], [
    "listDrawingStrokes",
    "getDrawingStroke",
    "createDrawingStroke",
    "deleteDrawingStroke",
    "listDrawingComments",
    "createDrawingComment",
    "deleteDrawingComment",
    "refreshCachedStroke",
    "formatTag",
    "getStrokeLabel",
  ]);
  const label = byName.get("getStrokeLabel");
  assert.equal(label.refusal, "uses this");
  assert.deepEqual(label.thisMembers, ["getDrawingStroke", "formatTag"]);
  assert.equal(byName.get("formatTag").refusal, "private");
  for (const [name, method] of byName) {
    if (name !== "getStrokeLabel" && name !== "formatTag") assert.equal(method.refusal, null, name);
  }
});

test("P2b census names each other refusal reason", (t) => {
  const root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "split-census-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeRepoFile(root, "server/storage.ts", [
    "export class AppStorage {",
    "  async plain(): Promise<number> { return 1; }",
    "  async a(): Promise<number> { return super.valueOf(); }",
    "  async b(): Promise<number> { return arguments.length; }",
    "  get c(): number { return 1; }",
    "  set c(value: number) { void value; }",
    "  over(a: string): void;",
    "  over(a: number): void;",
    "  over(a: unknown): void { void a; }",
    "  static d(): number { return 1; }",
    "  protected async e(): Promise<number> { return 1; }",
    "  #f(): number { return 1; }",
    "}",
    "export const storage = new AppStorage();",
    "",
  ].join("\n"));
  git(root, "init", "-q");
  git(root, "add", "-A");
  git(root, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "-m", "base");
  const result = census(root, loadConfig(FIXTURE_DIR));
  const reasons = result.methods.map((method) => [method.name, method.refusal]);
  assert.deepEqual(reasons, [
    ["plain", null],
    ["a", "uses super"],
    ["b", "uses arguments"],
    ["c", "getter or setter"],
    ["c", "getter or setter"],
    ["over", "overload"],
    ["d", "modifier static"],
    ["e", "modifier protected"],
    ["#f", "private"],
  ]);
});

test("P3c census records the hash of the file and the facts of a method", (t) => {
  const root = fixtureRepo(t);
  const result = census(root, loadConfig(root));
  assert.equal(result.version, 1);
  assert.equal(result.file, "server/storage.ts");
  assert.equal(result.sourceSha256, headSha(root));
  const byName = new Map(result.methods.map((method) => [method.name, method]));
  assert.deepEqual(byName.get("getDrawingStroke"), {
    name: "getDrawingStroke",
    start: 59,
    end: 74,
    tables: [{ name: "drawingStrokes", count: 2 }],
    routeCalls: [{ file: "server/routes/strokes.ts", count: 1 }],
    thisMembers: [],
    helpers: [],
    refusal: null,
  });
  const list = byName.get("listDrawingStrokes");
  assert.equal(list.start, 40);
  assert.equal(list.end, 57);
  assert.deepEqual(list.helpers, ["withPageGuard"]);
  assert.deepEqual(byName.get("deleteDrawingStroke").tables, [{ name: "drawingStrokes", count: 4 }]);
  assert.deepEqual(byName.get("refreshCachedStroke").helpers, ["readThroughStorage"]);
  assert.deepEqual(byName.get("refreshCachedStroke").routeCalls, []);
});

test("P3 plan on the fixture equals the stored plan and follows the naming rules", (t) => {
  const root = fixtureRepo(t);
  const result = planOf(root);
  const expected = JSON.parse(readFileSync(EXPECTED_PLAN_FILE, "utf8"));
  // The hash depends on the bytes of the fixture file at HEAD, so the test adds it.
  expected.sourceSha256 = headSha(root);
  assert.deepEqual(result, expected);
  assert.equal(result.limit, 60);

  for (const option of ["T", "R"]) {
    const { groups, shared } = result.options[option];
    for (const group of groups) {
      assert.equal(group.object, `${camel(group.name)}Methods`);
      assert.equal(group.type, group.object[0].toUpperCase() + group.object.slice(1));
      assert.equal(group.target, `server/storage/${group.name}.ts`);
    }
    for (const entry of shared) {
      assert.equal(entry.target, `server/storage/shared/${kebab(entry.closure[0])}.ts`);
    }
  }
  for (const group of result.options.T.groups) {
    assert.ok(group.name.startsWith(kebab(group.key)), group.name);
  }
  assert.equal(result.options.T.shared[0].target, "server/storage/shared/with-page-guard.ts");
});

test("P3d a method with no table or route call goes to misc", (t) => {
  const root = fixtureRepo(t);
  const file = path.join(root, "server/storage.ts");
  writeFileSync(file, readFileSync(file, "utf8").replace("return readThroughStorage(id);", "return undefined;"));
  git(root, "commit", "-q", "-am", "drop the storage call");
  const result = planOf(root);
  for (const option of ["T", "R"]) {
    const misc = groupOf(result, option, "misc");
    assert.ok(misc, option);
    assert.deepEqual(misc.methods, ["refreshCachedStroke"]);
    assert.equal(misc.key, null);
    assert.equal(misc.object, "miscMethods");
    assert.equal(misc.type, "MiscMethods");
    assert.equal(misc.target, "server/storage/misc.ts");
    assert.equal(misc.lines, 7);
    assert.ok(!result.options[option].refused.some((entry) => entry.method === "refreshCachedStroke"));
  }
});

test("P3b option R names a group by the route file stem and ignores a route test file", (t) => {
  const root = fixtureRepo(t);
  const calls = Array.from({ length: 5 }, () => "storage.getDrawingStroke(1);").join("\n");
  writeRepoFile(root, "server/routes/comments.test.ts", `import { storage } from "../storage";\n${calls}\n`);
  writeRepoFile(root, "server/routes/comments.spec.ts", `import { storage } from "../storage";\n${calls}\n`);
  const config = loadConfig(root);
  const counted = census(root, config);
  const stroke = counted.methods.find((method) => method.name === "getDrawingStroke");
  assert.deepEqual(stroke.routeCalls, [{ file: "server/routes/strokes.ts", count: 1 }]);
  const result = plan(root, config, counted);
  const strokes = groupOf(result, "R", "strokes-a");
  assert.ok(strokes.methods.includes("getDrawingStroke"));
  assert.equal(strokes.key, "server/routes/strokes.ts");
  assert.equal(groupOf(result, "R", "comments").key, "server/routes/comments.ts");
});

test("P3e two route files with the same stem get the path after the fixed part of routeGlob", (t) => {
  const root = fixtureRepo(t);
  writeRepoFile(root, "server/routes/v2/comments.ts", [
    'import { storage } from "../../storage";',
    "export const a = () => storage.deleteDrawingComment(1);",
    "export const b = () => storage.deleteDrawingComment(2);",
    "",
  ].join("\n"));
  const result = planOf(root);
  const names = result.options.R.groups.map((group) => group.name);
  assert.deepEqual(names, ["strokes-a", "strokes-b", "comments", "v2-comments"]);
  assert.deepEqual(groupOf(result, "R", "v2-comments").methods, ["deleteDrawingComment"]);
  assert.deepEqual(groupOf(result, "R", "comments").methods, ["listDrawingComments", "createDrawingComment"]);
  assert.equal(groupOf(result, "R", "v2-comments").object, "v2CommentsMethods");
});

test("P4 a large group comes as parts and a group that reaches a stop name is not offered", (t) => {
  const root = fixtureRepo(t);
  const result = planOf(root);
  for (const option of ["T", "R"]) {
    const { groups, refused } = result.options[option];
    const parts = groups.filter((group) => group.methods.some((method) => method.endsWith("DrawingStroke") || method === "listDrawingStrokes"));
    assert.equal(parts.length, 2, option);
    assert.ok(parts[0].name.endsWith("-a"));
    assert.ok(parts[1].name.endsWith("-b"));
    assert.equal(parts[0].name.slice(0, -2), parts[1].name.slice(0, -2));
    assert.deepEqual(
      parts.flatMap((group) => group.methods),
      ["listDrawingStrokes", "getDrawingStroke", "createDrawingStroke", "deleteDrawingStroke"],
    );
    for (const group of groups) assert.ok(group.lines <= result.limit, `${group.name} has ${group.lines} lines`);
    assert.ok(groups.every((group) => !group.methods.includes("refreshCachedStroke")));
    assert.ok(groups.every((group) => group.name !== "misc"));
    assert.deepEqual(refused.find((entry) => entry.method === "refreshCachedStroke"), {
      method: "refreshCachedStroke",
      reason: "closure reaches storage",
    });
  }
});

test("P3f plan reads the limit at HEAD and refuses a stale census", (t) => {
  const root = fixtureRepo(t);
  const config = loadConfig(root);
  const counted = census(root, config);
  const baseline = JSON.parse(readFileSync(path.join(root, "size-baseline.json"), "utf8"));
  writeFileSync(path.join(root, "size-baseline.json"), JSON.stringify({ ...baseline, limit: 5 }));
  assert.equal(plan(root, config, counted).limit, 60);

  const file = path.join(root, "server/storage.ts");
  appendFileSync(file, "// changed\n");
  assert.throws(
    () => plan(root, config, counted),
    (error) => error instanceof SplitInputError && /census/.test(error.message),
  );
  assert.throws(
    () => plan(root, config, { ...counted, version: 2 }),
    (error) => error instanceof SplitInputError && /version/.test(error.message),
  );
});

test("P3g the census and plan scripts write .split files and print one table for each option", (t) => {
  const root = fixtureRepo(t);
  const run = (script) => spawnSync(process.execPath, [script], { cwd: root, encoding: "utf8" });
  const first = run("script/split/census.mjs");
  assert.equal(first.status, 0, first.stderr);
  const written = JSON.parse(readFileSync(path.join(root, ".split/split-census.json"), "utf8"));
  assert.equal(written.sourceSha256, headSha(root));
  const second = run("script/split/plan.mjs");
  assert.equal(second.status, 0, second.stderr);
  const saved = JSON.parse(readFileSync(path.join(root, ".split/split-plan.json"), "utf8"));
  assert.deepEqual(saved, planOf(root));
  assert.match(second.stdout, /Option T/);
  assert.match(second.stdout, /Option R/);
  assert.match(second.stdout, /drawing-strokes-a/);
  assert.match(second.stdout, /closure reaches storage/);
  assert.equal(second.stdout, formatPlan(saved) + "\n");
  assert.equal(git(root, "status", "--porcelain"), "");

  rmSync(path.join(root, ".split/split-census.json"));
  const missing = run("script/split/plan.mjs");
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /split:census/);
});

test("P3h census and plan use the instance name of the file, not a fixed name", (t) => {
  const root = fixtureRepo(t);
  const rename = (relative, edits) => {
    const target = path.join(root, relative);
    let text = readFileSync(target, "utf8");
    for (const [from, to] of edits) text = text.replaceAll(from, to);
    writeFileSync(target, text);
  };
  rename("server/storage.ts", [["storage.getDrawingStroke(", "vault.getDrawingStroke("], ["export const storage =", "export const vault ="]]);
  for (const route of ["strokes", "comments"]) {
    rename(`server/routes/${route}.ts`, [["{ storage }", "{ vault }"], ["storage.", "vault."]]);
  }
  const raw = JSON.parse(readFileSync(path.join(root, "split.config.json"), "utf8"));
  raw.stop = ["AppStorage", "IAppStorage", "vault"];
  writeFileSync(path.join(root, "split.config.json"), JSON.stringify(raw, null, 2));
  git(root, "commit", "-q", "-am", "rename the instance");

  const config = loadConfig(root);
  const counted = census(root, config);
  const stroke = counted.methods.find((method) => method.name === "getDrawingStroke");
  assert.deepEqual(stroke.routeCalls, [{ file: "server/routes/strokes.ts", count: 1 }]);
  const result = plan(root, config, counted);
  assert.deepEqual(groupOf(result, "R", "strokes-a").methods, ["listDrawingStrokes", "getDrawingStroke", "createDrawingStroke"]);
  assert.deepEqual(groupOf(result, "R", "comments").methods, ["listDrawingComments", "createDrawingComment", "deleteDrawingComment"]);
  assert.deepEqual(result.options.R.refused[0], { method: "refreshCachedStroke", reason: "closure reaches vault" });
});

function writePlan(root) {
  for (const script of ["census", "plan"]) {
    const run = spawnSync(process.execPath, ["script/split/" + script + ".mjs"], { cwd: root, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
  }
}

function runStep(root, args) {
  return spawnSync(process.execPath, ["script/split/step.mjs", ...args], { cwd: root, encoding: "utf8" });
}

function typecheck(root) {
  const tsc = path.join(PACKAGE_NODE_MODULES, "typescript/bin/tsc");
  const run = spawnSync(process.execPath, [tsc, "--noEmit", "-p", root], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stdout + run.stderr);
}

function fillMessage(template, values) {
  return template.replace(/\{(group|spec|issue)\}/g, (_, key) => values[key]);
}

function commitSubjects(root) {
  return git(root, "log", "--format=%s", "main..HEAD").split("\n").filter(Boolean).reverse();
}

test("P5 a step on the first table group makes two commits and keeps the size baseline true", (t) => {
  const root = fixtureRepo(t);
  writePlan(root);
  const run = runStep(root, ["T", "drawing-strokes-a", "--issue", "1", "--base", "main"]);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(git(root, "rev-list", "--count", "main..HEAD"), "2");
  assert.equal(git(root, "status", "--porcelain"), "");

  const changed = git(root, "show", "--name-only", "--format=", "HEAD").split("\n").sort();
  assert.deepEqual(changed, [
    "server/storage.ts",
    "server/storage/drawing-strokes-a.ts",
    "server/storage/shared/with-page-guard.ts",
    "size-baseline.json",
    "split-steps/0001-drawing-strokes-a.json",
  ]);
  assert.deepEqual(git(root, "show", "--name-only", "--format=", "HEAD~1").split("\n"), ["server/storage.ts"]);

  // The committed baseline equals what the size script writes now.
  const committed = readFileSync(path.join(root, "size-baseline.json"), "utf8");
  execFileSync(process.execPath, ["script/size-ratchet.mjs", "baseline", "--base", "main"], { cwd: root, stdio: "pipe" });
  assert.equal(readFileSync(path.join(root, "size-baseline.json"), "utf8"), committed);
  assert.equal(git(root, "status", "--porcelain"), "");
  const check = spawnSync(process.execPath, ["script/size-ratchet.mjs", "check", "--base", "main"], { cwd: root, encoding: "utf8" });
  assert.equal(check.status, 0, check.stdout + check.stderr);

  const spec = JSON.parse(readFileSync(path.join(root, "split-steps/0001-drawing-strokes-a.json"), "utf8"));
  assert.deepEqual(spec, {
    option: "T",
    group: "drawing-strokes-a",
    objects: { drawingStrokesAMethods: "server/storage/drawing-strokes-a.ts" },
    movedTop: {
      withPageGuard: "server/storage/shared/with-page-guard.ts",
      assertValidPage: "server/storage/shared/with-page-guard.ts",
    },
    methods: {
      listDrawingStrokes: "drawingStrokesAMethods",
      getDrawingStroke: "drawingStrokesAMethods",
      createDrawingStroke: "drawingStrokesAMethods",
    },
  });
  assert.equal(run.stdout.split("\n")[0], "split-steps/0001-drawing-strokes-a.json");

  const moved = readFileSync(path.join(root, "server/storage/drawing-strokes-a.ts"), "utf8");
  assert.match(moved, /^import \{ withPageGuard \} from "\.\/shared\/with-page-guard";/m);
  assert.match(moved, /^export const drawingStrokesAMethods = \{/m);
  const shared = readFileSync(path.join(root, "server/storage/shared/with-page-guard.ts"), "utf8");
  assert.match(shared, /^export function withPageGuard</m);
  assert.match(shared, /^export function assertValidPage\(/m);
  typecheck(root);
});

test("P5c the step function returns the spec path and the two commit hashes", (t) => {
  const root = fixtureRepo(t);
  writePlan(root);
  const result = step(root, loadConfig(root), { option: "R", group: "comments", issue: 7, base: "main" });
  assert.equal(result.spec, "split-steps/0001-comments.json");
  assert.deepEqual(result.commits, [git(root, "rev-parse", "HEAD~1"), git(root, "rev-parse", "HEAD")]);
});

test("P2d a method that uses this stays in the class after every step", (t) => {
  const root = fixtureRepo(t);
  writePlan(root);
  assert.equal(runStep(root, ["T", "drawing-strokes-a", "--issue", "1", "--base", "main"]).status, 0);
  writePlan(root);
  assert.equal(runStep(root, ["T", "drawing-comments", "--issue", "2", "--base", "main"]).status, 0);
  assert.ok(existsSync(path.join(root, "server/storage/drawing-comments.ts")));
  const text = readFileSync(path.join(root, "server/storage.ts"), "utf8");
  assert.match(text, /async getStrokeLabel\(id: number\)/);
  assert.match(text, /this\.getDrawingStroke\(id\)/);
  assert.match(text, /private formatTag\(/);
  assert.ok(!text.includes("drawingStrokesAMethods = {"));
  typecheck(root);
});

test("P2c the step refuses a method that uses this, names it, and changes no file", (t) => {
  const root = fixtureRepo(t);
  writePlan(root);
  const planFile = path.join(root, ".split/split-plan.json");
  const data = JSON.parse(readFileSync(planFile, "utf8"));
  data.options.T.groups.find((group) => group.name === "drawing-strokes-b").methods.push("getStrokeLabel");
  writeFileSync(planFile, JSON.stringify(data, null, 2));
  const before = git(root, "rev-parse", "HEAD");
  const run = runStep(root, ["T", "drawing-strokes-b", "--issue", "1", "--base", "main"]);
  assert.equal(run.status, 2);
  assert.match(run.stderr, /getStrokeLabel: uses this/);
  assert.equal(git(root, "rev-parse", "HEAD"), before);
  assert.equal(git(root, "status", "--porcelain"), "");
});

test("P5b a second step imports the shared helper and does not move it again", (t) => {
  const root = fixtureRepo(t);
  writePlan(root);
  assert.equal(runStep(root, ["T", "drawing-strokes-a", "--issue", "1", "--base", "main"]).status, 0);
  const sharedBefore = readFileSync(path.join(root, "server/storage/shared/with-page-guard.ts"), "utf8");
  writePlan(root);
  const run = runStep(root, ["T", "drawing-comments", "--issue", "1", "--base", "main"]);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(git(root, "rev-list", "--count", "main..HEAD"), "4");
  assert.equal(readFileSync(path.join(root, "server/storage/shared/with-page-guard.ts"), "utf8"), sharedBefore);
  assert.deepEqual(git(root, "show", "--name-only", "--format=", "HEAD").split("\n").sort(), [
    "server/storage.ts",
    "server/storage/drawing-comments.ts",
    "size-baseline.json",
    "split-steps/0002-drawing-comments.json",
  ]);
  const spec = JSON.parse(readFileSync(path.join(root, "split-steps/0002-drawing-comments.json"), "utf8"));
  assert.deepEqual(spec.movedTop, {});
  const comments = readFileSync(path.join(root, "server/storage/drawing-comments.ts"), "utf8");
  assert.match(comments, /^import \{ withPageGuard \} from "\.\/shared\/with-page-guard";/m);
  assert.ok(!comments.includes("function withPageGuard"));
  const source = readFileSync(path.join(root, "server/storage.ts"), "utf8");
  assert.ok(!source.includes("with-page-guard"), "storage.ts no longer needs the shared import");
  typecheck(root);
});

test("P5d a helper shared by two parts of one group moves to shared on the first step", (t) => {
  const root = fixtureRepo(t);
  writePlan(root);
  // Stroke parts a and b both use assertValidPage in this plan, so it stays in shared.
  const file = path.join(root, "server/storage.ts");
  writeFileSync(file, readFileSync(file, "utf8").replace("    if (id <= 0) {\n      return 0;\n    }\n    const existing", "    assertValidPage(id);\n    const existing"));
  git(root, "commit", "-q", "-am", "delete uses assertValidPage");
  writePlan(root);
  const planned = JSON.parse(readFileSync(path.join(root, ".split/split-plan.json"), "utf8"));
  const entry = planned.options.R.shared.find((item) => item.closure.includes("assertValidPage"));
  assert.ok(entry.groups.includes("strokes-a") && entry.groups.includes("strokes-b"));
  const run = runStep(root, ["R", "strokes-b", "--issue", "1", "--base", "main"]);
  assert.equal(run.status, 0, run.stderr);
  const spec = JSON.parse(readFileSync(path.join(root, "split-steps/0001-strokes-b.json"), "utf8"));
  for (const name of entry.closure) assert.equal(spec.movedTop[name], entry.target);
  assert.ok(existsSync(path.join(root, entry.target)));
  typecheck(root);
});

test("P7 the two commit messages come from the config with group, spec and issue filled in", (t) => {
  const root = fixtureRepo(t);
  writePlan(root);
  const config = loadConfig(root);
  const run = runStep(root, ["R", "comments", "--issue", "12", "--base", "main"]);
  assert.equal(run.status, 0, run.stderr);
  const values = { group: "comments", spec: "split-steps/0001-comments.json", issue: "12" };
  assert.deepEqual(commitSubjects(root), [
    fillMessage(config.commitMessages.rewrite, values),
    fillMessage(config.commitMessages.move, values),
  ]);
  assert.equal(commitSubjects(root)[0], "Rewrite comments methods in place (#12, split-steps/0001-comments.json)");
});

test("P7b the step exits 2 and leaves the tree clean for a missing issue, a stale plan, an unknown group or a dirty tree", (t) => {
  const root = fixtureRepo(t);
  writePlan(root);
  const head = git(root, "rev-parse", "HEAD");
  const expectRefusal = (args, pattern) => {
    const run = runStep(root, args);
    assert.equal(run.status, 2, run.stdout + run.stderr);
    assert.match(run.stderr, pattern);
    assert.equal(git(root, "status", "--porcelain"), "");
    assert.equal(git(root, "rev-parse", "HEAD"), head);
  };
  expectRefusal(["T", "drawing-strokes-a", "--base", "main"], /--issue/);
  expectRefusal(["T", "no-such-group", "--issue", "1", "--base", "main"], /no-such-group/);
  expectRefusal(["X", "drawing-strokes-a", "--issue", "1", "--base", "main"], /no such option/);
  expectRefusal(["T", "drawing-strokes-a", "--issue", "1"], /--base/);

  const file = path.join(root, "server/storage.ts");
  appendFileSync(file, "\n// a change after the plan\n");
  git(root, "commit", "-q", "-am", "change after the plan");
  const staleHead = git(root, "rev-parse", "HEAD");
  const stale = runStep(root, ["T", "drawing-strokes-a", "--issue", "1", "--base", "main"]);
  assert.equal(stale.status, 2);
  assert.match(stale.stderr, /stale/);
  assert.equal(git(root, "status", "--porcelain"), "");
  assert.equal(git(root, "rev-parse", "HEAD"), staleHead);

  writePlan(root);
  appendFileSync(file, "\n// an uncommitted change\n");
  const dirty = runStep(root, ["T", "drawing-strokes-a", "--issue", "1", "--base", "main"]);
  assert.equal(dirty.status, 2);
  assert.match(dirty.stderr, /not clean/);
  assert.equal(git(root, "rev-list", "--count", "main..HEAD"), "1");
});

test("P5f on a CRLF checkout with core.autocrlf=true the step does not call the plan stale", (t) => {
  const root = fixtureRepo(t);
  // Git for Windows sets core.autocrlf=true. The working tree then holds CRLF and the blob at HEAD holds LF.
  git(root, "config", "core.autocrlf", "true");
  const file = path.join(root, "server/storage.ts");
  rmSync(file);
  git(root, "checkout", "--", "server/storage.ts");
  assert.ok(readFileSync(file, "utf8").includes("\r\n"), "the checkout did not write CRLF");
  assert.equal(git(root, "status", "--porcelain"), "");
  writePlan(root);
  const run = runStep(root, ["T", "drawing-strokes-a", "--issue", "1", "--base", "main"]);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(git(root, "rev-list", "--count", "main..HEAD"), "2");
});

test("P9 the split templates build repository paths with forward slashes on every OS", (t) => {
  // path.relative and path.resolve use the OS separator. A specifier or a JSON path must not come from them.
  for (const name of ["lib", "census", "plan", "step", "verify"]) {
    const source = readFileSync(path.join(TEMPLATES_DIR, "split", name + ".mjs"), "utf8");
    assert.ok(!/path\.(relative|resolve|win32)\b/.test(source), name + ".mjs uses an OS path function");
  }
  const root = fixtureRepo(t);
  writePlan(root);
  assert.equal(runStep(root, ["T", "drawing-strokes-a", "--issue", "1", "--base", "main"]).status, 0);
  const written = [
    ".split/split-census.json",
    ".split/split-plan.json",
    "split-steps/0001-drawing-strokes-a.json",
    "server/storage.ts",
    "server/storage/drawing-strokes-a.ts",
    "server/storage/shared/with-page-guard.ts",
  ];
  for (const file of written) {
    const text = readFileSync(path.join(root, file), "utf8");
    assert.ok(!/(?:from|import) +["'][^"']*\\/.test(text) && !/"[^"]*[a-z]\\[a-z][^"]*"/i.test(text.replace(/\\[nrt"\\]/g, "")), file + " holds a backslash in a path");
  }
});

const SPEC_MANIFEST = {
  files: [
    { from: "lib.mjs", to: "script/split/lib.mjs" },
    { from: "census.mjs", to: "script/split/census.mjs" },
    { from: "plan.mjs", to: "script/split/plan.mjs" },
    { from: "step.mjs", to: "script/split/step.mjs" },
    { from: "verify.mjs", to: "script/split/verify.mjs" },
    // define-methods.ts moved to the split-class pack. Only class mode vendors it.
    { to: "split.config.json", repoOwned: true },
  ],
};
const PLANTED_DEFECTS_FILE = fileURLToPath(new URL("./planted-defects.json", import.meta.url));

test("M1 the split manifest equals the manifest of spec Task 4", () => {
  const manifest = JSON.parse(readFileSync(path.join(TEMPLATES_DIR, "split/manifest.json"), "utf8"));
  assert.deepEqual(manifest.files.filter((entry) => SPEC_MANIFEST.files.some((spec) => spec.to === entry.to)), SPEC_MANIFEST.files);
});

function runVerify(root, { full = true, args = ["--base", "main"] } = {}) {
  const env = { ...process.env };
  delete env.SPLIT_FULL_TESTS;
  if (full) env.SPLIT_FULL_TESTS = "1";
  const run = spawnSync(process.execPath, ["script/split/verify.mjs", ...args], { cwd: root, encoding: "utf8", env });
  return { status: run.status, stdout: run.stdout, failures: run.stderr.split("\n").filter(Boolean) };
}

function correctStep(t, group = "drawing-strokes-a") {
  const root = fixtureRepo(t);
  writePlan(root);
  const run = runStep(root, ["T", group, "--issue", "1", "--base", "main"]);
  assert.equal(run.status, 0, run.stderr);
  return root;
}

function worktrees(root) {
  return git(root, "worktree", "list", "--porcelain")
    .split(/\r?\n/)
    .filter((line) => line.startsWith("worktree "))
    .map((line) => "worktree " + canonicalPath(line.slice("worktree ".length)));
}

test("P1 a correct step passes C0 to C5 with no failure", (t) => {
  const root = correctStep(t);
  const result = runVerify(root);
  assert.deepEqual(result.failures, []);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^split:verify: split-steps\/0001-drawing-strokes-a\.json passes C0 to C5, C8 and the lockfile check \(/m);
});

test("P1b a second step passes when the merge base holds the glue of the first step", (t) => {
  const root = correctStep(t);
  // The first step is merged: main moves to the head of the step branch.
  git(root, "update-ref", "refs/heads/main", "HEAD");
  writePlan(root);
  const run = runStep(root, ["T", "drawing-comments", "--issue", "2", "--base", "main"]);
  assert.equal(run.status, 0, run.stderr);
  const source = readFileSync(path.join(root, "server/storage.ts"), "utf8");
  assert.equal(source.match(/^export interface AppStorage extends \w+ \{\}$/gm).length, 2);
  const result = runVerify(root);
  assert.deepEqual(result.failures, []);
  assert.equal(result.status, 0);
});

test("P6 verify gives the result of each row of the stepsDir table", (t) => {
  const none = fixtureRepo(t);
  const idle = runVerify(none, { full: false });
  assert.equal(idle.status, 0, idle.failures.join("\n"));
  assert.match(idle.stdout, /^split:verify: no new step spec$/m);
  assert.equal(worktrees(none).length, 1);

  const two = correctStep(t);
  writeRepoFile(two, "split-steps/0002-other.json", "{}\n");
  git(two, "add", "-A");
  git(two, "commit", "-q", "-m", "second spec");
  const twoRun = runVerify(two);
  assert.equal(twoRun.status, 1);
  assert.ok(twoRun.failures.some((line) => line.includes("split-steps/0001-drawing-strokes-a.json") && line.includes("split-steps/0002-other.json")), twoRun.failures.join("\n"));

  const merged = correctStep(t);
  git(merged, "update-ref", "refs/heads/main", "HEAD");
  const specFile = path.join(merged, "split-steps/0001-drawing-strokes-a.json");
  writeFileSync(specFile, readFileSync(specFile, "utf8").replace('"option": "T"', '"option": "R"'));
  git(merged, "commit", "-q", "-am", "edit a merged spec");
  const mergedRun = runVerify(merged);
  assert.equal(mergedRun.status, 1);
  assert.ok(mergedRun.failures.some((line) => line.includes("split-steps/0001-drawing-strokes-a.json")), mergedRun.failures.join("\n"));

  const step = correctStep(t);
  const partial = runVerify(step, { full: false });
  assert.equal(partial.status, 1);
  assert.ok(partial.failures.some((line) => line.includes("a step needs the full test suite")), partial.failures.join("\n"));

  writeRepoFile(step, "pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
  git(step, "add", "-A");
  git(step, "commit", "-q", "-m", "change the lock file");
  const locked = runVerify(step);
  assert.equal(locked.status, 1);
  assert.ok(locked.failures.some((line) => line.includes("pnpm-lock.yaml") && line.includes("missing")), locked.failures.join("\n"));

  assert.equal(runVerify(step, { args: [] }).status, 2);
  writeFileSync(path.join(step, "server/storage.ts"), "// not committed\n", { flag: "a" });
  const dirty = runVerify(step);
  assert.equal(dirty.status, 2);
  assert.ok(dirty.failures.some((line) => line.includes("the working tree has changes")), dirty.failures.join("\n"));
  git(step, "checkout", "--", "server/storage.ts");
  assert.equal(runVerify(step, { args: ["--base", "no-such-ref"] }).status, 2);
});

test("P6c a failing verify removes its base worktree", (t) => {
  const root = correctStep(t);
  const target = path.join(root, "server/storage.ts");
  writeFileSync(target, readFileSync(target, "utf8").replace("new AppStorage();", "new AppStorage() as AppStorage;"));
  git(root, "commit", "-q", "-am", "edit outside the moved code");
  const result = runVerify(root);
  assert.equal(result.status, 1);
  assert.ok(result.failures.some((line) => line.startsWith("C3")), result.failures.join("\n"));
  assert.deepEqual(worktrees(root), ["worktree " + canonicalPath(root)]);
});

test("P6d verify unlinks node_modules before it removes the base worktree", { skip: process.platform === "win32" && "the git wrapper is a shell script" }, (t) => {
  // On Windows, a remove that meets the junction can delete the files of the real node_modules. So the link goes first.
  const root = correctStep(t);
  const bin = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "split-git-wrap-")));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const log = path.join(bin, "remove.log");
  writeFileSync(path.join(bin, "git"), [
    "#!/bin/sh",
    'if [ "$1" = worktree ] && [ "$2" = remove ]; then',
    '  for last; do :; done',
    '  if [ -e "$last/node_modules" ] || [ -L "$last/node_modules" ]; then echo linked >> ' + JSON.stringify(log) + "; else echo unlinked >> " + JSON.stringify(log) + "; fi",
    "fi",
    "exec " + JSON.stringify(realGit) + ' "$@"',
    "",
  ].join("\n"), { mode: 0o755 });
  const env = { ...process.env, SPLIT_FULL_TESTS: "1", PATH: bin + path.delimiter + process.env.PATH };
  const run = spawnSync(process.execPath, ["script/split/verify.mjs", "--base", "main"], { cwd: root, encoding: "utf8", env });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(readFileSync(log, "utf8"), "unlinked\n");
  assert.equal(worktrees(root).length, 1);
  assert.ok(existsSync(path.join(root, "node_modules", "ts-morph")));
});

test("P8 the base tree reaches node_modules through a link to the root", async (t) => {
  const { verify } = await import("../../templates/vendor/split/verify.mjs");
  const root = correctStep(t);
  assert.equal(git(root, "ls-tree", "--name-only", "main", "node_modules"), "");
  const seen = [];
  const previous = process.env.SPLIT_FULL_TESTS;
  process.env.SPLIT_FULL_TESTS = "1";
  t.after(() => {
    if (previous === undefined) delete process.env.SPLIT_FULL_TESTS;
    else process.env.SPLIT_FULL_TESTS = previous;
  });
  const result = verify(root, loadConfig(root), {
    base: "main",
    say: () => {},
    onBaseTree: (baseRoot) => {
      const link = path.join(baseRoot, "node_modules");
      seen.push({ link: lstatSync(link).isSymbolicLink(), target: canonicalPath(link) });
    },
  });
  assert.deepEqual(result, { exitCode: 0, failures: [] });
  assert.deepEqual(seen, [{ link: true, target: canonicalPath(path.join(root, "node_modules")) }]);
  assert.equal(worktrees(root).length, 1);
});

const PLANTED_DEFECTS = JSON.parse(readFileSync(PLANTED_DEFECTS_FILE, "utf8")).filter((entry) => !entry.mode || entry.mode === "class");

test("D0 the planted defects are D1 to D15 and each names a check", () => {
  assert.deepEqual(
    PLANTED_DEFECTS.map((entry) => entry.id),
    ["D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9", "D10", "D11", "D12", "D13", "D14", "D15"],
  );
  for (const entry of PLANTED_DEFECTS) {
    assert.match(entry.expect, /^C[0-5]$/, entry.id);
    if (!entry.delete) assert.notEqual(entry.old, entry.new, entry.id);
  }
});

for (const entry of PLANTED_DEFECTS) {
  test(entry.id + " a planted defect in " + entry.file + " fails " + entry.expect, (t) => {
    const root = correctStep(t);
    const target = path.join(root, entry.file);
    if (entry.delete) {
      assert.ok(existsSync(target), entry.id + ": file must exist before delete: " + entry.file);
      rmSync(target);
    } else {
      const text = readFileSync(target, "utf8");
      // A stale defect must not pass in silence: its old text occurs exactly once after a correct step.
      assert.equal(text.split(entry.old).length - 1, 1, entry.id + ": old text must occur exactly once in " + entry.file);
      writeFileSync(target, text.replace(entry.old, () => entry.new));
    }
    if (entry.add) writeRepoFile(root, entry.add.file, entry.add.text);
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "plant " + entry.id);
    const result = runVerify(root);
    assert.equal(result.status, 1, entry.id + " passed verify");
    assert.ok(result.failures.some((line) => line.startsWith(entry.expect + " ")), entry.id + ":\n" + result.failures.join("\n"));
    if (entry.id === "D15") {
      assert.ok(!result.failures.some((line) => line.startsWith("C0 ")), entry.id + " must not fail C0:\n" + result.failures.join("\n"));
    }
    assert.equal(worktrees(root).length, 1);
  });
}

test("P5e a side-effect import of the file stays where it is after a step", (t) => {
  const root = fixtureRepo(t);
  // Put the import in the base commit, so the base and HEAD both hold it.
  git(root, "checkout", "-q", "main");
  const file = path.join(root, "server/storage.ts");
  const marker = '} from "../shared/schema";\n';
  const before = readFileSync(file, "utf8");
  assert.ok(before.includes(marker));
  writeFileSync(file, before.replace(marker, marker + 'import "./db";\n'));
  execFileSync(process.execPath, ["script/size-ratchet.mjs", "baseline", "--base", "main"], { cwd: root, stdio: "pipe" });
  git(root, "add", "-A");
  git(root, "commit", "-q", "--amend", "--no-edit");
  git(root, "checkout", "-q", "-B", "step", "main");

  writePlan(root);
  const run = runStep(root, ["T", "drawing-strokes-a", "--issue", "1", "--base", "main"]);
  assert.equal(run.status, 0, run.stderr);
  const after = readFileSync(file, "utf8");
  assert.equal(after.match(/^import "\.\/db";$/gm)?.length, 1);
  const result = runVerify(root);
  assert.deepEqual(result.failures, []);
  assert.equal(result.status, 0);
  typecheck(root);
});

test("P10 a failure after commit R rolls back to the start HEAD and deletes only the files the step created", (t) => {
  // Case 1: failure before git add (size baseline fails on an unknown base ref).
  const root = fixtureRepo(t);
  writePlan(root);
  const startHead = git(root, "rev-parse", "HEAD");
  const keepIgnored = path.join(root, ".split/keep.txt");
  writeFileSync(keepIgnored, "keep\n");

  const badBase = runStep(root, ["T", "drawing-strokes-a", "--issue", "1", "--base", "no-such-ref"]);
  assert.notEqual(badBase.status, 0);
  assert.equal(git(root, "rev-parse", "HEAD"), startHead);
  assert.equal(git(root, "status", "--porcelain"), "");
  assert.ok(!existsSync(path.join(root, "server/storage/drawing-strokes-a.ts")));
  assert.ok(!existsSync(path.join(root, "server/storage/shared/with-page-guard.ts")));
  assert.ok(!existsSync(path.join(root, "split-steps/0001-drawing-strokes-a.json")));
  assert.equal(readFileSync(keepIgnored, "utf8"), "keep\n");

  // Case 2: failure after git add (a pre-commit hook rejects commit P).
  if (process.platform !== "win32") {
    const hook = path.join(root, ".git/hooks/pre-commit");
    writeFileSync(
      hook,
      [
        "#!/bin/sh",
        'if git diff --cached --name-only | grep -q "^split-steps/"; then',
        '  echo "reject commit P" >&2',
        "  exit 1",
        "fi",
        "exit 0",
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    const rejected = runStep(root, ["T", "drawing-strokes-a", "--issue", "1", "--base", "main"]);
    assert.notEqual(rejected.status, 0);
    assert.equal(git(root, "rev-parse", "HEAD"), startHead);
    assert.equal(git(root, "status", "--porcelain"), "");
    assert.ok(!existsSync(path.join(root, "server/storage/drawing-strokes-a.ts")));
    assert.ok(!existsSync(path.join(root, "server/storage/shared/with-page-guard.ts")));
    assert.ok(!existsSync(path.join(root, "split-steps/0001-drawing-strokes-a.json")));
    assert.equal(readFileSync(keepIgnored, "utf8"), "keep\n");
  }
});

test("P11 every step failure starts with a check prefix on its first output line", (t) => {
  const witness = /^[\w:.-]+: \S/;
  const assertWitness = (run, label) => {
    assert.notEqual(run.status, 0, label + " exited 0");
    const lines = run.stderr.split("\n").filter(Boolean);
    assert.ok(lines.length > 0, label + " printed no error");
    assert.match(lines[0], witness, label + ": " + lines[0]);
    for (const line of lines) assert.match(line, witness, label + ": " + line);
  };

  const root = fixtureRepo(t);
  writePlan(root);

  assertWitness(runStep(root, ["T", "no-such-group", "--issue", "1", "--base", "main"]), "unknown group");
  assertWitness(runStep(root, ["X", "drawing-strokes-a", "--issue", "1", "--base", "main"]), "unknown option");
  assertWitness(runStep(root, ["T", "drawing-strokes-a", "--base", "main"]), "missing issue");
  assertWitness(runStep(root, ["T", "drawing-strokes-a", "--issue", "1"]), "missing base");

  // Refused method (uses this).
  const planFile = path.join(root, ".split/split-plan.json");
  const originalPlan = readFileSync(planFile, "utf8");
  const badPlan = JSON.parse(originalPlan);
  badPlan.options.T.groups.find((group) => group.name === "drawing-strokes-b").methods.push("getStrokeLabel");
  writeFileSync(planFile, JSON.stringify(badPlan, null, 2));
  assertWitness(runStep(root, ["T", "drawing-strokes-b", "--issue", "1", "--base", "main"]), "refused method");
  writeFileSync(planFile, originalPlan);

  // Dirty working tree.
  const file = path.join(root, "server/storage.ts");
  appendFileSync(file, "\n// dirty\n");
  assertWitness(runStep(root, ["T", "drawing-strokes-a", "--issue", "1", "--base", "main"]), "dirty tree");

  // Stale plan.
  git(root, "commit", "-q", "-am", "make plan stale");
  assertWitness(runStep(root, ["T", "drawing-strokes-a", "--issue", "1", "--base", "main"]), "stale plan");
});

test("P12 a declaration-level type-only import stays type-only in the target file", (t) => {
  const root = fixtureRepo(t);
  git(root, "checkout", "-q", "main");
  const file = path.join(root, "server/storage.ts");
  const before = readFileSync(file, "utf8");
  const updated = before
    .replace('import { eq } from "./conditions";\n', 'import { eq } from "./conditions";\nimport type { Condition } from "./conditions";\n')
    .replace(
      "return db.remove(drawingComments, eq(drawingComments.id, id));",
      "const where: Condition = eq(drawingComments.id, id);\n    return db.remove(drawingComments, where);",
    );
  assert.notEqual(updated, before);
  writeFileSync(file, updated);
  execFileSync(process.execPath, ["script/size-ratchet.mjs", "baseline", "--base", "main"], { cwd: root, stdio: "pipe" });
  git(root, "add", "-A");
  git(root, "commit", "-q", "--amend", "--no-edit");
  git(root, "checkout", "-q", "-B", "step", "main");

  writePlan(root);
  const run = runStep(root, ["T", "drawing-comments", "--issue", "1", "--base", "main"]);
  assert.equal(run.status, 0, run.stderr);

  const target = readFileSync(path.join(root, "server/storage/drawing-comments.ts"), "utf8");
  assert.match(target, /^import type \{ Condition \} from "\.\.\/conditions";$/m);
  assert.match(target, /^import \{ eq \} from "\.\.\/conditions";$/m);
  assert.ok(!/import \{[^}]*\btype Condition\b/.test(target), "target must not downgrade import type to inline type");
  const source = readFileSync(file, "utf8");
  assert.ok(!source.includes("Condition"), "unused type-only import should leave the source file");
  const verified = runVerify(root);
  assert.deepEqual(verified.failures, []);
  assert.equal(verified.status, 0);
  typecheck(root);
});

test("P13 unused default and namespace imports are removed from the source file after a step", (t) => {
  const root = fixtureRepo(t);
  git(root, "checkout", "-q", "main");
  writeRepoFile(root, "server/default-helper.ts", "export default function cleanBody(body: string): string {\n  return body.trim();\n}\n");
  writeRepoFile(root, "server/ns-helper.ts", "export function isPositiveId(id: number): boolean {\n  return id > 0;\n}\n");
  const file = path.join(root, "server/storage.ts");
  const before = readFileSync(file, "utf8");
  const updated = before
    .replace(
      'import { eq } from "./conditions";\n',
      'import { eq } from "./conditions";\nimport cleanBody from "./default-helper";\nimport * as nsHelper from "./ns-helper";\n',
    )
    .replace("const body = input.body.trim();", "const body = cleanBody(input.body);")
    .replace("if (id <= 0) {\n      return 0;\n    }\n    return db.remove(drawingComments", "if (!nsHelper.isPositiveId(id)) {\n      return 0;\n    }\n    return db.remove(drawingComments");
  assert.ok(updated.includes("cleanBody(input.body)"));
  assert.ok(updated.includes("nsHelper.isPositiveId(id)"));
  writeFileSync(file, updated);
  execFileSync(process.execPath, ["script/size-ratchet.mjs", "baseline", "--base", "main"], { cwd: root, stdio: "pipe" });
  git(root, "add", "-A");
  git(root, "commit", "-q", "--amend", "--no-edit");
  git(root, "checkout", "-q", "-B", "step", "main");

  writePlan(root);
  const run = runStep(root, ["T", "drawing-comments", "--issue", "1", "--base", "main"]);
  assert.equal(run.status, 0, run.stderr);

  const source = readFileSync(file, "utf8");
  assert.ok(!source.includes("default-helper"), "default import stayed in source file:\n" + source);
  assert.ok(!source.includes("ns-helper"), "namespace import stayed in source file:\n" + source);
  const target = readFileSync(path.join(root, "server/storage/drawing-comments.ts"), "utf8");
  assert.match(target, /^import cleanBody from "\.\.\/default-helper";$/m);
  assert.match(target, /^import \* as nsHelper from "\.\.\/ns-helper";$/m);
  const verified = runVerify(root);
  assert.deepEqual(verified.failures, []);
  assert.equal(verified.status, 0);
  typecheck(root);
});

test("V20 deleting the source file fails C0 with a witness instead of throwing in ts-morph", (t) => {
  const root = correctStep(t);
  rmSync(path.join(root, "server/storage.ts"));
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "delete source file");
  const result = runVerify(root);
  assert.equal(result.status, 1, result.failures.join("\n"));
  assert.ok(
    result.failures.some((line) => line.startsWith("C0 scope: server/storage.ts (D):")),
    result.failures.join("\n"),
  );
  assert.equal(worktrees(root).length, 1);
});

test("V21 an unexpected error such as a missing tsconfig.json exits 2 with the split:verify prefix", async (t) => {
  const root = correctStep(t);
  rmSync(path.join(root, "tsconfig.json"));
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "remove tsconfig");
  const result = runVerify(root);
  assert.equal(result.status, 2, result.failures.join("\n"));
  assert.ok(result.failures.length > 0);
  for (const line of result.failures) {
    assert.ok(line.startsWith("split:verify: "), line);
  }
  assert.equal(worktrees(root).length, 1);

  const { verify } = await import("../../templates/vendor/split/verify.mjs");
  const previous = process.env.SPLIT_FULL_TESTS;
  process.env.SPLIT_FULL_TESTS = "1";
  t.after(() => {
    if (previous === undefined) delete process.env.SPLIT_FULL_TESTS;
    else process.env.SPLIT_FULL_TESTS = previous;
  });
  const direct = verify(root, loadConfig(root), { base: "main", say: () => {} });
  assert.equal(direct.exitCode, 2);
  assert.ok(direct.failures.length > 0);
  for (const line of direct.failures) {
    assert.ok(line.startsWith("split:verify: "), line);
  }
});

test("V22 C1 fails when a moved method is also a key in another methods object in targetDir or file", (t) => {
  // Case 1: an earlier step's methods object in targetDir holds a key moved by step 2.
  const root = correctStep(t);
  const earlierPath = path.join(root, "server/storage/drawing-strokes-a.ts");
  const earlierText = readFileSync(earlierPath, "utf8");
  const marker = "\n};\n";
  assert.ok(earlierText.includes(marker));
  writeFileSync(
    earlierPath,
    earlierText.replace(marker, "\n  async deleteDrawingComment(id: number): Promise<number> {\n    return id;\n  },\n};\n"),
  );
  execFileSync(process.execPath, ["script/size-ratchet.mjs", "baseline", "--base", "main"], { cwd: root, stdio: "pipe" });
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "earlier object holds duplicate key");
  git(root, "update-ref", "refs/heads/main", "HEAD");

  writePlan(root);
  const run = runStep(root, ["T", "drawing-comments", "--issue", "2", "--base", "main"]);
  assert.equal(run.status, 0, run.stderr);
  const result = runVerify(root);
  assert.equal(result.status, 1, result.failures.join("\n"));
  assert.ok(
    result.failures.some(
      (line) => line.startsWith("C1 member:") && line.includes("deleteDrawingComment") && line.includes("drawingStrokesAMethods"),
    ),
    result.failures.join("\n"),
  );

  // Case 2: a methods object in config.file holds a key moved by the step.
  const root2 = correctStep(t);
  const storagePath = path.join(root2, "server/storage.ts");
  appendFileSync(
    storagePath,
    "\nconst localMethods = {\n  async getDrawingStroke() {\n    return undefined;\n  },\n};\ndefineStorageMethods(AppStorage, localMethods);\n",
  );
  git(root2, "commit", "-q", "-am", "add local methods object with duplicate key");
  const result2 = runVerify(root2);
  assert.equal(result2.status, 1, result2.failures.join("\n"));
  assert.ok(
    result2.failures.some(
      (line) => line.startsWith("C1 member:") && line.includes("getDrawingStroke") && line.includes("localMethods"),
    ),
    result2.failures.join("\n"),
  );
});

test("V23 a non-json file added under stepsDir fails C0 as not a step spec", (t) => {
  // Case 1: added alongside a real step spec.
  const withStep = correctStep(t);
  writeRepoFile(withStep, "split-steps/README.md", "# Split steps\n");
  git(withStep, "add", "-A");
  git(withStep, "commit", "-q", "-m", "add README in stepsDir");
  const res1 = runVerify(withStep);
  assert.equal(res1.status, 1, res1.failures.join("\n"));
  assert.ok(
    res1.failures.some((line) => line.startsWith("C0 scope: split-steps/README.md (A):") && line.includes("not a step spec")),
    res1.failures.join("\n"),
  );
  assert.ok(!res1.failures.some((line) => line.includes("these specs are new")), res1.failures.join("\n"));

  // Case 2: added alone with no json step spec.
  const alone = fixtureRepo(t);
  writeRepoFile(alone, "split-steps/README.md", "# Split steps\n");
  git(alone, "add", "-A");
  git(alone, "commit", "-q", "-m", "add README only in stepsDir");
  const res2 = runVerify(alone, { full: false });
  assert.equal(res2.status, 1, res2.failures.join("\n"));
  assert.ok(
    res2.failures.some((line) => line.startsWith("C0 scope: split-steps/README.md (A):") && line.includes("not a step spec")),
    res2.failures.join("\n"),
  );
});

test("V24 base-worktree cleanup keeps the first error when unlinking node_modules fails", async (t) => {
  const { verify, withBaseTree } = await import("../../templates/vendor/split/verify.mjs");
  const root = correctStep(t);
  const mergeBase = git(root, "merge-base", "main", "HEAD");
  const cleanupPaths = [];
  t.after(() => {
    for (const linkPath of cleanupPaths) {
      if (lstatSync(linkPath, { throwIfNoEntry: false })?.isSymbolicLink()) rmSync(linkPath, { force: true });
      const dir = path.dirname(linkPath);
      rmSync(dir, { recursive: true, force: true });
    }
    try {
      git(root, "worktree", "prune");
    } catch {
      // Ignore prune failure if root is already cleaned.
    }
  });

  // Case 1: primary error in flight stays thrown, cleanup error is attached.
  const firstError = new Error("primary check crash");
  const cleanupError = new Error("EPERM: unlink junction failed");
  let caught;
  try {
    withBaseTree(
      root,
      mergeBase,
      () => {
        throw firstError;
      },
      {
        unlink: (linkPath) => {
          cleanupPaths.push(linkPath);
          throw cleanupError;
        },
      },
    );
  } catch (error) {
    caught = error;
  }
  assert.equal(caught, firstError);
  assert.equal(caught.cleanupError, cleanupError);

  // Case 2: through verify(), both errors are reported with the split:verify prefix and exit 2.
  const previous = process.env.SPLIT_FULL_TESTS;
  process.env.SPLIT_FULL_TESTS = "1";
  t.after(() => {
    if (previous === undefined) delete process.env.SPLIT_FULL_TESTS;
    else process.env.SPLIT_FULL_TESTS = previous;
  });
  const result = verify(root, loadConfig(root), {
    base: "main",
    say: () => {},
    onBaseTree: () => {
      throw new Error("boom during verify");
    },
    unlink: (linkPath) => {
      cleanupPaths.push(linkPath);
      throw new Error("unlink blew up");
    },
  });
  assert.equal(result.exitCode, 2);
  assert.equal(result.failures[0], "split:verify: boom during verify");
  assert.ok(result.failures.some((line) => line.startsWith("split:verify: ") && line.includes("unlink blew up")), result.failures.join("\n"));

  // Case 3: with no primary error, cleanup error is still thrown.
  assert.throws(
    () =>
      withBaseTree(root, mergeBase, () => "ok", {
        unlink: (linkPath) => {
          cleanupPaths.push(linkPath);
          throw new Error("standalone unlink failure");
        },
      }),
    /standalone unlink failure/,
  );
});

test("V25 plan reads size-baseline.json relative to the repository top when root is a subdirectory", (t) => {
  const repoRoot = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "split-subdir-")));
  t.after(() => rmSync(repoRoot, { recursive: true, force: true }));
  const subRoot = path.join(repoRoot, "apps/web");
  cpSync(FIXTURE_DIR, subRoot, { recursive: true });
  const vendorOut = [];
  const status = runVendor(["split", "size"], {
    cwd: subRoot,
    templatesDir: TEMPLATES_DIR,
    say: (line) => vendorOut.push(line),
  });
  assert.equal(status, 0, vendorOut.join("\n"));
  git(repoRoot, "init", "-q", "-b", "main");
  git(repoRoot, "config", "user.name", "Test");
  git(repoRoot, "config", "user.email", "test@example.com");
  appendFileSync(path.join(repoRoot, ".git/info/exclude"), "apps/web/node_modules\n");
  symlinkSync(PACKAGE_NODE_MODULES, path.join(subRoot, "node_modules"), "junction");
  git(repoRoot, "add", "-A");
  git(repoRoot, "commit", "-q", "-m", "base in subdir");

  const config = loadConfig(subRoot);
  const counted = census(subRoot, config);
  const planned = plan(subRoot, config, counted);
  assert.equal(planned.limit, 60);

  const runCensus = spawnSync(process.execPath, ["script/split/census.mjs"], { cwd: subRoot, encoding: "utf8" });
  assert.equal(runCensus.status, 0, runCensus.stderr);
  const runPlan = spawnSync(process.execPath, ["script/split/plan.mjs"], { cwd: subRoot, encoding: "utf8" });
  assert.equal(runPlan.status, 0, runPlan.stderr);
  assert.match(runPlan.stdout, /Option T \(limit 60 lines\)/);
});

test("V26 a route stem with non-identifier characters such as comments.v2 derives a valid JS identifier", (t) => {
  const root = fixtureRepo(t);
  git(root, "checkout", "-q", "main");
  rmSync(path.join(root, "server/routes/comments.ts"));
  writeRepoFile(root, "server/routes/comments.v2.ts", [
    'import { storage } from "../storage";',
    "export const list = () => storage.listDrawingComments(1, 1);",
    "export const create = () => storage.createDrawingComment({ drawingId: 1, page: 1, author: 'a', body: 'hi' });",
    "",
  ].join("\n"));
  writeRepoFile(root, "server/routes/2fa.ts", [
    'import { storage } from "../storage";',
    "export const del = () => storage.deleteDrawingComment(1);",
    "",
  ].join("\n"));
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "use dotted and digit route stems");
  git(root, "checkout", "-q", "-B", "step", "main");

  const planned = planOf(root);
  const dotted = groupOf(planned, "R", "comments.v2");
  assert.ok(dotted, "expected group comments.v2");
  assert.equal(dotted.object, "commentsV2Methods");
  assert.equal(dotted.type, "CommentsV2Methods");
  assert.match(dotted.object, /^[a-zA-Z_$][a-zA-Z0-9_$]*$/);
  assert.match(dotted.type, /^[A-Z][a-zA-Z0-9_$]*$/);

  const digit = groupOf(planned, "R", "2fa");
  assert.ok(digit, "expected group 2fa");
  assert.equal(digit.object, "g2faMethods");
  assert.equal(digit.type, "G2faMethods");
  assert.match(digit.object, /^[a-zA-Z_$][a-zA-Z0-9_$]*$/);
  assert.match(digit.type, /^[A-Z][a-zA-Z0-9_$]*$/);

  writePlan(root);
  const stepped = runStep(root, ["R", "comments.v2", "--issue", "9", "--base", "main"]);
  assert.equal(stepped.status, 0, stepped.stderr);
  const verified = runVerify(root);
  assert.deepEqual(verified.failures, []);
  assert.equal(verified.status, 0);
  typecheck(root);
});

test("V27 a changed or deleted non-json file under stepsDir with no json spec fails C0 with a witness", (t) => {
  // Put a non-json file under stepsDir on main first.
  const root = fixtureRepo(t);
  git(root, "checkout", "-q", "main");
  writeRepoFile(root, "split-steps/README.md", "# Split steps\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "add README in stepsDir on main");
  git(root, "checkout", "-q", "-B", "step", "main");

  // Case 1: modified non-json file under stepsDir with no json spec.
  writeRepoFile(root, "split-steps/README.md", "# Split steps updated\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "modify README in stepsDir");
  const modRes = runVerify(root, { full: false });
  assert.equal(modRes.status, 1, modRes.failures.join("\n"));
  assert.ok(
    modRes.failures.some((line) => line.startsWith("C0 scope: split-steps/README.md (M):") && line.includes("not a step spec")),
    modRes.failures.join("\n"),
  );

  // Case 2: deleted non-json file under stepsDir with no json spec.
  git(root, "checkout", "-q", "-B", "step", "main");
  rmSync(path.join(root, "split-steps/README.md"));
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "delete README in stepsDir");
  const delRes = runVerify(root, { full: false });
  assert.equal(delRes.status, 1, delRes.failures.join("\n"));
  assert.ok(
    delRes.failures.some((line) => line.startsWith("C0 scope: split-steps/README.md (D):") && line.includes("not a step spec")),
    delRes.failures.join("\n"),
  );
});

test("V28 methodsObjectsIn finds keys in satisfies/as objects, .tsx files, and same-file spreads, and ignores external spreads", (t) => {
  const root = fixtureRepo(t);
  git(root, "checkout", "-q", "main");
  writeRepoFile(
    root,
    "server/storage/wrapped.ts",
    [
      "export const satMethods = {",
      "  async getDrawingStroke() {",
      "    return undefined;",
      "  },",
      "} satisfies Record<string, unknown>;",
      "",
      "export const castMethods = {",
      "  async getDrawingStroke() {",
      "    return undefined;",
      "  },",
      "} as const;",
      "",
      "const basePart = {",
      "  async getDrawingStroke() {",
      "    return undefined;",
      "  },",
      "};",
      "",
      "export const spreadMethods = {",
      "  ...basePart,",
      "};",
      "",
    ].join("\n"),
  );
  writeRepoFile(
    root,
    "server/storage/widget.tsx",
    [
      "export const marker = <span />;",
      "export const tsxMethods = {",
      "  async getDrawingStroke() {",
      "    return undefined;",
      "  },",
      "};",
      "",
    ].join("\n"),
  );
  execFileSync(process.execPath, ["script/size-ratchet.mjs", "baseline", "--base", "main"], { cwd: root, stdio: "pipe" });
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "add wrapped, spread, and tsx methods objects on main");
  git(root, "checkout", "-q", "-B", "step", "main");

  writePlan(root);
  const run = runStep(root, ["T", "drawing-strokes-a", "--issue", "1", "--base", "main"]);
  assert.equal(run.status, 0, run.stderr);
  const res = runVerify(root);
  assert.equal(res.status, 1, res.failures.join("\n"));
  for (const name of ["satMethods", "castMethods", "spreadMethods", "tsxMethods"]) {
    assert.ok(
      res.failures.some((line) => line.startsWith("C1 member:") && line.includes("getDrawingStroke") && line.includes(name)),
      "missing C1 failure for " + name + ":\n" + res.failures.join("\n"),
    );
  }

  // Spread whose target is not an object literal in the same file is ignored cleanly.
  const root2 = fixtureRepo(t);
  git(root2, "checkout", "-q", "main");
  writeRepoFile(root2, "server/storage/ext-source.ts", "export const extObj = { async getDrawingStroke() { return undefined; } };\n");
  writeRepoFile(
    root2,
    "server/storage/ext-spread.ts",
    ['import { extObj } from "./ext-source";', "export const extSpreadMethods = { ...extObj };", ""].join("\n"),
  );
  execFileSync(process.execPath, ["script/size-ratchet.mjs", "baseline", "--base", "main"], { cwd: root2, stdio: "pipe" });
  git(root2, "add", "-A");
  git(root2, "commit", "-q", "-m", "add external spread on main");
  git(root2, "checkout", "-q", "-B", "step", "main");

  writePlan(root2);
  const run2 = runStep(root2, ["T", "drawing-strokes-a", "--issue", "1", "--base", "main"]);
  assert.equal(run2.status, 0, run2.stderr);
  const res2 = runVerify(root2);
  assert.deepEqual(res2.failures, []);
  assert.equal(res2.status, 0);
});

test("V29 plan throws SplitInputError when two groups map to the same object name", (t) => {
  const root = fixtureRepo(t);
  git(root, "checkout", "-q", "main");
  rmSync(path.join(root, "server/routes/comments.ts"));
  writeRepoFile(root, "server/routes/comments.v2.ts", [
    'import { storage } from "../storage";',
    "export const list = () => storage.listDrawingComments(1, 1);",
    "",
  ].join("\n"));
  writeRepoFile(root, "server/routes/comments-v2.ts", [
    'import { storage } from "../storage";',
    "export const del = () => storage.deleteDrawingComment(1);",
    "",
  ].join("\n"));
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "add colliding route group names");
  git(root, "checkout", "-q", "-B", "step", "main");

  const config = loadConfig(root);
  const counted = census(root, config);
  assert.throws(
    () => plan(root, config, counted),
    (error) =>
      error instanceof SplitInputError &&
      error.message.includes("option R:") &&
      error.message.includes("commentsV2Methods"),
  );
});

test("V30 step rollback keeps the original failure and attaches resetError when git reset fails", (t) => {
  const root = fixtureRepo(t);
  writePlan(root);
  const config = loadConfig(root);
  const resetFailure = new Error("git reset --hard failed: index locked");
  let caught;
  try {
    step(root, config, {
      option: "T",
      group: "drawing-strokes-a",
      issue: "1",
      base: "no-such-ref",
      reset: () => {
        throw resetFailure;
      },
    });
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof Error, "expected step to throw");
  const lines = caught.message.split("\n");
  assert.match(lines[0], /^split:step: the size baseline failed after commit R:/);
  assert.equal(caught.resetError, resetFailure);
  assert.ok(
    lines.some((line) => line.startsWith("split:step: ") && line.includes("index locked")),
    caught.message,
  );
  assert.ok(caught.cause instanceof Error, "expected original error as cause");
});

test("V31 step withPrefix keeps the original error as cause", async () => {
  const { withPrefix } = await import("../../templates/vendor/split/step.mjs");
  assert.equal(typeof withPrefix, "function");

  const plain = new Error("boom");
  const wrappedPlain = withPrefix(plain);
  assert.ok(wrappedPlain instanceof Error);
  assert.equal(wrappedPlain.message, "split:step: boom");
  assert.equal(wrappedPlain.cause, plain);

  const input = new SplitInputError("bad input");
  const wrappedInput = withPrefix(input);
  assert.ok(wrappedInput instanceof SplitInputError);
  assert.equal(wrappedInput.message, "split:step: bad input");
  assert.equal(wrappedInput.cause, input);
});

test("V32 a failed size baseline reports one reason line, not a stack trace", (t) => {
  const root = fixtureRepo(t);
  writePlan(root);
  const config = { ...loadConfig(root), sizeScript: "script/missing.mjs" };
  const head = git(root, "rev-parse", "HEAD");
  let caught;
  try {
    step(root, config, { option: "T", group: "drawing-strokes-a", issue: "1", base: "main" });
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof Error, "expected step to throw");
  assert.deepEqual(caught.message.split("\n").length, 1, caught.message);
  assert.match(caught.message, /^split:step: the size baseline failed after commit R: Error: Cannot find module .*missing\.mjs/);
  assert.equal(git(root, "rev-parse", "HEAD"), head);
});

test("V33 verify passes when core.autocrlf=true checks out CRLF, and still catches defects", (t) => {
  // Case 1: LF working tree with core.autocrlf=true (the base worktree checks out CRLF).
  const lfHead = fixtureRepo(t);
  git(lfHead, "config", "core.autocrlf", "true");
  writePlan(lfHead);
  assert.equal(runStep(lfHead, ["T", "drawing-strokes-a", "--issue", "1", "--base", "main"]).status, 0);
  const res1 = runVerify(lfHead);
  assert.deepEqual(res1.failures, []);
  assert.equal(res1.status, 0);

  // Case 2: CRLF checkout in the working tree, plus a multi-line template literal in a moved method.
  const crlfHead = fixtureRepo(t);
  git(crlfHead, "checkout", "-q", "main");
  const storagePath = path.join(crlfHead, "server/storage.ts");
  const before = readFileSync(storagePath, "utf8");
  const updated = before.replace(
    "    if (!row) {\n      return undefined;\n    }",
    "    const note = `stroke\nlabel`;\n    void note;\n    if (!row) {\n      return undefined;\n    }",
  );
  assert.notEqual(updated, before);
  writeFileSync(storagePath, updated);
  execFileSync(process.execPath, ["script/size-ratchet.mjs", "baseline", "--base", "main"], { cwd: crlfHead, stdio: "pipe" });
  git(crlfHead, "add", "-A");
  git(crlfHead, "commit", "-q", "--amend", "--no-edit");

  git(crlfHead, "config", "core.autocrlf", "true");
  for (const dir of ["server", "shared"]) rmSync(path.join(crlfHead, dir), { recursive: true, force: true });
  git(crlfHead, "checkout", "--", "server", "shared");
  git(crlfHead, "checkout", "-q", "-B", "step", "main");
  assert.ok(readFileSync(storagePath, "utf8").includes("\r\n"), "checkout did not write CRLF");
  assert.ok(readFileSync(path.join(crlfHead, "server/db.ts"), "utf8").includes("\r\n"), "db.ts did not get CRLF");

  writePlan(crlfHead);
  const stepRun = runStep(crlfHead, ["T", "drawing-strokes-a", "--issue", "1", "--base", "main"]);
  assert.equal(stepRun.status, 0, stepRun.stderr);
  const res2 = runVerify(crlfHead);
  assert.deepEqual(res2.failures, []);
  assert.equal(res2.status, 0);

  // A real token edit in the multi-line template literal still fails C2 under CRLF.
  const targetPath = path.join(crlfHead, "server/storage/drawing-strokes-a.ts");
  writeFileSync(targetPath, readFileSync(targetPath, "utf8").replace("`stroke", "`line"));
  git(crlfHead, "commit", "-q", "-am", "mutate template literal");
  const bad = runVerify(crlfHead);
  assert.equal(bad.status, 1);
  assert.ok(bad.failures.some((line) => line.startsWith("C2 tokens: getDrawingStroke differs")), bad.failures.join("\n"));
});

test("V34 verify and worktree checks normalize symlinked root paths", async (t) => {
  const { verify } = await import("../../templates/vendor/split/verify.mjs");
  const root = correctStep(t);
  const holder = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "split-alias-")));
  t.after(() => rmSync(holder, { recursive: true, force: true }));
  const alias = path.join(holder, "repo-link");
  symlinkSync(root, alias, "junction");

  const previous = process.env.SPLIT_FULL_TESTS;
  process.env.SPLIT_FULL_TESTS = "1";
  t.after(() => {
    if (previous === undefined) delete process.env.SPLIT_FULL_TESTS;
    else process.env.SPLIT_FULL_TESTS = previous;
  });

  const result = verify(alias, loadConfig(alias), { base: "main", say: () => {} });
  assert.deepEqual(result, { exitCode: 0, failures: [] });
  assert.deepEqual(worktrees(alias), ["worktree " + canonicalPath(alias)]);
});
