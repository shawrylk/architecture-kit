// The planted-defect list can only grow. This script fails when an id of the merge base is missing at HEAD.
// Usage: node scripts/planted-defects-ratchet.mjs --base <ref>
// Exit codes: 0 pass, 1 an id is missing, 2 bad input.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const LIST_PATH = "packages/qc-harness/src/vendor/planted-defects.json";
const USAGE = "usage: node planted-defects-ratchet.mjs --base <ref>";

class InputError extends Error {}

const git = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 });

// Returns the text of the list at a commit, or undefined when the commit has no list.
function listAt(cwd, commit) {
  try {
    git(cwd, ["cat-file", "-e", commit + ":" + LIST_PATH]);
  } catch {
    return undefined;
  }
  return git(cwd, ["show", commit + ":" + LIST_PATH]);
}

function idsOf(text, commit) {
  if (text === undefined) return undefined;
  let list;
  try {
    list = JSON.parse(text);
  } catch (error) {
    throw new InputError(LIST_PATH + " at " + commit + " is not valid JSON: " + error.message);
  }
  if (!Array.isArray(list) || list.some((entry) => typeof entry?.id !== "string")) {
    throw new InputError(LIST_PATH + " at " + commit + " must be an array of entries with a string id");
  }
  return list.map((entry) => entry.id);
}

// Compares the ids at the merge base with the ids at HEAD. The ratchet reads only the id values.
export function ratchet({ base, cwd = process.cwd(), say = console.log }) {
  if (!base) throw new InputError("--base needs a ref");
  let mergeBase;
  try {
    mergeBase = git(cwd, ["merge-base", "HEAD", base]).trim();
  } catch (error) {
    const reason = String(error.stderr || error.message).trim().split("\n")[0];
    throw new InputError("no merge base of HEAD and " + base + (reason ? ": " + reason : ""));
  }
  const baseIds = idsOf(listAt(cwd, mergeBase), mergeBase);
  const headIds = idsOf(listAt(cwd, "HEAD"), "HEAD") ?? [];
  if (baseIds === undefined) {
    say("planted-defects-ratchet: no list at the merge base. The ids at HEAD: " + (headIds.join(", ") || "none"));
    return { exitCode: 0, missing: [] };
  }
  const headCounts = new Map();
  for (const id of headIds) headCounts.set(id, (headCounts.get(id) ?? 0) + 1);
  const missing = [];
  for (const id of baseIds) {
    const count = headCounts.get(id) ?? 0;
    if (count > 0) headCounts.set(id, count - 1);
    else missing.push(id);
  }
  for (const id of missing) say("planted-defects-ratchet: FAIL missing: " + id + " is in the list at the merge base and not at HEAD");
  if (missing.length > 0) return { exitCode: 1, missing };
  say("planted-defects-ratchet: ok, " + headIds.length + " ids at HEAD, " + baseIds.length + " at the merge base");
  return { exitCode: 0, missing };
}

function main(argv) {
  let base;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--base") base = argv[(i += 1)];
    else throw new InputError("unknown argument " + argv[i]);
  }
  return ratchet({ base }).exitCode;
}

const isMain = () => {
  try {
    return process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
};

if (isMain()) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    console.log("planted-defects-ratchet: " + error.message);
    console.log(USAGE);
    process.exitCode = 2;
  }
}
