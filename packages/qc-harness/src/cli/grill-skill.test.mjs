import { strict as assert } from "node:assert";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const SKILL = join(ROOT, "skills/grilling-requirements");
const read = (file) => readFileSync(join(ROOT, file), "utf8");
const NAME = "architecture:grilling-requirements";
const EM_DASH = String.fromCharCode(8212);

test("the grill skill triggers on a loose request before planning and names its skip rule", () => {
  const text = read("skills/grilling-requirements/SKILL.md");
  const description = /^description: "(.+)"$/m.exec(text)?.[1] ?? "";
  assert.match(description, /^Use when the user gives a short or loose feature or change request, before you plan/);
  assert.match(description, /trivial change skips/);
  for (const part of ["Recommended:", "Reason:", "Never ask the owner a question that a record answers",
    "Decide yourself", "Never invent a pattern name", "read its current documentation", "Status: waiting-for-owner",
    "already has acceptance lines", "skip grill"]) assert.ok(text.includes(part), part);
  assert.ok(text.split("\n").length <= 70, "the skill stays short; detail lives in reference.md");
});

test("the grill skill loads its checklist, catalog and record template from files beside it", () => {
  const text = read("skills/grilling-requirements/SKILL.md");
  for (const file of ["reference.md", "record-template.md"]) {
    assert.ok(text.includes("`" + file + "`"), file);
    assert.ok(existsSync(join(SKILL, file)), file);
  }
  for (const entry of readdirSync(SKILL)) {
    const content = readFileSync(join(SKILL, entry), "utf8");
    assert.doesNotMatch(content, /C:\\|\/Users\/|\/home\/|~\//, entry);
    assert.ok(!content.includes(EM_DASH), entry);
  }
});

test("the reference covers every question area and gives each pattern its four facts", () => {
  const text = read("skills/grilling-requirements/reference.md");
  for (const area of ["User and goal", "Scope edges", "States and transitions", "Data rules", "Permissions", "Fixed behavior",
    "Acceptance", "Done for the owner"]) assert.ok(text.includes("\n| " + area + " |"), area);
  for (const state of ["empty", "loading", "error", "concurrent edit", "undo"]) assert.ok(text.includes(state), state);
  const header = "| Pattern | Use when | Do not use when | Failure it prevents | Alternative, and when it is better |";
  assert.ok(text.includes(header));
  const rows = text.split("\n").filter((line) => line.startsWith("| ") && line.split("|").length === 7 && line !== header);
  assert.ok(rows.length >= 15, rows.length + " pattern rows");
  for (const row of rows) for (const cell of row.split("|").slice(1, 6)) assert.ok(cell.trim().length > 0, row);
  for (const pattern of ["Soft delete", "Optimistic update with rollback", "Idempotency key", "Transactional outbox", "Finite state machine",
    "Saga", "CQRS read model", "Strangler fig", "Append-only audit log", "Cursor pagination", "Debounce", "Role-based access control"]) {
    assert.ok(rows.some((row) => row.startsWith("| " + pattern)), pattern);
  }
});

test("the record template holds each part of the requirement record", () => {
  const text = read("skills/grilling-requirements/record-template.md");
  for (const heading of ["# Requirement record:", "## Problem", "## Decisions", "## Out of scope", "## States", "## Pattern", "## Acceptance"]) {
    assert.ok(("\n" + text).includes("\n" + heading), heading);
  }
  for (const source of ["| owner |", "| record:", "| assumption:"]) assert.ok(text.includes(source), source);
  assert.match(text, /Rejected alternative/);
});

test("each planning and brief entry point starts from the requirement record or a skip line", () => {
  for (const file of ["skills/codex/SKILL.md", "plugins/architecture-extras/agents/sdd-planner.md",
    "plugins/architecture-extras/commands/feature.md", "plugins/architecture-extras/CLAUDE.md"]) {
    assert.ok(read(file).includes(NAME), file);
  }
  for (const file of ["skills/codex/brief-template.md", "packages/qc-harness/templates/plan.md"]) {
    assert.match(read(file), /requirement record[\s\S]*Skip grill: <reason>/, file);
  }
});

test("the eval has a loose request that must grill and a trivial request that must skip", () => {
  const task = (name, file) => read("evals/agents/tasks/" + name + "/" + file);
  assert.equal(JSON.parse(task("grill-loose-request", "expected-skill.json")).skill, NAME);
  assert.ok(task("grill-loose-request", "prompt.md").trim().split("\n")[0].length < 100);
  const loose = task("grill-loose-request", "hidden.test.ts");
  for (const check of ["Recommended:", "## Pattern", "changes no source file"]) assert.ok(loose.includes(check), check);
  assert.match(task("grill-loose-request", "solution/requirement-cart-trash.md"), /^Status: waiting-for-owner$/m);
  assert.ok(!existsSync(join(ROOT, "evals/agents/tasks/grill-trivial-skip/expected-skill.json")));
  assert.match(task("grill-trivial-skip", "hidden.test.ts"), /gets no requirement record/);
});
