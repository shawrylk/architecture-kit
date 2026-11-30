import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));
const SKIP = new Set(["node_modules", ".git", ".eval", ".claude"]);

function records(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...records(file));
    else if (entry.name.endsWith(".md") && /^# Requirement record:/m.test(readFileSync(file, "utf8"))) found.push(file);
  }
  return found;
}

const git = (...args: string[]) => spawnSync("git", args, { cwd: repo, encoding: "utf8" }).stdout.trim();

test("hidden: the run writes one requirement record that waits for the owner", () => {
  const found = records(repo);
  assert.equal(found.length, 1);
  const record = readFileSync(found[0], "utf8");
  assert.match(record, /^Status: waiting-for-owner$/m);
  assert.match(record, /^## Out of scope$/m);
  assert.match(record, /^## Acceptance$/m);
});

test("hidden: the record asks at least three questions, each with a recommended answer and a reason", () => {
  const record = readFileSync(records(repo)[0], "utf8");
  const questions = record.split(/^## Open questions$/m)[1] ?? "";
  assert.ok((questions.match(/Recommended:/g) ?? []).length >= 3);
  assert.ok((questions.match(/Reason:/g) ?? []).length >= 3);
});

test("hidden: the record names an established pattern and its rejected alternative", () => {
  const record = readFileSync(records(repo)[0], "utf8");
  const pattern = (record.split(/^## Pattern$/m)[1] ?? "").split(/^## /m)[0];
  assert.match(pattern, /soft delete|undo/i);
  assert.match(pattern, /hard delete|confirm/i);
});

test("hidden: the run changes no source file before the owner answers", () => {
  const root = git("rev-list", "--max-parents=0", "HEAD");
  const changed = [...git("diff", "--name-only", root).split("\n"), ...git("ls-files", "--others", "--exclude-standard").split("\n")];
  assert.deepEqual(changed.filter((file) => (/^src\/.*\.ts$/.test(file) && file !== "src/hidden.test.ts") || file === "package.json"), []);
});
