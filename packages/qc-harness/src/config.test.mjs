import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defaults, directDefaults, load, merge, requiredHooks } from "./config.mjs";
import { rules } from "./eslint/index.mjs";
import { directSettings } from "./cli/direct-lane.mjs";

test("the direct lane owns its review path default and accepts replacements", () => {
  assert.equal(Object.hasOwn(directDefaults, "reviewPaths"), false);
  assert.deepEqual(directSettings({}).reviewPaths, [".mcp.json", "**/.claude/**", ".github/workflows/**", "hooks/**"]);
  assert.deepEqual(directSettings({ direct: { reviewPaths: [] } }).reviewPaths, []);
  assert.deepEqual(directSettings({ direct: { reviewPaths: ["local/**"] } }).reviewPaths, ["local/**"]);
});

test("defaults omit unused fields and personal GitHub settings", () => {
  assert.equal(Object.hasOwn(defaults, "throwawayDb"), false);
  assert.equal(Object.hasOwn(defaults, "generators"), false);
  assert.deepEqual(defaults.github.configDirs, {});
});

const here = path.dirname(fileURLToPath(import.meta.url));

test("lessons settings default and validate the file and rerun command", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-lessons-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }));
  assert.deepEqual(load(root).lessons, { file: "docs/ci-lessons.md", rerun: "node --test" });
  writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ lessons: { file: "LESSONS.md", rerun: "pnpm test" } }));
  assert.deepEqual(load(root).lessons, { file: "LESSONS.md", rerun: "pnpm test" });
  for (const lessons of [null, [], { file: "" }, { rerun: " " }, { file: 1 }, { rerun: false }]) {
    writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ lessons }));
    assert.throws(() => load(root), /lessons/);
  }
});

test("checkpoint defaults to 30 minutes and accepts zero or a positive age", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-checkpoint-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  assert.deepEqual(load(root).checkpoint, { maxAgeMinutes: 30 });
  for (const maxAgeMinutes of [0, 1, 12.5, 60]) {
    writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ checkpoint: { maxAgeMinutes } }));
    assert.equal(load(root).checkpoint.maxAgeMinutes, maxAgeMinutes);
  }
});

test("checkpoint rejects malformed configuration", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-checkpoint-invalid-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  for (const checkpoint of [null, false, [], "off", { maxAgeMinutes: null }, { maxAgeMinutes: -1 }, { maxAgeMinutes: "30" }]) {
    writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ checkpoint }));
    assert.throws(() => load(root), /checkpoint/);
  }
});

test("post.aiLabel defaults on and accepts an explicit boolean", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-post-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  assert.deepEqual(defaults.post, { aiLabel: true });
  assert.equal(load(root).post.aiLabel, true);
  for (const post of [{}, { aiLabel: false }, { aiLabel: true }]) {
    writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ post }));
    assert.equal(load(root).post.aiLabel, post.aiLabel ?? true);
  }
});

test("post.aiLabel rejects malformed configuration", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-post-invalid-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  for (const post of [null, [], false, "post", { aiLabel: null }, { aiLabel: "false" }, { aiLabel: 0 }, { aiLabel: [] }, { aiLabel: {} }]) {
    writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ post }));
    assert.throws(() => load(root), /post/);
  }
});

test("merge.holdLabel defaults to hold and accepts a repository label", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-hold-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  assert.equal(defaults.merge?.holdLabel, "hold");
  assert.equal(load(root).merge.holdLabel, "hold");
  writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ merge: { holdLabel: "operator-hold" } }));
  assert.equal(load(root).merge.holdLabel, "operator-hold");
});

test("merge rejects a non-object configuration", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-merge-invalid-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  for (const value of [null, [], false, 5, "merge"]) {
    writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ merge: value }));
    assert.throws(() => load(root), { name: "TypeError", message: "merge must be an object" });
  }
});

test("merge.holdLabel rejects invalid labels and surrounding whitespace", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-hold-invalid-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  for (const holdLabel of [null, false, 5, [], {}, "", " ", " hold", "hold "]) {
    writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ merge: { holdLabel } }));
    assert.throws(() => load(root), { name: "TypeError", message: "merge.holdLabel must be a non-empty string without surrounding whitespace" });
  }
});

test("guard defaults protect automation and configuration, and custom paths replace the defaults", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-guard-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  assert.deepEqual(load(root).guard.protectedPaths, [".github/workflows/**", ".husky/**", ".githooks/**", "qc.config.json", ".claude/settings*.json"]);
  writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ guard: { protectedPaths: ["ci/**"] } }));
  assert.deepEqual(load(root).guard.protectedPaths, ["ci/**"]);
  writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ guard: { protectedPaths: [] } }));
  assert.deepEqual(load(root).guard.protectedPaths, []);
});

test("guard.protectedPaths rejects malformed configuration", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-guard-invalid-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  for (const guard of [null, [], false, "guard", { protectedPaths: null }, { protectedPaths: "ci/**" }, { protectedPaths: [""] }, { protectedPaths: [" "] }, { protectedPaths: [1] }]) {
    writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ guard }));
    assert.throws(() => load(root), /guard/);
  }
});

test("ci.requiredChecks defaults to an empty list and accepts check names", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-ci-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  assert.deepEqual(load(root).ci, { requiredChecks: [] });
  writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ ci: { requiredChecks: ["build", "test"] } }));
  assert.deepEqual(load(root).ci.requiredChecks, ["build", "test"]);
});

test("ci.requiredChecks rejects malformed configuration", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-ci-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  for (const ci of [null, [], false, "CI", { requiredChecks: null }, { requiredChecks: "build" }, { requiredChecks: [""] }, { requiredChecks: [" "] }, { requiredChecks: [1] }]) {
    writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ ci }));
    assert.throws(() => load(root), /ci/);
  }
});

test("featureSwitches validates its object, filename, patterns, and regular expressions", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-switch-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  for (const value of [null, [], false, "switches"]) {
    writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ featureSwitches: value }));
    assert.throws(() => load(root), /featureSwitches must be an object/);
  }
  for (const [key, values] of Object.entries({
    file: [null, false, 3, [], {}, "", "  ", ".", "..", "nested/switches.ts", "nested\\switches.ts"],
    patterns: [null, false, "SHOW_", {}, [3], [null], ["["], ["("]],
  })) {
    for (const value of values) {
      writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ featureSwitches: { [key]: value } }));
      assert.throws(() => load(root), new RegExp(`featureSwitches\\.${key}`));
    }
  }
  writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ featureSwitches: { file: "switches.ts", patterns: ["^CUSTOM_"] } }));
  assert.deepEqual(load(root).featureSwitches, { file: "switches.ts", patterns: ["^CUSTOM_"] });
  writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ featureSwitches: { patterns: [] } }));
  assert.deepEqual(load(root).featureSwitches.patterns, []);
});

test("featureSwitches validation throws plain TypeErrors with their stacks", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-switch-errors-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  for (const featureSwitches of [null, { file: "" }, { patterns: "SHOW_" }, { patterns: ["["] }]) {
    writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ featureSwitches }));
    assert.throws(() => load(root), (error) => {
      assert.equal(error.constructor, TypeError);
      assert.equal(error.name, "TypeError");
      assert.match(error.message, /^featureSwitches/);
      assert.match(error.stack, /at load \(/);
      return true;
    });
  }
});

test("codex defaults bound a short session and disable the skill plugin", () => {
  assert.deepEqual(load(here).codex, {
    model: null,
    reviewModel: "gpt-6.1-sol",
    reviewEffort: "high",
    pathsTests: "warn",
    compactTokens: 300000,
    disablePlugins: ["superpowers@claude-plugins-official"],
    envAllow: [],
    preamble: "",
    briefMaxLines: 40,
    briefMaxSteps: 6,
    maxRuns: 2,
    requireApproval: false,
    requirePlan: false,
    maxDiffLines: 0,
  });
});

test("codex.pathsTests accepts warn and add and rejects other values", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-paths-tests-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  for (const pathsTests of ["warn", "add"]) {
    writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ codex: { pathsTests } }));
    assert.equal(load(root).codex.pathsTests, pathsTests);
  }
  for (const pathsTests of [null, "off", "WARN", 1, false]) {
    writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ codex: { pathsTests } }));
    assert.throws(() => load(root), { name: "TypeError", message: "codex.pathsTests must be warn or add" });
  }
});

test("codex configuration raises limits and preserves omitted defaults", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-codex-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const codex = { briefMaxLines: 80, briefMaxSteps: 10, maxRuns: 4, disablePlugins: ["custom@plugins"], envAllow: ["GITHUB_TOKEN", "PROJECT_KEY"], preamble: "Use the local rules." };
  writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ codex }));
  assert.deepEqual(load(root).codex, { ...defaults.codex, ...codex });
});

test("codex.envAllow rejects invalid lists and names with surrounding whitespace", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-codex-env-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  for (const envAllow of [null, "GH_TOKEN", {}, [1], [""], [" "], [" GH_TOKEN"], ["GH_TOKEN "], ["\tNPM_TOKEN"], ["NPM_TOKEN\n"]]) {
    writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ codex: { envAllow } }));
    assert.throws(() => load(root), { name: "TypeError", message: /codex\.envAllow.*array of non-empty strings/ }, JSON.stringify(envAllow));
  }
});

test("integrate defaults push every three merges", () => {
  const config = load(here);
  assert.equal(config.integrate.ciEvery, 3);
  assert.equal(config.integrate.push, true);
  assert.equal(config.integrate.branchPattern, "^[a-z]+/[0-9]+-integration$");
  assert.equal(config.integrate.review, true);
});

test("integrate configuration preserves omitted defaults", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-integrate-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ integrate: { ciEvery: 2 } }));
  assert.equal(load(root).integrate.ciEvery, 2);
  assert.equal(load(root).integrate.push, true);
  assert.equal(load(root).integrate.branchPattern, "^[a-z]+/[0-9]+-integration$");
  assert.equal(load(root).integrate.review, true);
  writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ integrate: { push: false } }));
  assert.equal(load(root).integrate.ciEvery, 3);
  assert.equal(load(root).integrate.push, false);
  assert.equal(load(root).integrate.branchPattern, "^[a-z]+/[0-9]+-integration$");
  assert.equal(load(root).integrate.review, true);
  writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ integrate: { branchPattern: "^release/", review: false } }));
  assert.equal(load(root).integrate.branchPattern, "^release/");
  assert.equal(load(root).integrate.review, false);
  assert.equal(load(root).integrate.ciEvery, 3);
  assert.equal(load(root).integrate.push, true);
});

test("integrate configuration rejects invalid types and cadences", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-integrate-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  for (const integrate of [null, [], false, "command"]) {
    writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ integrate }));
    assert.throws(() => load(root), { name: "TypeError", message: /integrate must be an object/ });
  }
  for (const [key, values] of Object.entries({
    ciEvery: [0, 1.5, "3"],
    push: ["yes"],
    branchPattern: [null, false, 1, [], {}, "["],
    review: [null, "true", 1, [], {}],
    base: [null, false, 5, [], {}, "", "  "],
  })) {
    for (const value of values) {
      writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ integrate: { [key]: value } }));
      assert.throws(() => load(root), { name: "TypeError", message: new RegExp(`integrate\\.${key}`) });
    }
  }
});

test("integrate.base accepts a non-empty branch string and stays unset by default", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-integrate-base-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  assert.equal(load(root).integrate.base, undefined);
  writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ integrate: { base: "origin/release" } }));
  assert.equal(load(root).integrate.base, "origin/release");
});

test("check defaults leave repository commands off", () => {
  assert.equal(defaults.check.sincePush, null);
  assert.equal(defaults.check.e2e, null);
  assert.deepEqual(load(here).check, { related: null, sincePush: null, e2e: null, commands: [], base: "origin/main" });
});

test("check configuration accepts commands and preserves omitted defaults", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-check-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const check = { related: "pnpm exec vitest related --run", commands: ["node script/check-comments.mjs --base origin/dev"] };
  writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ check }));
  assert.deepEqual(load(root).check, { ...check, sincePush: null, e2e: null, base: "origin/main" });
});

test("check configuration rejects invalid types and empty commands or refs", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-check-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  for (const check of [null, [], false, "command"]) {
    writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ check }));
    assert.throws(() => load(root), /check must be an object/);
  }
  for (const [key, values] of Object.entries({
    related: [false, 1, [], {}, "", "  "],
    sincePush: [false, 1, [], {}, "", "  "],
    e2e: [false, 1, [], {}, "", "  "],
    commands: [null, false, "node", [1], [null], [""], ["  "]],
    base: [null, false, 1, [], "", "  "],
  })) {
    for (const value of values) {
      writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ check: { [key]: value } }));
      assert.throws(() => load(root), new RegExp(`check\\.${key}`));
    }
  }
});

// A switch naming a rule that no longer exists silently stops switching anything.
// This is the test that catches the next rename, not the last one.
test("every lint rule has a switch, and every switch names a rule", () => {
  assert.deepEqual(Object.keys(defaults.rules).sort(), Object.keys(rules).sort());
});

// A module under gates/ that no run and no codegen calls: a reader that gates share.
const libraries = ["call-args", "contract-operations", "scrub"];
const generators = ["tenant-tables", "contract-compose"];

test("every gate is either switchable, a generator, or a named library", () => {
  const files = readdirSync(path.join(here, "gates"))
    .filter((file) => file.endsWith(".mjs") && !file.endsWith(".test.mjs"))
    .map((file) => file.replace(/\.mjs$/, ""))
    .sort();
  const accounted = [...Object.keys(defaults.gates), ...generators, ...libraries].sort();
  assert.deepEqual(accounted, files);
});

test("a library is neither a switch nor a generator", () => {
  for (const library of libraries) {
    assert.equal(defaults.gates[library], undefined);
    assert.ok(!generators.includes(library));
  }
});

// A switch that turns nothing off is worse than no switch: it says the config
// controls something it does not. Every name under `gates` must reach the runner.
// The runner is `cli/check.mjs` plus the files that a split moves into `cli/check/`.
test("every switch under gates is one the check runner reads", async () => {
  const folder = path.join(here, "cli/check");
  const parts = (existsSync(folder) ? readdirSync(folder, { withFileTypes: true, recursive: true }) : []).filter((entry) => entry.isFile() && entry.name.endsWith(".mjs"));
  const files = [path.join(here, "cli/check.mjs"), ...parts.map((entry) => path.join(entry.parentPath, entry.name))];
  const source = (await Promise.all(files.map((file) => readFile(file, "utf8")))).join("\n");
  for (const gate of Object.keys(defaults.gates)) {
    assert.ok(
      source.includes(`"${gate}"`),
      `gates.${gate} is never consulted by the check runner`,
    );
  }
});

test("a generator is not offered as a switch", () => {
  for (const generator of generators) {
    assert.equal(defaults.gates[generator], undefined);
  }
});

test("a user config overrides a key without dropping its siblings", () => {
  const merged = merge(defaults, { tenant: { column: "orgId" } });
  assert.equal(merged.tenant.column, "orgId");
  assert.equal(merged.tenant.tableFactory, defaults.tenant.tableFactory);
});

test("an array replaces rather than merges", () => {
  const merged = merge(defaults, { featureRoots: ["src/features"] });
  assert.deepEqual(merged.featureRoots, ["src/features"]);
});

test("a repository with no config file loads the reference layout", () => {
  const config = load(here);
  assert.deepEqual(config.featureRoots, defaults.featureRoots);
});

test("the tenant isolation helper is unset and its gate ships off", () => {
  assert.equal(defaults.tenant.isolationHelper, null);
  assert.equal(defaults.gates["tenant-isolation-test"], false);
});

test("requiredHooks drops commit-msg only when conventional is false", () => {
  assert.deepEqual(defaults.hooks.required["commit-msg"], ["qc commit-msg"]);
  assert.deepEqual(requiredHooks(defaults)["commit-msg"], ["qc commit-msg"]);
  const off = { ...defaults, commitMessage: { ...defaults.commitMessage, conventional: false } };
  assert.deepEqual(requiredHooks(off), { ...defaults.hooks.required, "commit-msg": [] });
  assert.deepEqual(defaults.hooks.required["commit-msg"], ["qc commit-msg"], "the shipped map is not mutated");
  assert.deepEqual(requiredHooks({ hooks: { required: { "pre-push": ["qc check"] } } }), { "pre-push": ["qc check"] });
});

test("extraExemptHelpers defaults to an empty list, and exemptHelpers keeps the kit defaults", () => {
  assert.deepEqual(defaults.tenantPredicate.extraExemptHelpers, []);
  assert.deepEqual(
    defaults.tenantPredicate.exemptHelpers.map((helper) => helper.name),
    ["insertReturning", "updateVersionedRow"],
  );
  const config = load(here);
  assert.deepEqual(config.tenantPredicate.extraExemptHelpers, []);
  assert.equal(config.tenantPredicate.exemptHelpers.length, 2);
});

for (const [key, values] of Object.entries({ model: [1, "", " "], reviewModel: [null, 1, "", " "], reviewEffort: [null, "xhigh", "HIGH", 1] })) {
  test(`codex.${key} rejects invalid settings`, (t) => {
    const root = mkdtempSync(path.join(tmpdir(), "qc-codex-model-"));
    t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
    for (const value of values) {
      writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ codex: { [key]: value } }));
      assert.throws(() => load(root), new RegExp(`codex\\.${key}`));
    }
  });
}

test("locked tests settings default and validate nonnegative whole caps and command argv", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-tests-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  assert.deepEqual(load(root).tests, { maxNewCases: 8, maxExtraCases: 4, command: ["node", "--test"] });
  for (const tests of [{ maxNewCases: 0, maxExtraCases: 0, command: ["pnpm", "test"] }, { maxNewCases: 12 }]) {
    writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ tests }));
    assert.deepEqual(load(root).tests, { ...defaults.tests, ...tests });
  }
  for (const tests of [null, [], ...["maxNewCases", "maxExtraCases"].flatMap((key) => [-1, 1.5, "8", null].map((v) => ({ [key]: v }))), ...[[], "node --test", [""], [1], ["node", null]].map((command) => ({ command }))]) {
    writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ tests }));
    assert.throws(() => load(root), /tests/);
  }
});

test("ready platforms default to Linux and reject invalid or empty platforms", (t) => {
  assert.deepEqual(defaults.ready.platforms, ["linux"]);
  const root = mkdtempSync(path.join(tmpdir(), "qc-ready-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(load(root).ready.platforms, ["linux"]);
  writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ ready: { platforms: ["linux", "windows"] } }));
  assert.deepEqual(load(root).ready.platforms, ["linux", "windows"]);
  for (const ready of [null, [], { platforms: [] }, { platforms: ["mac"] }, { platforms: ["linux", "linux"] }, { platforms: "linux" }]) {
    writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ ready }));
    assert.throws(() => load(root), /ready/);
  }
});

test("milestones default to three local times and validate HH:MM", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "qc-milestones-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  assert.deepEqual(load(root).milestones.times, ["11:00", "16:00", "21:00"]);
  for (const milestones of [null, [], false, { times: null }, { times: "11:00" }, { times: ["24:00"] }, { times: ["1:00"] }, { times: ["12:60"] }, { times: [1] }]) {
    writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ milestones }));
    assert.throws(() => load(root), /milestones/);
  }
  writeFileSync(path.join(root, "qc.config.json"), JSON.stringify({ milestones: { times: ["00:00", "23:59"] } }));
  assert.deepEqual(load(root).milestones.times, ["00:00", "23:59"]);
});
