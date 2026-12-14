// Vendored from architecture-harness 0.37.0 (templates/vendor/split/census.mjs). Do not edit. Check with: pnpm kit:drift
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Node, Project } from "ts-morph";
import {
  SplitInputError,
  declNames,
  importTable,
  instanceName,
  isDefaultExport,
  isMain,
  loadConfig,
  parseTargetFlag,
  resolveTarget,
  runMain,
  sourceSha256,
  topLevel,
} from "./lib.mjs";

export const CENSUS_FILE = ".split/split-census.json";
const SKIPPED_DIRS = new Set(["node_modules", ".git", ".split"]);
const TEST_FILE = /\.(test|spec)\.ts$/;

// Same rule as the closure scan in lib.mjs: a name after a dot or in a key does not count as a use.
function isPropertyNameIdentifier(node) {
  const parent = node.getParent();
  if (!parent) return false;
  if (Node.isPropertyAccessExpression(parent) && parent.getNameNode() === node) return true;
  if (Node.isPropertyAssignment(parent) && parent.getNameNode() === node) return true;
  if (Node.isPropertySignature(parent) && parent.getNameNode() === node) return true;
  return false;
}

// Counts each identifier in a node. The map keeps the order of first use.
export function identifierCounts(node) {
  const counts = new Map();
  node.forEachDescendant((child) => {
    if (Node.isIdentifier(child) && !isPropertyNameIdentifier(child)) {
      const name = child.getText();
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  });
  return counts;
}

// The 1-based line span of a node, with its doc comment and the comments right above it.
export function lineSpan(node) {
  const sourceFile = node.getSourceFile();
  let from = node.getStart(true);
  const comments = node.getLeadingCommentRanges();
  if (comments.length > 0) from = Math.min(from, comments[0].getPos());
  return { start: sourceFile.getLineAndColumnAtPos(from).line, end: node.getEndLineNumber() };
}

export function openSource(root, config) {
  const filePath = path.join(root, config.file);
  if (!existsSync(filePath)) {
    throw new SplitInputError(`${config.file}: file not found in ${root}`);
  }
  const text = readFileSync(filePath, "utf8");
  const options = config.mode === "module" ? { compilerOptions: { allowJs: true, checkJs: false }, skipAddingFilesFromTsConfig: true } : { skipAddingFilesFromTsConfig: true };
  const project = new Project(options);
  const sourceFile = project.createSourceFile(filePath, text, { overwrite: true });
  if (config.mode === "module") {
    return { sourceFile, cls: null, text };
  }
  const cls = sourceFile.getClass(config.className);
  if (!cls) {
    throw new SplitInputError(`${config.file}: class ${config.className} not found`);
  }
  return { sourceFile, cls, text };
}

// The part of routeGlob before its first wildcard, up to the last slash.
export function routeDirPrefix(glob) {
  const wild = glob.search(/[*?]/);
  if (wild === -1) return glob;
  const head = glob.slice(0, wild);
  return head.slice(0, head.lastIndexOf("/") + 1);
}

export function matchGlob(pattern, file) {
  let source = "";
  for (let at = 0; at < pattern.length; at += 1) {
    const rest = pattern.slice(at);
    if (rest.startsWith("**/")) {
      source += "(?:.*/)?";
      at += 2;
    } else if (rest === "/**") {
      source += "/.+";
      at += 2;
    } else if (rest.startsWith("**")) {
      source += ".*";
      at += 1;
    } else if (rest[0] === "*") {
      source += "[^/]*";
    } else if (rest[0] === "?") {
      source += "[^/]";
    } else {
      source += rest[0].replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");
    }
  }
  return new RegExp("^" + source + "$", "s").test(file);
}

function walk(root, relativeDir, found) {
  const dir = path.join(root, relativeDir);
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const relative = relativeDir === "" ? entry.name : `${relativeDir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) walk(root, relative, found);
    } else if (entry.isFile()) {
      found.push(relative);
    }
  }
}

// The route files: they match routeGlob and are not test files. The list is in path order.
export function routeFiles(root, config) {
  const prefix = routeDirPrefix(config.routeGlob);
  const found = [];
  walk(root, prefix === config.routeGlob ? path.posix.dirname(prefix).replace(/^\.$/, "") : prefix.replace(/\/$/, ""), found);
  return found.filter((file) => matchGlob(config.routeGlob, file) && !TEST_FILE.test(file)).sort();
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function countCalls(text, instance, name) {
  const pattern = new RegExp(`(?<![\\w$.])${escapeRegExp(instance)}\\s*\\.\\s*${escapeRegExp(name)}\\s*\\(`, "g");
  return [...text.matchAll(pattern)].length;
}

function refusalOf(member, usesNode) {
  if (usesNode.this) return "uses this";
  if (usesNode.super) return "uses super";
  if (usesNode.arguments) return "uses arguments";
  if (Node.isGetAccessorDeclaration(member) || Node.isSetAccessorDeclaration(member)) return "getter or setter";
  if (member.getOverloads().length > 0) return "overload";
  const modifiers = member.getModifiers().map((modifier) => modifier.getText());
  if (modifiers.includes("private") || member.getName().startsWith("#")) return "private";
  const others = modifiers.filter((modifier) => modifier !== "async");
  if (others.length > 0) return `modifier ${others.join(" ")}`;
  return null;
}

function usesOf(member) {
  const uses = { this: false, super: false, arguments: false, thisMembers: [] };
  member.forEachDescendant((node) => {
    if (Node.isThisExpression(node)) {
      uses.this = true;
      const parent = node.getParent();
      if (Node.isPropertyAccessExpression(parent) && parent.getExpression() === node) {
        const name = parent.getName();
        if (!uses.thisMembers.includes(name)) uses.thisMembers.push(name);
      }
    } else if (Node.isSuperExpression(node)) {
      uses.super = true;
    } else if (Node.isIdentifier(node) && node.getText() === "arguments") {
      uses.arguments = true;
    }
  });
  return uses;
}

function statementKind(statement) {
  if (Node.isFunctionDeclaration(statement)) return "function";
  if (Node.isVariableStatement(statement)) return "variable";
  if (Node.isClassDeclaration(statement)) return "class";
  return statement.getKindName();
}

function censusModule(root, config) {
  const { sourceFile, text } = openSource(root, config);
  const hash = sourceSha256(root, config.file, text);
  const tops = topLevel(sourceFile);
  const separateExports = new Set();
  for (const statement of sourceFile.getStatements()) {
    if (!Node.isExportDeclaration(statement) || statement.hasModuleSpecifier()) continue;
    for (const named of statement.getNamedExports()) separateExports.add(named.getNameNode().getText());
  }
  const declarations = [];
  for (const statement of sourceFile.getStatements()) {
    if (Node.isImportDeclaration(statement)) continue;
    if (isDefaultExport(statement)) {
      const names = declNames(statement);
      const name = names.length > 0 ? names[0] : "default";
      const span = lineSpan(statement);
      const counts = identifierCounts(statement);
      const helpers = [...counts.keys()]
        .filter((local) => tops.has(local) && local !== name)
        .sort((a, b) => tops.get(a).getPos() - tops.get(b).getPos());
      declarations.push({
        name,
        kind: "export-default",
        start: span.start,
        end: span.end,
        exported: true,
        helpers,
        refusal: "export default",
      });
      continue;
    }
    if (Node.isExportDeclaration(statement)) continue;
    const names = declNames(statement);
    if (names.length === 0) continue;
    const span = lineSpan(statement);
    const counts = identifierCounts(statement);
    const exported = typeof statement.hasExportKeyword === "function" && statement.hasExportKeyword();
    if (names.length > 1) {
      const helpers = [...counts.keys()]
        .filter((local) => tops.has(local) && !names.includes(local))
        .sort((a, b) => tops.get(a).getPos() - tops.get(b).getPos());
      declarations.push({
        name: names.join(", "),
        kind: "variable",
        start: span.start,
        end: span.end,
        exported,
        helpers,
        refusal: "multiple declarators",
      });
      continue;
    }
    const name = names[0];
    const helpers = [...counts.keys()]
      .filter((local) => tops.has(local) && local !== name)
      .sort((a, b) => tops.get(a).getPos() - tops.get(b).getPos());
    let refusal = null;
    if (config.stop.includes(name)) refusal = "stop name";
    else if (separateExports.has(name)) refusal = "separate export";
    declarations.push({
      name,
      kind: statementKind(statement),
      start: span.start,
      end: span.end,
      exported,
      helpers,
      refusal,
    });
  }
  return { version: 1, mode: "module", target: config.target ?? null, file: config.file, sourceSha256: hash, declarations };
}

export function census(root, config) {
  if (config.mode === "module") return censusModule(root, config);
  const { sourceFile, cls, text } = openSource(root, config);
  const hash = sourceSha256(root, config.file, text);
  const tops = topLevel(sourceFile);
  const imports = importTable(sourceFile);
  const instance = instanceName(sourceFile, config.className);
  if (!instance) {
    throw new SplitInputError(`${config.file}: no instance of ${config.className} found, so route calls cannot be counted`);
  }
  const routes = routeFiles(root, config).map((file) => ({ file, text: readFileSync(path.join(root, file), "utf8") }));
  const methods = [];
  for (const member of cls.getMembers()) {
    const isMethod = Node.isMethodDeclaration(member);
    if (!isMethod && !Node.isGetAccessorDeclaration(member) && !Node.isSetAccessorDeclaration(member)) continue;
    const name = member.getName();
    const span = lineSpan(member);
    const counts = identifierCounts(member);
    const tables = [];
    for (const [local, count] of counts) {
      const source = imports.get(local);
      if (!source || source.typeOnly || source.kind === "ns") continue;
      if (!config.schemaModules.includes(source.spec) || !/^[a-z]/.test(local)) continue;
      tables.push({ name: local, count });
    }
    const routeCalls = [];
    for (const route of routes) {
      const count = countCalls(route.text, instance, name);
      if (count > 0) routeCalls.push({ file: route.file, count });
    }
    const helpers = [...counts.keys()]
      .filter((local) => tops.has(local))
      .sort((a, b) => tops.get(a).getPos() - tops.get(b).getPos());
    const uses = usesOf(member);
    methods.push({
      name,
      start: span.start,
      end: span.end,
      tables,
      routeCalls,
      thisMembers: uses.thisMembers,
      helpers,
      refusal: refusalOf(member, uses),
    });
  }
  return { version: 1, file: config.file, sourceSha256: hash, methods };
}

if (isMain(import.meta.url)) {
  await runMain(() => {
    const root = process.cwd();
    const targetName = parseTargetFlag(process.argv.slice(2), "usage: node census.mjs [--target <name>]");
    const config = resolveTarget(loadConfig(root), targetName);
    const result = census(root, config);
    const target = path.join(root, CENSUS_FILE);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, JSON.stringify(result, null, 2) + "\n");
    const entries = result.mode === "module" ? result.declarations : result.methods;
    const label = result.mode === "module" ? "declarations" : "methods";
    const refused = entries.filter((entry) => entry.refusal !== null).length;
    process.stdout.write(`${CENSUS_FILE}: ${entries.length} ${label}, ${refused} refused\n`);
    return 0;
  });
}
