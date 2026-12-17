import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { defaults } from "../config.mjs";
import { checkRunCommits, guardHead, runCommitGuard } from "./commit-guard.mjs";
import { checkCommitMessage, messageScriptProblems } from "./commit-msg.mjs";

function repo(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "qc-commit-guard-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const globalConfig = path.join(root, "fixture-global-config");
  writeFileSync(globalConfig, "");
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "pipe", encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: "1" } });
  git("init", "-q");
  git("config", "user.name", "Guard Test");
  git("config", "user.email", "guard@example.test");
  const put = (file, content) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  };
  const commit = () => { git("add", "--all"); git("commit", "-qm", "test: fixture"); };
  return { root, git, put, commit };
}

for (const [name, message, count] of [
  ["Japanese subject", "fix: \u5199\u771f\u3092\u4fdd\u5b58", 1],
  ["English message", "An English subject\n\nRole: Admin", 0],
  ["Japanese body", "fix: save the photo\n\n\u5199\u771f\u3092\u4fdd\u5b58", 1],
  ["Japanese comments", "fix: save the photo\n\n# \u5199\u771f\u3092\u4fdd\u5b58", 1],
  ["Japanese hash subject", "# \u5199\u771f\u3092\u4fdd\u5b58", 1],
  ["quoted Japanese UI", "fix: save the photo\n\nChange `\u5199\u771f\u3092\u4fdd\u5b58` to `Save photo`.", 0],
  ["multiple Japanese lines", "fix: \u5199\u771f\n\n\u4fdd\u5b58", 2],
]) test(`a run scans the commit message: ${name}`, (t) => {
  const r = repo(t);
  r.put("base.md", "safe\n");
  r.commit();
  const before = guardHead(r.root);
  r.git("commit", "--allow-empty", "--cleanup=verbatim", "-qm", message);
  assert.deepEqual(checkRunCommits(r.root, before, {}), Array.from({ length: count }, () => ({
    commit: guardHead(r.root), path: "(commit message)", rule: "commit-msg-english",
  })));
});

for (const [encoding, bytes, rule] of [
  ["EUC-JP", "a4a2", "commit-msg-english"],
  ["Shift_JIS", "82a0", "commit-msg-english"],
  ["CP932", null],
  ["CP932", "8eca905e", "commit-msg-english"],
  ["CP932", "81", "commit-msg-encoding"],
  ["ISO-2022-JP", "1b244224221b2842", "commit-msg-english"],
  ["ISO-8859-1", null],
  ["x-unknown", "ff", "commit-msg-encoding"],
  ["x-unknown", null],
  ["UTF-8", null],
  ["uTf-8", null],
  ["utf8", null],
]) test(`run and both push scans enforce the declared encoding: ${encoding}`, (t) => {
  const r = repo(t);
  r.put("base.md", "safe\n");
  r.commit();
  const before = guardHead(r.root);
  const tree = r.git("rev-parse", "HEAD^{tree}").trim();
  const header = `tree ${tree}\nparent ${before}\nauthor Guard <guard@example.test> 1700000000 +0000\ncommitter Guard <guard@example.test> 1700000000 +0000\nencoding ${encoding}\n\n`;
  const message = bytes ? Buffer.concat([Buffer.from("fix: "), Buffer.from(bytes, "hex"), Buffer.from("\n")]) : Buffer.from("fix: save the photo\n");
  const oid = execFileSync("git", ["hash-object", "-t", "commit", "-w", "--stdin"], {
    cwd: r.root, input: Buffer.concat([Buffer.from(header), message]), encoding: "utf8",
  }).trim();
  r.git("update-ref", "HEAD", oid);
  const findings = rule ? [{ commit: oid, path: "(commit message)", rule }] : [];
  assert.deepEqual(checkRunCommits(r.root, before, {}), findings);
  for (const remote of [before, "0".repeat(40)]) {
    const lines = [];
    assert.equal(runCommitGuard({ ...defaults, root: r.root }, {
      argv: ["--push", oid, remote], env: {}, say: (line) => lines.push(line),
    }), rule ? 4 : 0);
    assert.deepEqual(lines, rule ? [`qc commit-guard: guard refused: ${oid} (commit message): ${rule}`] : []);
  }
});

test("valid UTF-8 replacement text passes run and both push scans", (t) => {
  const r = repo(t);
  r.put("base.md", "safe\n");
  r.commit();
  const before = guardHead(r.root);
  r.git("commit", "--allow-empty", "-qm", "fix: explain the � character");
  const oid = guardHead(r.root);
  assert.deepEqual(checkRunCommits(r.root, before, {}), []);
  for (const remote of [before, "0".repeat(40)]) {
    const lines = [];
    assert.equal(runCommitGuard({ ...defaults, root: r.root }, {
      argv: ["--push", oid, remote], env: {}, say: (line) => lines.push(line),
    }), 0);
    assert.deepEqual(lines, []);
  }
});

test("escaped backticks leave Japanese text visible to every scan", (t) => {
  const r = repo(t);
  r.put("base.md", "safe\n");
  r.commit();
  const before = guardHead(r.root);
  r.git("commit", "--allow-empty", "-qm", "fix: \\`\u5199\u771f\\`");
  const oid = guardHead(r.root);
  assert.deepEqual(checkRunCommits(r.root, before, {}), [
    { commit: oid, path: "(commit message)", rule: "commit-msg-english" },
  ]);
  for (const remote of [before, "0".repeat(40)]) {
    const lines = [];
    assert.equal(runCommitGuard({ ...defaults, root: r.root }, {
      argv: ["--push", oid, remote], env: {}, say: (line) => lines.push(line),
    }), 4);
    assert.deepEqual(lines, [`qc commit-guard: guard refused: ${oid} (commit message): commit-msg-english`]);
  }
});

test("a push scan refuses a Japanese commit message with exit 4", (t) => {
  const r = repo(t);
  r.put("base.md", "safe\n");
  r.commit();
  const before = guardHead(r.root);
  r.git("commit", "--allow-empty", "-qm", "fix: \u5199\u771f\u3092\u4fdd\u5b58");
  const lines = [];
  assert.equal(runCommitGuard({ ...defaults, root: r.root }, {
    argv: ["--push", guardHead(r.root), before], env: {}, say: (line) => lines.push(line),
  }), 4);
  assert.deepEqual(lines, [`qc commit-guard: guard refused: ${guardHead(r.root)} (commit message): commit-msg-english`]);
});

test("matching backtick runs allow Japanese UI text", async () => {
  for (const message of ["fix: change ``\u5199\u771f` label``", "fix: change ```\u5199\u771f`` label```", "fix: change ``\u5199\u771f``"]) {
    assert.deepEqual(messageScriptProblems(message), []);
    assert.deepEqual(await checkCommitMessage(message, {}, null), []);
  }
  assert.equal(messageScriptProblems("fix: ``\u5199\u771f`").length, 1);
});

test("role precedes English within each line and diagnostics follow line order", async () => {
  const problems = await checkCommitMessage("fix: save\n\nRole: \u5199\u771f\n\u5199\u771f\nRole: Admin", {}, null);
  assert.deepEqual(problems.map(({ rule, detail }) => [rule, detail.match(/line (\d+)/)[1]]),
    [["role", "3"], ["english", "3"], ["english", "4"], ["role", "5"]]);
});

test("signed English objects pass run and push scans despite signature display config", (t) => {
  const r = repo(t);
  r.put("base.md", "safe\n");
  r.commit();
  const before = guardHead(r.root);
  const tree = r.git("rev-parse", "HEAD^{tree}").trim();
  const raw = `tree ${tree}\nparent ${before}\nauthor Guard <guard@example.test> 1700000000 +0000\ncommitter Guard <guard@example.test> 1700000000 +0000\ngpgsig -----BEGIN PGP SIGNATURE-----\n fake signature\n -----END PGP SIGNATURE-----\n\nfix: save the photo\n`;
  const oid = execFileSync("git", ["hash-object", "-t", "commit", "-w", "--stdin"], { cwd: r.root, input: raw, encoding: "utf8" }).trim();
  r.git("update-ref", "HEAD", oid);
  const stub = path.join(r.root, process.platform === "win32" ? "gpg-stub.cmd" : "gpg-stub");
  writeFileSync(stub, process.platform === "win32" ? "@echo signature display 1>&2\r\n@exit /b 1\r\n" : "#!/bin/sh\necho signature display >&2\nexit 1\n", { mode: 0o755 });
  r.git("config", "gpg.program", stub);
  r.git("config", "log.showSignature", "true");
  r.git("config", "format.pretty", "raw");
  r.git("config", "i18n.logOutputEncoding", "UTF-16");
  r.git("notes", "add", "-m", "\u5199\u771f");
  r.git("config", "notes.displayRef", "refs/notes/commits");
  assert.deepEqual(checkRunCommits(r.root, before, {}), []);
  assert.equal(runCommitGuard({ ...defaults, root: r.root }, { argv: ["--push", oid, before], env: {}, say: () => {} }), 0);
});
