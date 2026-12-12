import { strict as assert } from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Project } from "ts-morph";
import { runVendor } from "../cli/vendor.mjs";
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
const STAMP_PREFIX = "// Vendored from architecture-harness ";

function fixtureRepo(t) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "split-fixture-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(FIXTURE_DIR, root, { recursive: true });
  const vendorOut = [];
  const status = runVendor(["split", "size"], {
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
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "split-config-")));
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
  assert.equal(sha256("abc").length, 64);
});

test("L5 fixtureRepo produces a clean git tree with stamped vendored files", (t) => {
  const root = fixtureRepo(t);
  assert.equal(git(root, "status", "--porcelain"), "");
  assert.equal(git(root, "rev-parse", "--abbrev-ref", "HEAD"), "step");
  assert.ok(existsSync(path.join(root, "script/split/lib.mjs")));
  assert.ok(existsSync(path.join(root, "server/storage/define-methods.ts")));

  const splitManifest = JSON.parse(readFileSync(path.join(TEMPLATES_DIR, "split/manifest.json"), "utf8"));
  const sizeManifest = JSON.parse(readFileSync(path.join(TEMPLATES_DIR, "size/manifest.json"), "utf8"));
  for (const entry of [...splitManifest.files, ...sizeManifest.files]) {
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
