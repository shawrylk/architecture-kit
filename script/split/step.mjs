// Vendored from architecture-harness 0.37.0 (templates/vendor/split/step.mjs). Do not edit. Check with: pnpm kit:drift
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Node } from "ts-morph";
import { openSource } from "./census.mjs";
import { PLAN_FILE } from "./plan.mjs";
import {
  SplitInputError,
  closureOf,
  declNames,
  git,
  headText,
  identifiersOf,
  importTable,
  isDefaultExport,
  isMain,
  loadConfig,
  resolveTarget,
  runMain,
  sha256,
  topLevel,
} from "./lib.mjs";

const CHECK_PREFIX = "split:step";
const USAGE = "usage: node step.mjs <option> <group> [--target <name>] [--issue <n>] --base <ref>";
const SIZE_BASELINE = "size-baseline.json";
const ESLINT_LINE = "// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging";

const posix = (...parts) => path.posix.join(...parts);

function prefixLines(message) {
  return String(message)
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((line) => (line.startsWith(CHECK_PREFIX + ": ") ? line : CHECK_PREFIX + ": " + line))
    .join("\n");
}

function inputError(message) {
  return new SplitInputError(prefixLines(message));
}

// The one line that says why a child process failed: an error line, a size-ratchet line, or the first line.
function reasonLine(error) {
  const lines = (String(error.stderr ?? "") + "\n" + String(error.stdout ?? "")).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.find((line) => /^[A-Za-z]*Error\b/.test(line) || line.startsWith("size-ratchet:")) ?? lines[0] ?? error.message;
}

export function withPrefix(error) {
  const message = prefixLines(error instanceof Error ? error.message : String(error));
  const options = { cause: error };
  return error instanceof SplitInputError ? new SplitInputError(message, options) : new Error(message, options);
}

function ensureDir(root, relDir, createdDirs) {
  if (!relDir || relDir === ".") return;
  let current = root;
  for (const part of relDir.split("/")) {
    current = path.join(current, part);
    if (!existsSync(current)) {
      mkdirSync(current);
      createdDirs.push(current);
    }
  }
}

function fillMessage(template, values) {
  return template.replace(/\{(group|spec|issue|target|targetDir)\}/g, (_, key) => values[key]);
}

function specRelative(fromDir, targetRel) {
  let spec = path.posix.relative(fromDir, "/" + targetRel);
  if (targetRel.endsWith(".ts")) spec = spec.replace(/\.ts$/, "");
  return spec.startsWith(".") ? spec : "./" + spec;
}

function readPlan(root) {
  const planPath = path.join(root, PLAN_FILE);
  if (!existsSync(planPath)) {
    throw inputError(PLAN_FILE + ": not found. Run split:census and split:plan first.");
  }
  try {
    return JSON.parse(readFileSync(planPath, "utf8"));
  } catch (error) {
    throw inputError(PLAN_FILE + ": not valid JSON: " + error.message);
  }
}

function nextSpecNumber(root, stepsDir) {
  const dir = path.join(root, stepsDir);
  if (!existsSync(dir)) return 1;
  let highest = 0;
  for (const name of readdirSync(dir)) {
    const match = /^(\d{4,})-/.exec(name);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return highest + 1;
}

function underTargetDir(config, target) {
  if (!target.startsWith(config.targetDir + "/") || target.includes("..")) {
    throw inputError(target + ": must be a path inside " + config.targetDir);
  }
}

// Step R, in memory: the methods of the group move, unchanged, into one object in the same file.
function rewrite(sourceFile, cls, config, group) {
  const refused = [];
  const picked = [];
  for (const name of group.methods) {
    const members = cls.getMembers().filter((member) => typeof member.getName === "function" && member.getName() === name);
    if (members.length !== 1 || !Node.isMethodDeclaration(members[0])) {
      refused.push(name + ": not exactly one method");
      continue;
    }
    const method = members[0];
    if (method.getOverloads().length > 0) refused.push(name + ": overload");
    const modifiers = method.getModifiers().map((modifier) => modifier.getText());
    if (modifiers.some((modifier) => modifier !== "async")) refused.push(name + ": modifier " + modifiers.join(" "));
    let bad = null;
    method.forEachDescendant((node) => {
      const kind = node.getKindName();
      if (kind === "SuperKeyword") bad = "super";
      if (kind === "ThisKeyword") bad = "this";
      if (Node.isIdentifier(node) && node.getText() === "arguments") bad = "arguments";
    });
    if (bad) refused.push(name + ": uses " + bad);
    picked.push(method);
  }
  if (refused.length > 0) {
    throw inputError(refused.map((item) => "refused " + item).join("\n"));
  }
  const full = sourceFile.getFullText();
  const pieces = picked.map((method) => full.slice(method.getPos(), method.getEnd()).replace(/^\s*\n/, ""));
  for (const method of picked.slice().sort((a, b) => b.getPos() - a.getPos())) method.remove();
  const index = cls.getChildIndex();
  const { object, type } = group;
  sourceFile.insertStatements(
    index + 1,
    "\n" + "const " + object + " = {\n" + pieces.map((text) => text + ",").join("\n") + "\n};\n\ndefineStorageMethods(" + config.className + ", " + object + ");",
  );
  sourceFile.insertStatements(
    index,
    "\ntype " + type + " = typeof " + object + ";\n" + ESLINT_LINE + "\nexport interface " + config.className + " extends " + type + " {}",
  );
  let helperSpec = path.posix.relative(path.posix.dirname(config.file), config.defineHelper).replace(/\.ts$/, "");
  if (!helperSpec.startsWith(".")) helperSpec = "./" + helperSpec;
  const imported = sourceFile
    .getImportDeclarations()
    .some((decl) => decl.getModuleSpecifierValue() === helperSpec && decl.getNamedImports().some((named) => named.getName() === "defineStorageMethods"));
  if (!imported) {
    sourceFile.addImportDeclaration({ moduleSpecifier: helperSpec, namedImports: ["defineStorageMethods"] });
  }
}

// Step P, in memory: move the closure of the seeds to the target file. Copy the bytes and add only "export".
function moveToFile(root, config, sourceFile, targetRel, seeds, extraStop = []) {
  // Import specifiers and spec paths use forward slashes on every OS, so they use the posix functions only.
  const srcDir = path.posix.dirname("/" + config.file);
  const tgtDir = path.posix.dirname("/" + targetRel);
  const tops = topLevel(sourceFile);
  const { names: closure, stopHit } = closureOf(seeds, tops, [...config.stop, ...extraStop]);
  if (stopHit) {
    throw inputError("refused " + stopHit.name + " uses " + stopHit.uses);
  }
  if (closure.length === 0) {
    throw inputError(targetRel + ": nothing to move for " + seeds.join(", "));
  }
  const moved = closure.map((name) => tops.get(name));
  const exportedSet = new Set();
  const imports = importTable(sourceFile);
  const declTypeOnly = new Set();
  for (const decl of sourceFile.getImportDeclarations()) {
    if (!decl.isTypeOnly()) continue;
    for (const named of decl.getNamedImports()) {
      declTypeOnly.add((named.getAliasNode() ?? named.getNameNode()).getText());
    }
  }
  const rebase = (spec) => {
    if (!spec.startsWith(".")) return spec;
    const relative = path.posix.relative(tgtDir, path.posix.resolve(srcDir, spec));
    return relative.startsWith(".") ? relative : "./" + relative;
  };
  const full = sourceFile.getFullText();
  const body = moved.map((statement, index) => {
    const raw = full.slice(statement.getPos(), statement.getEnd());
    let text = raw.replace(/^\s*\n/, "");
    const exported = typeof statement.hasExportKeyword === "function" && statement.hasExportKeyword();
    if (exported) exportedSet.add(closure[index]);
    else {
      const offset = statement.getStart() - statement.getPos() - (raw.length - text.length);
      text = text.slice(0, offset) + "export " + text.slice(offset);
    }
    return text;
  });
  const used = new Set();
  for (const statement of moved) for (const name of identifiersOf(statement)) used.add(name);
  const groups = new Map();
  for (const name of [...used].sort()) {
    const entry = imports.get(name);
    if (!entry) continue;
    const spec = rebase(entry.spec);
    if (!groups.has(spec)) groups.set(spec, []);
    groups.get(spec).push([name, entry]);
  }
  const formatNamed = ([name, entry], inlineType) =>
    (inlineType && entry.typeOnly ? "type " : "") + (entry.imported !== name ? entry.imported + " as " : "") + name;
  const lines = [];
  for (const [spec, list] of groups) {
    const namedValue = list
      .filter(([name, entry]) => entry.kind === "named" && !declTypeOnly.has(name))
      .map((item) => formatNamed(item, true));
    const namedType = list
      .filter(([name, entry]) => entry.kind === "named" && declTypeOnly.has(name))
      .map((item) => formatNamed(item, false));
    for (const [name, entry] of list.filter(([, item]) => item.kind !== "named")) {
      lines.push("import " + (entry.typeOnly ? "type " : "") + (entry.kind === "ns" ? "* as " + name : name) + ' from "' + spec + '";');
    }
    if (namedValue.length > 0) lines.push("import { " + namedValue.join(", ") + ' } from "' + spec + '";');
    if (namedType.length > 0) lines.push("import type { " + namedType.join(", ") + ' } from "' + spec + '";');
  }
  const text = (lines.length > 0 ? lines.join("\n") + "\n\n" : "") + body.join("\n\n") + "\n";

  for (const statement of moved.slice().reverse()) statement.remove();
  const still = new Set();
  for (const statement of sourceFile.getStatements()) {
    if (Node.isImportDeclaration(statement)) continue;
    if (Node.isExportDeclaration(statement) && statement.hasModuleSpecifier()) continue;
    for (const name of identifiersOf(statement)) still.add(name);
  }
  const back = closure.filter((name) => still.has(name));
  for (const decl of sourceFile.getImportDeclarations()) {
    // An import with no names (a side-effect import) stays. Remove a declaration only when this step took its last name.
    const defaultImport = decl.getDefaultImport();
    const namespaceImport = decl.getNamespaceImport();
    const hadBindings = decl.getNamedImports().length > 0 || Boolean(defaultImport) || Boolean(namespaceImport);
    for (const named of decl.getNamedImports()) {
      const local = (named.getAliasNode() ?? named.getNameNode()).getText();
      if (used.has(local) && !still.has(local)) named.remove();
    }
    if (defaultImport) {
      const local = defaultImport.getText();
      if (used.has(local) && !still.has(local)) decl.removeDefaultImport();
    }
    if (namespaceImport) {
      const local = namespaceImport.getText();
      if (used.has(local) && !still.has(local)) decl.removeNamespaceImport();
    }
    if (hadBindings && decl.getNamedImports().length === 0 && !decl.getDefaultImport() && !decl.getNamespaceImport()) decl.remove();
  }
  if (back.length > 0) {
    const spec = specRelative(srcDir, targetRel);
    const existing = sourceFile
      .getImportDeclarations()
      .find((decl) => decl.getModuleSpecifierValue() === spec && !decl.isTypeOnly() && !decl.getNamespaceImport());
    if (existing) existing.addNamedImports(back);
    else sourceFile.addImportDeclaration({ moduleSpecifier: spec, namedImports: back });
  }
  return { names: closure, exported: closure.filter((name) => exportedSet.has(name)), text };
}

function normalizeInput(options) {
  const { option, group, issue, base, target } = options ?? {};
  if (typeof option !== "string" || option === "" || typeof group !== "string" || group === "") {
    throw inputError(USAGE);
  }
  if (typeof base !== "string" || base === "" || base.startsWith("-")) {
    throw inputError("--base needs a ref. " + USAGE);
  }
  if (issue !== undefined && !/^[1-9][0-9]*$/.test(String(issue))) {
    throw inputError("--issue must be a positive integer");
  }
  return { option, group, base, target, issue: issue === undefined ? undefined : String(issue) };
}

function moduleRefusedStops(sourceFile) {
  const stops = [];
  const refused = new Map();
  for (const statement of sourceFile.getStatements()) {
    const names = declNames(statement);
    if (isDefaultExport(statement)) {
      const label = names.length > 0 ? names[0] : "default";
      refused.set(label, "export default");
      for (const name of names) stops.push(name);
    } else if (names.length > 1) {
      for (const name of names) {
        refused.set(name, "multiple declarators");
        stops.push(name);
      }
    }
  }
  return { stops, refused };
}

function moduleExportsSet(sourceFile) {
  const exported = new Set();
  for (const statement of sourceFile.getStatements()) {
    if (typeof statement.hasExportKeyword === "function" && statement.hasExportKeyword()) {
      for (const name of declNames(statement)) exported.add(name);
    }
  }
  return exported;
}

export function step(root, rawConfig, options) {
  const { option, group: groupName, base, issue, target: targetName } = normalizeInput(options);
  const config = rawConfig.targets
    ? resolveTarget(rawConfig, targetName)
    : targetName !== undefined && rawConfig.target !== targetName
      ? resolveTarget(rawConfig, targetName)
      : { ...rawConfig, target: rawConfig.target ?? null };

  // Checks before any change. Each one exits 2 with the reason.
  const needsIssue = Object.values(config.commitMessages).some((message) => message.includes("{issue}"));
  if (needsIssue && issue === undefined) {
    throw inputError("--issue is missing: a commit message holds {issue}");
  }
  const planData = readPlan(root);
  if (config.mode === "module" && (planData.mode !== "module" || planData.file !== config.file)) {
    throw inputError("the plan is for another mode or target. Run split:census and split:plan again.");
  }
  if (config.mode !== "module" && planData.mode === "module") {
    throw inputError("the plan is for module mode. Run split:census and split:plan again.");
  }
  const optionPlan = planData.options?.[option];
  if (!optionPlan) {
    throw inputError("no such option: " + option);
  }
  const group = optionPlan.groups.find((item) => item.name === groupName);
  if (!group) {
    throw inputError("option " + option + " has no group " + groupName);
  }
  let headBlob;
  try {
    headBlob = headText(root, config.file);
  } catch (error) {
    throw withPrefix(error);
  }
  if (planData.sourceSha256 !== sha256(headBlob)) {
    throw inputError("the plan is stale: its sourceSha256 differs from " + config.file + " at HEAD. Run split:census and split:plan again.");
  }
  if (git(root, "status", "--porcelain") !== "") {
    throw inputError("the working tree is not clean. Commit or stash the changes first.");
  }
  const sharedEntries = optionPlan.shared.filter((entry) => entry.groups.includes(groupName));
  for (const target of [group.target, ...sharedEntries.map((entry) => entry.target)]) {
    underTargetDir(config, target);
  }

  // Dry run in memory. A refusal here leaves every file as it is.
  let opened;
  try {
    opened = openSource(root, config);
  } catch (error) {
    throw withPrefix(error);
  }
  const { sourceFile, cls } = opened;
  let rewritten = null;
  const files = new Map();
  const movedTop = {};
  const reexports = {};
  if (config.mode === "module") {
    const { stops: refusedStops, refused } = moduleRefusedStops(sourceFile);
    const exportedNow = moduleExportsSet(sourceFile);
    const groupSeeds = group.seeds ?? [];
    for (const seed of [...sharedEntries.flatMap((entry) => entry.closure), ...groupSeeds]) {
      if (refused.has(seed)) throw inputError("refused " + seed + ": " + refused.get(seed));
    }
    const seedSet = new Set(groupSeeds);
    const extraStop = [...refusedStops, ...[...exportedNow].filter((name) => option === "H" || !seedSet.has(name))];
    for (const entry of sharedEntries) {
      const seeds = entry.closure.filter((name) => topLevel(sourceFile).has(name));
      if (seeds.length === 0) continue; // an earlier step moved it already
      const result = moveToFile(root, config, sourceFile, entry.target, seeds, extraStop);
      files.set(entry.target, result.text);
      for (const name of result.names) movedTop[name] = entry.target;
      for (const name of result.exported) reexports[name] = entry.target;
    }
    const own = moveToFile(root, config, sourceFile, group.target, groupSeeds, extraStop);
    files.set(group.target, own.text);
    for (const name of own.names) movedTop[name] = group.target;
    for (const name of own.exported) reexports[name] = group.target;
    const srcDir = path.posix.dirname("/" + config.file);
    const byTarget = new Map();
    for (const [name, targetRel] of Object.entries(reexports)) {
      if (!byTarget.has(targetRel)) byTarget.set(targetRel, []);
      byTarget.get(targetRel).push(name);
    }
    for (const [targetRel, names] of byTarget) {
      sourceFile.addExportDeclaration({ moduleSpecifier: specRelative(srcDir, targetRel), namedExports: names });
    }
  } else {
    rewrite(sourceFile, cls, config, group);
    rewritten = sourceFile.getFullText();
    for (const entry of sharedEntries) {
      const seeds = entry.closure.filter((name) => topLevel(sourceFile).has(name));
      if (seeds.length === 0) continue; // an earlier step moved it already
      const result = moveToFile(root, config, sourceFile, entry.target, seeds);
      files.set(entry.target, result.text);
      for (const name of result.names) movedTop[name] = entry.target;
    }
    const own = moveToFile(root, config, sourceFile, group.target, [group.object]);
    files.set(group.target, own.text);
    for (const name of own.names) if (name !== group.object) movedTop[name] = group.target;
  }
  for (const target of files.keys()) {
    if (existsSync(path.join(root, target))) {
      throw inputError(target + ": already exists");
    }
  }
  const moved = sourceFile.getFullText();

  const number = String(nextSpecNumber(root, config.stepsDir)).padStart(4, "0");
  const spec = posix(config.stepsDir, number + "-" + groupName + ".json");
  const specData =
    config.mode === "module"
      ? {
          mode: "module",
          ...(config.target ? { target: config.target } : {}),
          file: config.file,
          option,
          group: groupName,
          movedTop,
          reexports,
        }
      : {
          option,
          group: groupName,
          objects: { [group.object]: group.target },
          movedTop,
          methods: Object.fromEntries(group.methods.map((method) => [method, group.object])),
        };
  const stem = path.posix.basename(config.file, path.posix.extname(config.file));
  const values = {
    group: groupName,
    spec,
    issue: issue ?? "",
    target: config.target ?? stem,
    targetDir: config.targetDir,
  };
  const rewriteMessage = config.mode === "module" ? null : fillMessage(config.commitMessages.rewrite, values);
  const moveMessage = fillMessage(config.commitMessages.move, values);

  const reset = options?.reset ?? ((dir, head) => git(dir, "reset", "--hard", "-q", head));
  const startHead = git(root, "rev-parse", "HEAD");
  const hadSizeBaseline = existsSync(path.join(root, SIZE_BASELINE));
  const createdFiles = [];
  const createdDirs = [];
  try {
    const commits = [];
    if (rewritten !== null) {
      // Commit R.
      writeFileSync(path.join(root, config.file), rewritten);
      git(root, "add", "--", config.file);
      git(root, "commit", "-q", "-m", rewriteMessage);
      commits.push(git(root, "rev-parse", "HEAD"));
    }

    // Commit P.
    writeFileSync(path.join(root, config.file), moved);
    for (const [target, text] of files) {
      ensureDir(root, path.posix.dirname(target), createdDirs);
      const targetPath = path.join(root, target);
      createdFiles.push(targetPath);
      writeFileSync(targetPath, text);
    }
    ensureDir(root, path.posix.dirname(spec), createdDirs);
    const specPath = path.join(root, spec);
    createdFiles.push(specPath);
    writeFileSync(specPath, JSON.stringify(specData, null, 2) + "\n");
    try {
      execFileSync(process.execPath, [path.join(root, config.sizeScript), "baseline", "--base", base], {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      throw new Error(
        (config.mode === "module" ? "the size baseline failed: " : "the size baseline failed after commit R: ") + reasonLine(error),
      );
    }
    git(root, "add", "--", config.file, ...files.keys(), spec, SIZE_BASELINE);
    git(root, "commit", "-q", "-m", moveMessage);
    commits.push(git(root, "rev-parse", "HEAD"));
    return { spec, commits };
  } catch (error) {
    let resetError = null;
    try {
      reset(root, startHead);
      if (!hadSizeBaseline) createdFiles.push(path.join(root, SIZE_BASELINE));
      for (const file of createdFiles) rmSync(file, { force: true });
      for (const dir of createdDirs.slice().reverse()) {
        try {
          rmdirSync(dir);
        } catch {
          // Keep the directory if it is not empty.
        }
      }
    } catch (rollbackError) {
      resetError = rollbackError;
    }
    const reported = withPrefix(error);
    if (resetError) {
      reported.resetError = resetError;
      const detail = resetError instanceof Error ? resetError.message : String(resetError);
      reported.message += "\n" + prefixLines("rollback failed: " + detail);
    }
    throw reported;
  }
}

export function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--issue" || arg === "--base" || arg === "--target") {
      const value = argv[i + 1];
      if (value === undefined) throw inputError(arg + " needs a value. " + USAGE);
      flags[arg.slice(2)] = value;
      i += 1;
    } else if (arg.startsWith("-")) {
      throw inputError("unknown flag " + arg + ". " + USAGE);
    } else {
      positional.push(arg);
    }
  }
  if (positional.length !== 2) throw inputError(USAGE);
  return { option: positional[0], group: positional[1], issue: flags.issue, base: flags.base, target: flags.target };
}

if (isMain(import.meta.url)) {
  await runMain(() => {
    try {
      const root = process.cwd();
      const parsed = parseArgs(process.argv.slice(2));
      const result = step(root, loadConfig(root), parsed);
      process.stdout.write(result.spec + "\n" + result.commits.map((sha) => sha.slice(0, 7)).join(" ") + "\n");
      return 0;
    } catch (error) {
      throw withPrefix(error);
    }
  });
}
