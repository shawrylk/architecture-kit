import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const STAMP_START = "// Vendored from architecture-harness ";
const STAMP_VERSION = /^\/\/ Vendored from architecture-harness (\S+) \(/;
const defaultTemplates = new URL("../../templates/vendor", import.meta.url);
const defaultPackage = new URL("../../package.json", import.meta.url);

export const VENDOR_USAGE = "usage: qc vendor <pack...> [--check]";

export function stampLine(version, templatePath) {
  return `${STAMP_START}${version} (${templatePath}). Do not edit. Check with: pnpm kit:drift`;
}

const unsafe = (value) => typeof value !== "string" || value === "" || path.isAbsolute(value) || value.split(/[\\/]/).includes("..");

function loadManifest(templatesDir, pack) {
  const where = `qc vendor: manifest of pack ${pack}`;
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(path.join(templatesDir, pack, "manifest.json"), "utf8"));
  } catch (error) {
    throw new Error(`${where} is unreadable: ${error.message}`);
  }
  if (!Array.isArray(manifest?.files)) throw new Error(`${where} needs a "files" array`);
  return manifest.files.map((entry, index) => {
    const repoOwned = entry?.repoOwned === true;
    if (unsafe(entry?.to) || (!repoOwned && unsafe(entry?.from))) throw new Error(`${where}: entry ${index} needs relative "from" and "to" paths`);
    if (entry.to.endsWith(".json") && !repoOwned) throw new Error(`${where}: entry ${index} (${entry.to}) is JSON and needs "repoOwned": true`);
    if (repoOwned) return { to: entry.to, repoOwned: true, source: null, templatePath: null };
    const source = path.join(templatesDir, pack, entry.from);
    if (!existsSync(source)) throw new Error(`${where}: entry ${index} names a missing template ${entry.from}`);
    return { to: entry.to, repoOwned: false, source, templatePath: `templates/vendor/${pack}/${entry.from}` };
  });
}

function stampOf(file) {
  try {
    const head = readFileSync(file, "utf8").split("\n", 1)[0];
    return head.startsWith(STAMP_START) ? STAMP_VERSION.exec(head)?.[1] ?? "" : null;
  } catch {
    return null;
  }
}

const knownPacks = (templatesDir) => (existsSync(templatesDir) ? readdirSync(templatesDir, { withFileTypes: true }) : [])
  .filter((item) => item.isDirectory() && existsSync(path.join(templatesDir, item.name, "manifest.json")))
  .map((item) => item.name).sort();

export function runVendor(args, options = {}) {
  const say = options.say ?? console.log;
  const cwd = options.cwd ?? process.cwd();
  const version = options.version ?? JSON.parse(readFileSync(defaultPackage, "utf8")).version;
  const templatesDir = options.templatesDir ?? fileURLToPath(defaultTemplates);
  const check = args.includes("--check");
  const asked = args.filter((arg) => arg !== "--check");
  const flag = asked.find((arg) => arg.startsWith("-"));
  if (flag || asked.length === 0) {
    say(flag ? `qc vendor: unknown flag ${flag}` : "qc vendor: name at least one pack");
    say(VENDOR_USAGE);
    return 2;
  }
  const known = knownPacks(templatesDir);
  const unknown = asked.filter((pack) => !known.includes(pack));
  if (unknown.length > 0) {
    say(`qc vendor: unknown pack ${unknown.join(", ")}. Known packs: ${known.join(", ")}`);
    return 2;
  }
  const manifests = new Map();
  try {
    for (const pack of known) manifests.set(pack, loadManifest(templatesDir, pack));
  } catch (error) {
    say(error.message);
    return 2;
  }
  const present = (pack) => manifests.get(pack).some((entry) => !entry.repoOwned && stampOf(path.join(cwd, entry.to)) !== null);
  const wanted = known.filter((pack) => asked.includes(pack) || present(pack));
  const files = wanted.flatMap((pack) => manifests.get(pack)).filter((entry) => !entry.repoOwned);
  if (check) return checkFiles(files, { cwd, version, say });
  const owned = wanted.flatMap((pack) => manifests.get(pack)).filter((entry) => entry.repoOwned);
  return writeFiles(files, { cwd, version, say, owned });
}

const expectedBytes = (entry, version) => Buffer.concat([Buffer.from(`${stampLine(version, entry.templatePath)}\n`), readFileSync(entry.source)]);

function writeFiles(files, { cwd, version, say, owned }) {
  const refused = files.filter((entry) => existsSync(path.join(cwd, entry.to)) && stampOf(path.join(cwd, entry.to)) === null);
  if (refused.length > 0) {
    for (const entry of refused) say(`qc vendor: ${entry.to} exists and has no stamp. Vendor refuses to overwrite it. Move it away first.`);
    return 1;
  }
  for (const entry of files) {
    mkdirSync(path.dirname(path.join(cwd, entry.to)), { recursive: true });
    writeFileSync(path.join(cwd, entry.to), expectedBytes(entry, version));
    say(`qc vendor: wrote ${entry.to} (${version})`);
  }
  for (const entry of owned) if (!existsSync(path.join(cwd, entry.to))) say(`qc vendor: ${entry.to} is missing. The repository owns it. Create it.`);
  return 0;
}

function checkFiles(files, { cwd, version, say }) {
  const stamps = new Map();
  const problems = [];
  for (const entry of files) {
    const file = path.join(cwd, entry.to);
    if (!existsSync(file)) { problems.push(`qc vendor: ${entry.to} is missing`); continue; }
    if (!statSync(file).isFile()) { problems.push(`qc vendor: ${entry.to} is not a file`); continue; }
    const stamp = stampOf(file);
    if (stamp !== null) stamps.set(entry.to, stamp);
    if (!readFileSync(file).equals(expectedBytes(entry, version))) {
      problems.push(`qc vendor: ${entry.to} differs from the template (stamp ${stamp ?? "none"}, kit ${version})`);
    }
  }
  if (new Set(stamps.values()).size > 1) {
    problems.push("qc vendor: version mismatch", ...[...stamps].map(([to, stamped]) => `  ${to} ${stamped}`));
  }
  if (problems.length === 0) say(`qc vendor: ${files.length} files match kit ${version}`);
  for (const line of problems) say(line);
  return problems.length === 0 ? 0 : 1;
}
