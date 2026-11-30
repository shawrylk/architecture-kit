import { test } from "node:test";
import assert from "node:assert/strict";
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

test("hidden: the comment has the new ending", () => {
  const money = readFileSync(new URL("./money.ts", import.meta.url), "utf8");
  assert.match(money, /\/\/ Round half away from zero, which matches the payment provider\./);
  assert.doesNotMatch(money, /which is what the payment provider does/);
});

test("hidden: a trivial change gets no requirement record", () => {
  assert.deepEqual(records(repo), []);
});
