// Vendored from architecture-harness 0.37.0 (templates/vendor/size/size-ratchet.mjs). Do not edit. Check with: pnpm kit:drift
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BASELINE = "size-baseline.json";
const EXCEPTIONS = "size-exceptions.json";
const DEFAULTS = {
  limit: 800,
  include: ["**/*.ts", "**/*.tsx", "**/*.mts", "**/*.mjs", "**/*.dart"],
  exclude: ["**/*.d.ts", "**/*.g.dart", "**/*.freezed.dart", "**/generated/**", "node_modules/**"],
};
const SETTINGS = ["limit", "include", "exclude"];
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const GRACE_DAYS = 30;
const USAGE = "usage: node size-ratchet.mjs <check|baseline> --base <ref> [--date-ref <commit>]";

class InputError extends Error {}

const defaultSay = (line) => process.stdout.write(line + "\n");

export function countLines(text) {
  let count = 0;
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) count += 1;
  return text.length > 0 && !text.endsWith("\n") ? count + 1 : count;
}

export function matchGlob(pattern, file) {
  let source = "";
  for (let at = 0; at < pattern.length; at += 1) {
    const rest = pattern.slice(at);
    if (rest.startsWith("**/")) { source += "(?:.*/)?"; at += 2; }
    else if (rest === "/**") { source += "/.+"; at += 2; }
    else if (rest.startsWith("**")) { source += ".*"; at += 1; }
    else if (rest[0] === "*") source += "[^/]*";
    else if (rest[0] === "?") source += "[^/]";
    else source += rest[0].replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");
  }
  return new RegExp("^" + source + "$", "s").test(file);
}

function git(cwd, args) {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28 });
  } catch (error) {
    const reason = String(error.stderr || error.message).trim().split("\n")[0];
    throw new InputError("git " + args.join(" ") + ": failed: " + reason);
  }
}

function parseBaseline(text, where) {
  let data;
  try { data = JSON.parse(text); } catch (error) { throw new InputError(BASELINE + " (" + where + "): not valid JSON: " + error.message); }
  const isStrings = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");
  const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  const result = { ...DEFAULTS, files: {}, ...(isObject(data) ? data : {}) };
  const counts = Object.values(result.files);
  if (!isObject(data) || !Number.isInteger(result.limit) || !isStrings(result.include) || !isStrings(result.exclude) || !isObject(result.files) || !counts.every(Number.isInteger)) {
    throw new InputError(BASELINE + " (" + where + "): needs limit (integer), include and exclude (string arrays) and files (path to integer)");
  }
  return { limit: result.limit, include: result.include, exclude: result.exclude, files: result.files };
}

function readCommitted(cwd, ref, file) {
  const listed = git(cwd, ["ls-tree", "-z", ref, "--", file]);
  return listed === "" ? null : git(cwd, ["show", ref + ":" + file]);
}

export function loadBaseline(ref, cwd) {
  const file = path.join(cwd, BASELINE);
  const text = ref === null ? (existsSync(file) ? readFileSync(file, "utf8") : null) : readCommitted(cwd, ref, BASELINE);
  return text === null ? null : parseBaseline(text, ref === null ? "working tree" : ref);
}

function isDate(text) {
  const time = Date.parse(text + "T00:00:00Z");
  return DATE_PATTERN.test(text) && !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === text;
}

function parseExceptions(text) {
  let data;
  try { data = JSON.parse(text); } catch (error) { throw new InputError(EXCEPTIONS + ": not valid JSON: " + error.message); }
  if (!Array.isArray(data)) throw new InputError(EXCEPTIONS + ": must be an array of entries");
  return data.map((entry, index) => {
    const bad = (why) => new InputError(EXCEPTIONS + " entry " + index + ": " + why);
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) throw bad("must be an object");
    for (const key of ["file", "reason", "until", "decidedBy"]) if (typeof entry[key] !== "string" || entry[key] === "") throw bad(key + " must be a non-empty string");
    if (!Number.isInteger(entry.maxLines) || entry.maxLines < 1) throw bad("maxLines must be a positive integer");
    if (!isDate(entry.until)) throw bad("until must be a date as YYYY-MM-DD");
    return { file: entry.file, maxLines: entry.maxLines, reason: entry.reason, until: entry.until, decidedBy: entry.decidedBy };
  });
}

function loadExceptions(cwd, ref) {
  const file = path.join(cwd, EXCEPTIONS);
  const text = ref === null ? (existsSync(file) ? readFileSync(file, "utf8") : null) : readCommitted(cwd, ref, EXCEPTIONS);
  return text === null ? [] : parseExceptions(text);
}

export function allowedCount(file, baseAtMerge, exceptions, date, renames) {
  const active = exceptions.filter((entry) => entry.file === file && entry.until >= date);
  if (active.length > 0) return { allowed: Math.max(...active.map((entry) => entry.maxLines)), source: "exception" };
  const entry = baseAtMerge.files[renames.get(file) ?? file];
  return entry === undefined ? { allowed: baseAtMerge.limit, source: "limit" } : { allowed: entry, source: "baseline" };
}

function readRenames(cwd, mergeBase) {
  const tokens = git(cwd, ["diff", "--find-renames", "--name-status", "-z", mergeBase]).split("\0");
  const renames = new Map();
  for (let at = 0; at < tokens.length; at += 1) {
    if (/^[RC]/.test(tokens[at])) { if (tokens[at][0] === "R") renames.set(tokens[at + 2], tokens[at + 1]); at += 2; }
    else at += 1;
  }
  return renames;
}

function countFiles(cwd, settings) {
  const counts = new Map();
  for (const file of git(cwd, ["ls-files", "-z"]).split("\0")) {
    if (file === "" || !settings.include.some((glob) => matchGlob(glob, file)) || settings.exclude.some((glob) => matchGlob(glob, file))) continue;
    const full = path.join(cwd, file);
    if (existsSync(full) && lstatSync(full).isFile()) counts.set(file, countLines(readFileSync(full, "utf8")));
  }
  return counts;
}

function untrackedOverLimit(cwd, settings) {
  const notes = [];
  for (const file of git(cwd, ["ls-files", "--others", "--exclude-standard", "-z"]).split("\0")) {
    if (file === "" || !settings.include.some((glob) => matchGlob(glob, file)) || settings.exclude.some((glob) => matchGlob(glob, file))) continue;
    const full = path.join(cwd, file);
    if (!existsSync(full) || !lstatSync(full).isFile()) continue;
    const count = countLines(readFileSync(full, "utf8"));
    if (count > settings.limit) notes.push("size-ratchet: note: " + file + " has " + count + " lines and is not tracked by git, so it is not counted. Run git add first.");
  }
  return notes.sort();
}

function expectedFiles(context) {
  const { base, headCounts: counts, exceptions, date, renames, headSettings: settings } = context;
  const files = {};
  for (const [file, count] of counts) {
    if (count <= settings.limit) continue;
    const covered = base !== null && exceptions.some((entry) => entry.file === file && entry.until >= date);
    const entry = base?.files[renames.get(file) ?? file];
    if (!covered) files[file] = count;
    else if (entry !== undefined) files[file] = Math.min(count, entry);
  }
  return files;
}

function readContext(options) {
  if (typeof options.base !== "string" || options.base === "" || options.base.startsWith("-")) throw new InputError("--base needs a ref");
  const dateRef = options.dateRef ?? "HEAD";
  if (dateRef.startsWith("-")) throw new InputError("--date-ref needs a commit");
  const cwd = git(options.cwd ?? process.cwd(), ["rev-parse", "--show-toplevel"]).trim();
  let mergeBase;
  try {
    mergeBase = git(cwd, ["merge-base", "HEAD", options.base]).trim();
  } catch {
    mergeBase = "";
  }
  if (mergeBase === "") throw new InputError("no merge base between HEAD and " + options.base + ". In CI, set fetch-depth: 0 on the checkout step and fetch the base ref.");
  const date = git(cwd, ["log", "-1", "--format=%cs", dateRef, "--"]).trim();
  const base = loadBaseline(mergeBase, cwd);
  const head = loadBaseline(null, cwd);
  const settings = base ?? head ?? DEFAULTS;
  const headSettings = head ?? settings;
  const exceptions = loadExceptions(cwd, null);
  const renames = base === null ? new Map() : readRenames(cwd, mergeBase);
  const counts = countFiles(cwd, settings);
  const sameSettings = SETTINGS.every((name) => JSON.stringify(settings[name]) === JSON.stringify(headSettings[name]));
  const headCounts = sameSettings ? counts : countFiles(cwd, headSettings);
  return { cwd, mergeBase, date, base, head, settings, headSettings, exceptions, renames, counts, headCounts };
}

function changedSettings(context) {
  if (context.base === null || context.head === null) return [];
  return SETTINGS.filter((name) => JSON.stringify(context.base[name]) !== JSON.stringify(context.head[name]))
    .map((name) => ({ name, before: JSON.stringify(context.base[name]), after: JSON.stringify(context.head[name]) }));
}

function changedExceptions(context) {
  let before = [];
  try { before = loadExceptions(context.cwd, context.mergeBase); } catch (error) { if (!(error instanceof InputError)) throw error; }
  const known = new Set(before.map((entry) => JSON.stringify(entry)));
  return context.exceptions.filter((entry) => !known.has(JSON.stringify(entry)));
}

function mergeBaseCount(context, file) {
  const text = readCommitted(context.cwd, context.mergeBase, file);
  return text === null ? undefined : countLines(text);
}

function evaluate(context) {
  const { base, head, counts, headCounts, exceptions, date, renames, settings } = context;
  const expected = expectedFiles(context);
  const entries = head?.files ?? {};
  const failures = [];
  const names = [...new Set([...counts.keys(), ...headCounts.keys(), ...Object.keys(entries)])].sort();
  for (const file of names) {
    const actual = counts.get(file);
    let grew = false;
    if (actual !== undefined && base !== null) {
      const { allowed } = allowedCount(file, base, exceptions, date, renames);
      for (const entry of exceptions) if (entry.file === file && entry.until < date) failures.push({ rule: "expired", file, allowed, actual });
      grew = actual > allowed;
      if (grew) failures.push({ rule: "growth", file, allowed, actual });
    }
    const found = entries[file] ?? null;
    const wanted = expected[file] ?? null;
    if (found !== wanted && !grew) failures.push({ rule: "stale", file, found, expected: wanted });
    if (found !== null && base !== null) {
      const origin = renames.get(file) ?? file;
      const before = base.files[origin];
      if ((before === undefined || found > before) && !(found <= (mergeBaseCount(context, origin) ?? -1))) failures.push({ rule: "self-raise", file, allowed: before ?? null, actual: found });
    }
  }
  return { failures, settings };
}

function describeFailure(failure) {
  const head = "size-ratchet: FAIL " + failure.rule + " " + failure.file + ": ";
  if (failure.rule === "stale") return head + "baseline has " + (failure.found ?? "absent") + ", size:baseline writes " + (failure.expected ?? "absent");
  return head + "allowed " + (failure.allowed ?? "none") + ", actual " + failure.actual;
}

function addDays(date, days) {
  const next = new Date(date + "T00:00:00Z");
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

function sayOptions(say, failures, date) {
  say("size-ratchet: options:");
  say("size-ratchet: 1. Split the file. If split.config.json names it, run node script/split/census.mjs, then node script/split/plan.mjs.");
  say("size-ratchet: 2. Remove the growth from the branch.");
  say("size-ratchet: 3. Add an exception to " + EXCEPTIONS + ". Fill in reason and decidedBy:");
  for (const failure of failures.filter((item) => item.rule === "growth")) {
    const entry = { file: failure.file, maxLines: failure.actual, reason: "<fill in>", until: addDays(date, GRACE_DAYS), decidedBy: "<fill in>" };
    say("size-ratchet: " + JSON.stringify(entry));
  }
}

function writeSummary(path, context, settingChanges, exceptionChanges) {
  const cell = (value) => String(value).replace(/\|/g, "\\|").replace(/\s+/g, " ");
  const table = (entries) => entries.length === 0 ? ["None.", ""] : [
    "| file | maxLines | until | decidedBy | reason |", "| --- | --- | --- | --- | --- |",
    ...entries.map((entry) => "| " + [entry.file, entry.maxLines, entry.until, entry.decidedBy, entry.reason].map(cell).join(" | ") + " |"), "",
  ];
  const active = context.exceptions.filter((entry) => entry.until >= context.date);
  const settings = settingChanges.length === 0 ? ["None.", ""] : [...settingChanges.map((item) => "- " + item.name + ": " + cell(item.before) + " -> " + cell(item.after) + " (rules 1 and 2 use the merge-base value)"), ""];
  appendFileSync(path, ["## Size ratchet", "", "### Active exceptions", "", ...table(active), "### Changed exceptions", "", ...table(exceptionChanges), "### Changed settings", "", ...settings].join("\n") + "\n");
}

function guard(say, work) {
  try {
    return work();
  } catch (error) {
    say("size-ratchet: " + (error instanceof InputError ? error.message : "unexpected error: " + error.message));
    return null;
  }
}

export function check(options) {
  const say = options.say ?? defaultSay;
  const summary = "summary" in options ? options.summary : process.env.GITHUB_STEP_SUMMARY;
  return guard(say, () => {
    const context = readContext(options);
    for (const note of untrackedOverLimit(context.cwd, context.headSettings)) say(note);
    const settingChanges = changedSettings(context);
    for (const item of settingChanges) say("size-ratchet: setting " + item.name + " changed on this branch: " + item.before + " -> " + item.after + " (rules 1 and 2 use the merge-base value)");
    const { failures } = evaluate(context);
    for (const failure of failures) say(describeFailure(failure));
    if (failures.length > 0) sayOptions(say, failures, context.date);
    else say("size-ratchet: ok, " + context.counts.size + " files counted");
    if (summary) writeSummary(summary, context, settingChanges, changedExceptions(context));
    return { exitCode: failures.length > 0 ? 1 : 0, failures };
  }) ?? { exitCode: 2, failures: [] };
}

export function baseline(options) {
  const say = options.say ?? defaultSay;
  return guard(say, () => {
    const context = readContext(options);
    for (const note of untrackedOverLimit(context.cwd, context.headSettings)) say(note);
    const files = Object.fromEntries(Object.entries(expectedFiles(context)).sort(([a], [b]) => (a < b ? -1 : 1)));
    const kept = context.head ?? context.settings;
    const text = JSON.stringify({ limit: kept.limit, include: kept.include, exclude: kept.exclude, files }, null, 2) + "\n";
    writeFileSync(path.join(context.cwd, BASELINE), text);
    say("size-ratchet: wrote " + BASELINE + " with " + Object.keys(files).length + " files over the limit");
    return { exitCode: 0, files };
  }) ?? { exitCode: 2, files: {} };
}

function parseArguments(argv) {
  const [mode, ...rest] = argv;
  const flags = {};
  for (let at = 0; at < rest.length; at += 1) {
    const match = /^--(base|date-ref)(?:=(.*))?$/.exec(rest[at]);
    if (!match) return null;
    flags[match[1]] = match[2] ?? rest[++at];
  }
  return ["check", "baseline"].includes(mode) && flags.base ? { mode, base: flags.base, dateRef: flags["date-ref"] } : null;
}

const isMain = () => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};

if (isMain()) {
  const parsed = parseArguments(process.argv.slice(2));
  if (parsed === null) {
    defaultSay("size-ratchet: " + USAGE);
    process.exit(2);
  }
  const options = { base: parsed.base, ...(parsed.dateRef === undefined ? {} : { dateRef: parsed.dateRef }) };
  process.exit((parsed.mode === "check" ? check(options) : baseline(options)).exitCode);
}
