import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Node, ts, SyntaxKind } from "ts-morph";

const CONFIG_FILE = "split.config.json";
const CLASS_STRING_KEYS = ["file", "className", "targetDir", "defineHelper", "routeGlob"];
const CLASS_ARRAY_KEYS = ["stop", "schemaModules"];
const MODULE_FORBIDDEN = ["className", "defineHelper", "schemaModules", "routeGlob"];
const SHARED_STRING_KEYS = ["stepsDir", "sizeScript"];

export class SplitInputError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "SplitInputError";
  }
}

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isNonEmptyString = (value) => typeof value === "string" && value.length > 0;
const isStringArray = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");

function parseTargetEntry(data, prefix, sharedTsconfig, problems) {
  const mode = data.mode ?? "class";
  if (mode !== "class" && mode !== "module") {
    problems.push(`${prefix}mode must be "class" or "module"`);
    return null;
  }
  if (mode === "module") {
    for (const key of MODULE_FORBIDDEN) {
      if (data[key] !== undefined) problems.push(`${prefix}${key} is forbidden in module mode`);
    }
    for (const key of ["file", "targetDir"]) {
      if (!isNonEmptyString(data[key])) problems.push(`${prefix}${key} must be a non-empty string`);
    }
    if (!isStringArray(data.stop)) problems.push(`${prefix}stop must be an array of strings`);
    return {
      mode: "module",
      file: data.file,
      targetDir: data.targetDir,
      stop: Array.isArray(data.stop) ? [...data.stop] : [],
      tsconfig: sharedTsconfig === undefined ? null : sharedTsconfig,
    };
  }
  for (const key of CLASS_STRING_KEYS) {
    if (!isNonEmptyString(data[key])) problems.push(`${prefix}${key} must be a non-empty string`);
  }
  for (const key of CLASS_ARRAY_KEYS) {
    if (!isStringArray(data[key])) problems.push(`${prefix}${key} must be an array of strings`);
  }
  return {
    mode: "class",
    file: data.file,
    className: data.className,
    stop: Array.isArray(data.stop) ? [...data.stop] : [],
    targetDir: data.targetDir,
    defineHelper: data.defineHelper,
    schemaModules: Array.isArray(data.schemaModules) ? [...data.schemaModules] : [],
    routeGlob: data.routeGlob,
    tsconfig: sharedTsconfig === undefined ? "tsconfig.json" : sharedTsconfig,
  };
}

function parseCommitMessages(data, hasClass, problems) {
  if (!isPlainObject(data)) {
    problems.push(hasClass ? "commitMessages must be an object with rewrite and move strings" : "commitMessages must be an object with a move string");
    return null;
  }
  if (hasClass) {
    if (!isNonEmptyString(data.rewrite)) problems.push("commitMessages.rewrite must be a non-empty string");
    if (!isNonEmptyString(data.move)) problems.push("commitMessages.move must be a non-empty string");
    return { rewrite: data.rewrite, move: data.move };
  }
  if (data.rewrite !== undefined) problems.push("commitMessages.rewrite is forbidden in module mode");
  if (!isNonEmptyString(data.move)) problems.push("commitMessages.move must be a non-empty string");
  return { move: data.move };
}

export function loadConfig(root) {
  const filePath = path.join(root, CONFIG_FILE);
  if (!existsSync(filePath)) {
    throw new SplitInputError(`${CONFIG_FILE}: file not found in ${root}`);
  }
  let data;
  try {
    data = JSON.parse(readFileSync(filePath, "utf8"));
  } catch (error) {
    throw new SplitInputError(`${CONFIG_FILE}: not valid JSON: ${error.message}`);
  }
  if (!isPlainObject(data)) {
    throw new SplitInputError(`${CONFIG_FILE}: must be a JSON object`);
  }
  const problems = [];
  for (const key of SHARED_STRING_KEYS) {
    if (!isNonEmptyString(data[key])) problems.push(`${key} must be a non-empty string`);
  }
  if (!isStringArray(data.alsoAllowed)) problems.push("alsoAllowed must be an array of strings");
  let sharedTsconfig;
  if ("tsconfig" in data) {
    if (data.tsconfig !== null && !isNonEmptyString(data.tsconfig)) {
      problems.push("tsconfig must be null or a non-empty string");
    } else {
      sharedTsconfig = data.tsconfig;
    }
  }
  if (data.targets !== undefined && data.file !== undefined) {
    problems.push("cannot set both file and targets");
  }
  if (data.targets !== undefined) {
    if (!isPlainObject(data.targets) || Object.keys(data.targets).length === 0) {
      problems.push("targets must be a non-empty object");
    }
    const targets = {};
    if (isPlainObject(data.targets)) {
      for (const [name, entry] of Object.entries(data.targets)) {
        if (!isPlainObject(entry)) {
          problems.push(`targets.${name} must be an object`);
          continue;
        }
        const parsed = parseTargetEntry(entry, `targets.${name}.`, sharedTsconfig, problems);
        if (parsed) targets[name] = parsed;
      }
    }
    const hasClass = Object.values(targets).some((entry) => entry.mode === "class");
    const commitMessages = parseCommitMessages(data.commitMessages, hasClass, problems);
    if (problems.length > 0) throw new SplitInputError(`${CONFIG_FILE}: ${problems.join("; ")}`);
    return {
      stepsDir: data.stepsDir,
      sizeScript: data.sizeScript,
      alsoAllowed: [...data.alsoAllowed],
      tsconfig: sharedTsconfig === undefined ? (hasClass ? "tsconfig.json" : null) : sharedTsconfig,
      commitMessages,
      targets,
    };
  }
  const target = parseTargetEntry(data, "", sharedTsconfig, problems);
  const commitMessages = parseCommitMessages(data.commitMessages, (target?.mode ?? "class") === "class", problems);
  if (problems.length > 0) throw new SplitInputError(`${CONFIG_FILE}: ${problems.join("; ")}`);
  return {
    ...target,
    stepsDir: data.stepsDir,
    sizeScript: data.sizeScript,
    alsoAllowed: [...data.alsoAllowed],
    commitMessages,
  };
}

export function resolveTarget(config, targetName) {
  if (config.targets) {
    const keys = Object.keys(config.targets);
    let picked = targetName;
    if (picked === undefined) {
      if (keys.length === 1) picked = keys[0];
      else throw new SplitInputError(`--target <name> is required. Known targets: ${keys.join(", ")}`);
    }
    const entry = config.targets[picked];
    if (!entry) throw new SplitInputError(`unknown target ${picked}. Known targets: ${keys.join(", ")}`);
    return {
      ...entry,
      target: picked,
      stepsDir: config.stepsDir,
      sizeScript: config.sizeScript,
      alsoAllowed: [...config.alsoAllowed],
      commitMessages: config.commitMessages,
    };
  }
  if (targetName !== undefined) {
    throw new SplitInputError(`${CONFIG_FILE} has no targets map; remove --target`);
  }
  return { ...config, target: null };
}

export const lf = (value) => value.replace(/\r\n/g, "\n");

export function scanTokens(text) {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, lf(text));
  const tokens = [];
  while (scanner.scan() !== SyntaxKind.EndOfFileToken) {
    tokens.push(scanner.getTokenText());
  }
  return tokens;
}

export function firstDiff(a, b) {
  const limit = Math.min(a.length, b.length);
  for (let i = 0; i < limit; i += 1) {
    if (a[i] !== b[i]) {
      const left = JSON.stringify(a.slice(Math.max(0, i - 4), i + 5).join(" "));
      const right = JSON.stringify(b.slice(Math.max(0, i - 4), i + 5).join(" "));
      return `${i} (${left} vs ${right})`;
    }
  }
  if (a.length === b.length) return null;
  const left = JSON.stringify(a.slice(Math.max(0, limit - 4), limit + 5).join(" "));
  const right = JSON.stringify(b.slice(Math.max(0, limit - 4), limit + 5).join(" "));
  return `${limit} (length ${a.length} vs ${b.length}: ${left} vs ${right})`;
}

export function declName(statement) {
  if (Node.isVariableStatement(statement)) {
    return statement.getDeclarations()[0]?.getName();
  }
  return typeof statement.getName === "function" ? statement.getName() : undefined;
}

// Returns every top-level binding name declared by a statement.
export function declNames(statement) {
  if (Node.isVariableStatement(statement)) {
    return statement.getDeclarations().map((decl) => decl.getName()).filter(Boolean);
  }
  const name = typeof statement.getName === "function" ? statement.getName() : undefined;
  return name ? [name] : [];
}

// Reports whether a top-level statement uses any export default form.
export function isDefaultExport(statement) {
  if (Node.isExportAssignment(statement) && !statement.isExportEquals()) return true;
  if (typeof statement.isDefaultExport === "function" && statement.isDefaultExport()) return true;
  if (Node.isExportDeclaration(statement)) {
    return statement
      .getNamedExports()
      .some((named) => (named.getAliasNode() ?? named.getNameNode()).getText() === "default");
  }
  return false;
}

export function topLevel(sourceFile) {
  const map = new Map();
  for (const statement of sourceFile.getStatements()) {
    for (const name of declNames(statement)) map.set(name, statement);
  }
  return map;
}

function isPropertyNameIdentifier(node) {
  const parent = node.getParent();
  if (!parent) return false;
  if (Node.isPropertyAccessExpression(parent) && parent.getNameNode() === node) return true;
  if (Node.isPropertyAssignment(parent) && parent.getNameNode() === node) return true;
  if (Node.isPropertySignature(parent) && parent.getNameNode() === node) return true;
  return false;
}

// getDescendantsOfKind also reads JSDoc types, as check C4 does. forEachDescendant skips JSDoc,
// so a closure missed a name that only a JSDoc type uses, and C4 then refused the step.
export function identifiersOf(statement) {
  const names = new Set();
  for (const node of statement.getDescendantsOfKind(SyntaxKind.Identifier)) {
    if (!isPropertyNameIdentifier(node)) names.add(node.getText());
  }
  return names;
}

export function closureOf(seeds, tops, stop) {
  const stopSet = new Set(stop);
  const want = new Set();
  const queue = [];
  let stopHit = null;
  for (const seed of seeds) {
    if (stopSet.has(seed)) {
      if (!stopHit) stopHit = { name: seed, uses: seed };
      continue;
    }
    if (tops.has(seed) && !want.has(seed)) {
      want.add(seed);
      queue.push(seed);
    }
  }
  while (queue.length > 0) {
    const current = queue.pop();
    const statement = tops.get(current);
    if (!statement) continue;
    for (const name of identifiersOf(statement)) {
      if (tops.has(name) && !stopSet.has(name) && !want.has(name)) {
        want.add(name);
        queue.push(name);
      }
    }
  }
  const ordered = [...want]
    .map((name) => [name, tops.get(name)])
    .sort(([, a], [, b]) => a.getPos() - b.getPos());
  if (!stopHit) {
    for (const [name, statement] of ordered) {
      for (const id of identifiersOf(statement)) {
        if (stopSet.has(id) && tops.has(id)) {
          stopHit = { name, uses: id };
          break;
        }
      }
      if (stopHit) break;
    }
  }
  return { names: ordered.map(([name]) => name), stopHit };
}

export function importTable(sourceFile) {
  const table = new Map();
  for (const decl of sourceFile.getImportDeclarations()) {
    const spec = decl.getModuleSpecifierValue();
    const declType = decl.isTypeOnly();
    for (const named of decl.getNamedImports()) {
      const local = (named.getAliasNode() ?? named.getNameNode()).getText();
      table.set(local, {
        spec,
        typeOnly: declType || named.isTypeOnly(),
        kind: "named",
        imported: named.getNameNode().getText(),
      });
    }
    const defaultImport = decl.getDefaultImport();
    if (defaultImport) {
      table.set(defaultImport.getText(), { spec, typeOnly: declType, kind: "default" });
    }
    const namespaceImport = decl.getNamespaceImport();
    if (namespaceImport) {
      table.set(namespaceImport.getText(), { spec, typeOnly: declType, kind: "ns" });
    }
  }
  return table;
}

export function instanceName(sourceFile, className) {
  for (const statement of sourceFile.getStatements()) {
    if (!Node.isVariableStatement(statement)) continue;
    for (const decl of statement.getDeclarations()) {
      let init = decl.getInitializer();
      while (init && (Node.isParenthesizedExpression(init) || Node.isAsExpression(init) || Node.isSatisfiesExpression(init))) {
        init = init.getExpression();
      }
      if (init && Node.isNewExpression(init) && init.getExpression().getText() === className) {
        return decl.getName();
      }
    }
  }
  return null;
}

export function kebab(name) {
  return name.replace(/(?!^)([A-Z])/g, "-$1").toLowerCase();
}

// Converts identifiers, acronyms, and SCREAMING_SNAKE names to kebab-case file stems.
export function moduleKebab(name) {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
    .replace(/_/g, "-")
    .toLowerCase();
}

// Checks whether a relative specifier under fileDir resolves to the target file path.
export function resolvesToHome(fileDir, spec, home) {
  if (!spec.startsWith(".")) return false;
  const resolved = path.posix.join(fileDir, spec);
  return resolved === home || (home.endsWith(".ts") && resolved + ".ts" === home);
}

export function camel(name) {
  return name.replace(/-([a-zA-Z0-9])/g, (_, ch) => ch.toUpperCase());
}

// Derives a valid ASCII JavaScript identifier in camelCase from a group name.
export function toIdentifier(name) {
  const parts = name.split(/[^a-zA-Z0-9]+/).filter(Boolean);
  if (parts.length === 0) return "group";
  const joined = parts
    .map((part, index) => (index === 0 ? part[0].toLowerCase() + part.slice(1) : part[0].toUpperCase() + part.slice(1)))
    .join("");
  return /^[0-9]/.test(joined) ? "g" + joined : joined;
}

export function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

export function git(cwd, ...args) {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 1 << 28,
    }).trim();
  } catch (error) {
    const reason = String(error.stderr || error.message).trim().split(/\r?\n/)[0];
    throw new Error(`git ${args.join(" ")}: failed: ${reason}`);
  }
}

// The text of a repository file at HEAD, read from the blob. The blob has the same bytes on every OS,
// so a CRLF checkout (core.autocrlf=true) gives the same hash as an LF checkout.
export function headText(root, file) {
  try {
    return execFileSync("git", ["cat-file", "blob", "HEAD:./" + file], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 1 << 28,
    });
  } catch (error) {
    const reason = String(error.stderr || error.message).trim().split(/\r?\n/)[0];
    throw new SplitInputError(`${file}: not readable at HEAD in ${root}. Commit it first: ${reason}`);
  }
}

// The sha256 of the blob of a file at HEAD. census, plan and step all use this hash.
// It refuses when the working-tree text differs from HEAD in more than line endings,
// because census and plan read the working tree and the hash names HEAD.
export function sourceSha256(root, file, text) {
  const blob = headText(root, file);
  if (lf(text) !== lf(blob)) {
    throw new SplitInputError(`${file}: the working tree differs from HEAD. Commit the change, then run split:census and split:plan again.`);
  }
  return sha256(blob);
}

export function isMain(metaUrl) {
  try {
    return Boolean(process.argv[1]) && realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(metaUrl));
  } catch {
    return false;
  }
}

// Parses an optional --target <name> flag for census and plan CLIs.
export function parseTargetFlag(argv, usage) {
  let target;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--target") {
      if (i + 1 >= argv.length) throw new SplitInputError(`--target needs a value. ${usage}`);
      target = argv[i + 1];
      i += 1;
    } else {
      throw new SplitInputError(`unknown flag ${argv[i]}. ${usage}`);
    }
  }
  return target;
}

export async function runMain(fn) {
  try {
    const code = await fn();
    process.exit(typeof code === "number" ? code : 0);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(message + "\n");
    process.exit(error instanceof SplitInputError ? 2 : 1);
  }
}
