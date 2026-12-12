import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runVendor, stampLine, VENDOR_USAGE } from "./vendor.mjs";

const realTemplate = new URL("../../templates/vendor/size/size-ratchet.mjs", import.meta.url);
const tmp = (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "qc-vendor-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const quiet = (lines) => (line) => lines.push(line);
// Copies a folder file by file. V9 and V9b use it for a target path with a non-ASCII name,
// where the recursive cpSync is the suspect on Windows.
const copyTree = (from, to) => {
  mkdirSync(to, { recursive: true });
  for (const item of readdirSync(from, { withFileTypes: true })) {
    if (item.isDirectory()) copyTree(path.join(from, item.name), path.join(to, item.name));
    else copyFileSync(path.join(from, item.name), path.join(to, item.name));
  }
};
const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};
const packs = (t, extra = {}) => {
  const dir = tmp(t);
  write(dir, "size/size-ratchet.mjs", "export const size = 1;\n");
  write(dir, "size/manifest.json", JSON.stringify({ files: [{ from: "size-ratchet.mjs", to: "script/size-ratchet.mjs" }] }));
  write(dir, "split/split.mjs", "export const split = 2;\n");
  write(dir, "split/split.config.json", "{}\n");
  write(dir, "split/manifest.json", JSON.stringify({ files: [
    { from: "split.mjs", to: "script/split.mjs" },
    { from: "split.config.json", to: "split.config.json", repoOwned: true },
  ] }));
  for (const [name, files] of Object.entries(extra)) write(dir, `${name}/manifest.json`, JSON.stringify({ files }));
  return dir;
};

test("V1 vendor writes the templates with the stamp", (t) => {
  const cwd = tmp(t);
  assert.equal(runVendor(["size"], { cwd, version: "9.9.9", say: quiet([]) }), 0);
  const expected = stampLine("9.9.9", "templates/vendor/size/size-ratchet.mjs") + "\n";
  assert.deepEqual(readFileSync(path.join(cwd, "script/size-ratchet.mjs")), Buffer.concat([Buffer.from(expected), readFileSync(realTemplate)]));
  assert.match(expected, /^\/\/ Vendored from architecture-harness 9\.9\.9 \(templates\/vendor\/size\/size-ratchet\.mjs\)\. Do not edit\. Check with: pnpm kit:drift\n$/);
});

test("V2 check passes right after vendor", (t) => {
  const cwd = tmp(t);
  assert.equal(runVendor(["size"], { cwd, version: "9.9.9", say: quiet([]) }), 0);
  assert.equal(runVendor(["size", "--check"], { cwd, version: "9.9.9", say: quiet([]) }), 0);
});

test("V3 a one-byte edit fails check and names the path", (t) => {
  const cwd = tmp(t);
  runVendor(["size"], { cwd, version: "9.9.9", say: quiet([]) });
  appendFileSync(path.join(cwd, "script/size-ratchet.mjs"), "\n");
  const lines = [];
  assert.equal(runVendor(["size", "--check"], { cwd, version: "9.9.9", say: quiet(lines) }), 1);
  assert.ok(lines.some((line) => line.includes("script/size-ratchet.mjs")));
});

test("V4 one version holds for all packs", (t) => {
  const cwd = tmp(t);
  const templatesDir = packs(t);
  assert.equal(runVendor(["size"], { cwd, version: "1.0.0", templatesDir, say: quiet([]) }), 0);
  assert.equal(runVendor(["split"], { cwd, version: "2.0.0", templatesDir, say: quiet([]) }), 0);
  for (const file of ["script/size-ratchet.mjs", "script/split.mjs"]) {
    assert.match(readFileSync(path.join(cwd, file), "utf8"), /^\/\/ Vendored from architecture-harness 2\.0\.0 /);
  }
  assert.equal(runVendor(["size", "split", "--check"], { cwd, version: "2.0.0", templatesDir, say: quiet([]) }), 0);
  const old = path.join(cwd, "script/size-ratchet.mjs");
  writeFileSync(old, readFileSync(old, "utf8").replace("2.0.0", "1.0.0"));
  const lines = [];
  assert.equal(runVendor(["size", "split", "--check"], { cwd, version: "2.0.0", templatesDir, say: quiet(lines) }), 1);
  assert.ok(lines.includes("qc vendor: version mismatch"));
  assert.ok(lines.some((line) => line.includes("script/size-ratchet.mjs") && line.includes("1.0.0") && line.includes("2.0.0")));
});

test("V8 check also compares a present pack that it does not name", (t) => {
  const cwd = tmp(t);
  const templatesDir = packs(t);
  assert.equal(runVendor(["size"], { cwd, version: "1.0.0", templatesDir, say: quiet([]) }), 0);
  assert.equal(runVendor(["split"], { cwd, version: "1.0.0", templatesDir, say: quiet([]) }), 0);
  assert.equal(runVendor(["size", "--check"], { cwd, version: "1.0.0", templatesDir, say: quiet([]) }), 0);
  appendFileSync(path.join(cwd, "script/split.mjs"), "x");
  const lines = [];
  assert.equal(runVendor(["size", "--check"], { cwd, version: "1.0.0", templatesDir, say: quiet(lines) }), 1);
  assert.ok(lines.some((line) => line.includes("script/split.mjs")));
});

test("V5 a repo-owned entry is skipped and a missing file fails", (t) => {
  const cwd = tmp(t);
  const templatesDir = packs(t);
  assert.equal(runVendor(["split"], { cwd, version: "1.0.0", templatesDir, say: quiet([]) }), 0);
  assert.equal(existsSync(path.join(cwd, "split.config.json")), false);
  assert.equal(runVendor(["split", "--check"], { cwd, version: "1.0.0", templatesDir, say: quiet([]) }), 0);
  rmSync(path.join(cwd, "script/split.mjs"));
  const lines = [];
  assert.equal(runVendor(["split", "--check"], { cwd, version: "1.0.0", templatesDir, say: quiet(lines) }), 1);
  assert.ok(lines.some((line) => line.includes("script/split.mjs")));
  const written = [];
  assert.equal(runVendor(["split"], { cwd, version: "1.0.0", templatesDir, say: quiet(written) }), 0);
  assert.ok(written.some((line) => line.includes("split.config.json") && line.includes("missing")));
  write(cwd, "split.config.json", "{}\n");
  const again = [];
  assert.equal(runVendor(["split"], { cwd, version: "1.0.0", templatesDir, say: quiet(again) }), 0);
  assert.ok(!again.some((line) => line.includes("split.config.json")));
});

test("V6 vendor refuses to overwrite an unstamped file", (t) => {
  const cwd = tmp(t);
  const templatesDir = packs(t);
  write(cwd, "script/size-ratchet.mjs", "// the repository wrote this\n");
  const lines = [];
  assert.equal(runVendor(["size", "split"], { cwd, version: "1.0.0", templatesDir, say: quiet(lines) }), 1);
  assert.equal(readFileSync(path.join(cwd, "script/size-ratchet.mjs"), "utf8"), "// the repository wrote this\n");
  assert.equal(existsSync(path.join(cwd, "script/split.mjs")), false);
  assert.ok(lines.some((line) => line.includes("script/size-ratchet.mjs")));
});

test("V7 bad input exits 2", (t) => {
  const cwd = tmp(t);
  assert.equal(runVendor([], { cwd, version: "1.0.0", say: quiet([]) }), 2);
  const lines = [];
  assert.equal(runVendor(["nope"], { cwd, version: "1.0.0", say: quiet(lines) }), 2);
  assert.ok(lines.some((line) => line.includes("size")));
  const templatesDir = packs(t, { bad: [{ from: "a.json", to: "a.json" }] });
  write(templatesDir, "bad/a.json", "{}\n");
  assert.equal(runVendor(["bad"], { cwd, version: "1.0.0", templatesDir, say: quiet([]) }), 2);
  assert.equal(existsSync(path.join(cwd, "a.json")), false);
  assert.match(VENDOR_USAGE, /qc vendor <pack\.\.\.> \[--check\]/);
});

const QC = fileURLToPath(new URL("./qc.mjs", import.meta.url));

test("V9 a templates folder with a space and a non-ASCII name works", (t) => {
  const cwd = tmp(t);
  const holder = tmp(t);
  const templatesDir = path.join(holder, "kit dé", "vendor");
  copyTree(fileURLToPath(new URL("../../templates/vendor", import.meta.url)), templatesDir);
  const lines = [];
  assert.equal(runVendor(["size"], { cwd, version: "1.0.0", templatesDir, say: quiet(lines) }), 0, lines.join("\n"));
  assert.equal(runVendor(["size", "--check"], { cwd, version: "1.0.0", templatesDir, say: quiet(lines) }), 0, lines.join("\n"));
});

test("V9b the default templates folder works when the kit sits in a path with a space and a non-ASCII name", async (t) => {
  const cwd = tmp(t);
  const holder = tmp(t);
  const kit = path.join(holder, "kit dé");
  mkdirSync(path.join(kit, "src/cli"), { recursive: true });
  copyFileSync(fileURLToPath(new URL("./vendor.mjs", import.meta.url)), path.join(kit, "src/cli/vendor.mjs"));
  copyFileSync(fileURLToPath(new URL("../../package.json", import.meta.url)), path.join(kit, "package.json"));
  copyTree(fileURLToPath(new URL("../../templates/vendor", import.meta.url)), path.join(kit, "templates/vendor"));
  const copy = await import(pathToFileURL(path.join(kit, "src/cli/vendor.mjs")).href);
  const lines = [];
  assert.equal(copy.runVendor(["size"], { cwd, say: quiet(lines) }), 0, lines.join("\n"));
  assert.ok(existsSync(path.join(cwd, "script/size-ratchet.mjs")));
});

test("V10 a directory at a target path fails check without a stack trace", (t) => {
  const cwd = tmp(t);
  mkdirSync(path.join(cwd, "script/size-ratchet.mjs"), { recursive: true });
  const lines = [];
  assert.equal(runVendor(["size", "--check"], { cwd, version: "1.0.0", say: quiet(lines) }), 1);
  assert.ok(lines.includes("qc vendor: script/size-ratchet.mjs is not a file"));
});

test("V11 qc vendor --check runs with an invalid qc.config.json", (t) => {
  const cwd = tmp(t);
  const qc = (...args) => spawnSync(process.execPath, [QC, "vendor", ...args], { cwd, encoding: "utf8", timeout: 20000 });
  const first = qc("size");
  assert.equal(first.status, 0, first.stdout + first.stderr);
  write(cwd, "qc.config.json", JSON.stringify({ checkpoint: 5 }));
  const probe = spawnSync(process.execPath, [QC, "config"], { cwd, encoding: "utf8", timeout: 20000 });
  assert.equal(probe.status, 1, "the config must be invalid for this test: " + probe.stdout + probe.stderr);
  assert.match(probe.stderr, /invalid qc\.config\.json/);
  const result = qc("--check", "size");
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("V12 a repo-owned entry needs no from path, and any other entry still does", (t) => {
  const cwd = tmp(t);
  const templatesDir = packs(t, { owned: [{ to: "owned.config.json", repoOwned: true }] });
  const lines = [];
  assert.equal(runVendor(["owned"], { cwd, version: "1.0.0", templatesDir, say: quiet(lines) }), 0, lines.join("\n"));
  assert.ok(lines.some((line) => line.includes("owned.config.json") && line.includes("missing")));
  write(cwd, "owned.config.json", "{}\n");
  assert.equal(runVendor(["owned", "--check"], { cwd, version: "1.0.0", templatesDir, say: quiet([]) }), 0);
  write(templatesDir, "nofrom/manifest.json", JSON.stringify({ files: [{ to: "script/nofrom.mjs" }] }));
  const bad = [];
  assert.equal(runVendor(["size"], { cwd, version: "1.0.0", templatesDir, say: quiet(bad) }), 2);
  assert.ok(bad.some((line) => line.includes("nofrom") && line.includes("entry 0")));
  assert.equal(existsSync(path.join(cwd, "script/nofrom.mjs")), false);
});
