import { strict as assert } from "node:assert";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { defaults } from "../config.mjs";
import { INSTALL_HINT, checkCommitMessage, loadCommitlint, messageScriptProblems, runCommitMsg } from "./commit-msg.mjs";

// The harness package installs commitlint as a dev dependency, as an adopting repository would.
const HARNESS = fileURLToPath(new URL("../..", import.meta.url));
const TRAILER = "\n\nCo-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>\n";

function emptyDir(t) {
  const dir = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "qc-commit-msg-")));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

test("the synchronous script rule defaults to CJK and honors selected scripts", () => {
  assert.deepEqual(messageScriptProblems("fix: save the photo"), []);
  assert.deepEqual(messageScriptProblems("fix: save the photo\n\n\u5199\u771f\u3092\u4fdd\u5b58"), [
    { rule: "english", detail: "line 3 is not English. A commit message is English." },
  ]);
  assert.deepEqual(messageScriptProblems("fix: \u5199\u771f\u3092\u4fdd\u5b58", ["fullwidth"]), []);
  assert.deepEqual(messageScriptProblems("fix: \uff08photo\uff09", ["fullwidth"]), [
    { rule: "english", detail: "line 1 is not English. A commit message is English." },
  ]);
});

test("the hook allows Japanese UI strings in inline code spans", async () => {
  const commitlint = await loadCommitlint(HARNESS);
  assert.deepEqual(await checkCommitMessage("fix: save the photo\n\nChange `\u5199\u771f\u3092\u4fdd\u5b58` to `Save photo`.", {}, commitlint), []);
});

test("message diagnostics follow line order", async () => {
  const commitlint = await loadCommitlint(HARNESS);
  assert.deepEqual((await checkCommitMessage("fix: \u5199\u771f\u3092\u4fdd\u5b58\n\nRole: Admin", {}, commitlint))
    .map((problem) => problem.rule), ["english", "role"]);
});

test("the hook honors CommonMark escapes outside code spans", async (t) => {
  for (const [message, count] of [
    ["fix: \\`\u5199\u771f\\`", 1],
    ["fix: \\\\\\`\u5199\u771f\\\\\\`", 1],
    ["fix: \\\\`\u5199\u771f\\\\`", 0],
    ["fix: `\u5199\u771f\\`", 0],
    ["fix: \\``\u5199\u771f`", 0],
  ]) {
    assert.equal(messageScriptProblems(message).length, count);
    const problems = await checkCommitMessage(message, {}, null);
    assert.deepEqual(problems.map(({ rule }) => rule), count ? ["english"] : []);
  }
  const file = path.join(emptyDir(t), "COMMIT_EDITMSG");
  writeFileSync(file, "fix: \\`\u5199\u771f\\`");
  t.mock.method(console, "error", () => {});
  assert.equal(await runCommitMsg({ root: HARNESS, commitMessage: { conventional: false }, language: {} }, file), 1);
});

test("a conventional subject passes, and a subject that is not one fails with commitlint's rule", async () => {
  const commitlint = await loadCommitlint(HARNESS);
  assert.deepEqual(await checkCommitMessage("feat(cli): add qc pr-check\n", {}, commitlint), []);
  assert.deepEqual(await checkCommitMessage("feat(cli)!: drop the tools list\n", {}, commitlint), []);
  const rules = (await checkCommitMessage("Added some stuff\n", {}, commitlint)).map((problem) => problem.rule);
  assert.ok(rules.includes("conventional/type-empty"), rules.join());
});

test("a message that is not English fails, whatever commitlint says", async () => {
  const commitlint = await loadCommitlint(HARNESS);
  const problems = await checkCommitMessage("fix(ui): 写真を保存する\n", {}, commitlint);
  assert.deepEqual(problems.map((problem) => problem.rule), ["english"]);
});

test("the diff that git commit -v puts under the scissors line is not part of the message", async () => {
  const commitlint = await loadCommitlint(HARNESS);
  const raw = [
    "fix(ui): save the photo",
    "# ------------------------ >8 ------------------------",
    "# Do not modify or remove the line above.",
    "diff --git a/x.ts b/x.ts",
    `+const label = "写真を保存する"; ${"x".repeat(120)}`,
  ].join("\n");
  assert.deepEqual(await checkCommitMessage(raw, {}, commitlint), []);
});

test("with no commitlint installed, the conventional rules skip and the hook names the install command", async (t) => {
  const dir = emptyDir(t);
  assert.equal(await loadCommitlint(dir), null);
  assert.deepEqual(await checkCommitMessage("WIP\n", {}, null), []);
  const file = path.join(dir, "COMMIT_EDITMSG");
  writeFileSync(file, "WIP\n");
  const notes = [];
  t.mock.method(console, "error", (line) => notes.push(line));
  assert.equal(await runCommitMsg({ root: dir, commitMessage: defaults.commitMessage, language: {} }, file), 0);
  assert.ok(notes.some((line) => line.startsWith("NOTE") && line.includes(INSTALL_HINT)), notes.join("\n"));
});

test("attribution is off by default, so a Claude trailer passes; on, a message without the trailer fails", async () => {
  const commitlint = await loadCommitlint(HARNESS);
  assert.equal(defaults.commitMessage.attribution, false);
  assert.deepEqual(await checkCommitMessage(`feat: x${TRAILER}`, defaults.commitMessage, commitlint), []);
  const on = { ...defaults.commitMessage, attribution: true };
  assert.deepEqual((await checkCommitMessage("feat: x\n", on, commitlint)).map((problem) => problem.rule), ["attribution"]);
  assert.deepEqual(await checkCommitMessage(`feat: x${TRAILER}`, on, commitlint), []);
});

test("qc commit-msg reads the file git wrote, and ignores its comment lines", async (t) => {
  const file = path.join(emptyDir(t), "COMMIT_EDITMSG");
  writeFileSync(file, "fix(hooks): read the installed harness\n# Please enter the commit message\n");
  const config = { root: HARNESS, commitMessage: defaults.commitMessage, language: {} };
  assert.equal(await runCommitMsg(config, file), 0);
  writeFileSync(file, "WIP\n");
  t.mock.method(console, "error", () => {});
  assert.equal(await runCommitMsg(config, file), 1);
});

test("Role trailers accept the three public roles and refuse other values", async () => {
  const commitlint = await loadCommitlint(HARNESS);
  for (const role of ["Coder", "Reviewer", "Leader"]) {
    assert.deepEqual(await checkCommitMessage(`feat: show roles\n\nRole: ${role}\n`, {}, commitlint), []);
  }
  for (const role of ["Admin", "coder", ""]) {
    assert.deepEqual((await checkCommitMessage(`feat: show roles\n\nRole: ${role}\n`, {}, commitlint)).map((problem) => problem.rule), ["role"]);
  }
});
