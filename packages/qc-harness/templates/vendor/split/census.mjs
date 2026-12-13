import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Node, Project } from "ts-morph";
import { SplitInputError, importTable, instanceName, isMain, loadConfig, runMain, sourceSha256, topLevel } from "./lib.mjs";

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
  const project = new Project({ skipAddingFilesFromTsConfig: true });
  const sourceFile = project.createSourceFile(filePath, text, { overwrite: true });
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

export function census(root, config) {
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
    const result = census(root, loadConfig(root));
    const target = path.join(root, CENSUS_FILE);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, JSON.stringify(result, null, 2) + "\n");
    const refused = result.methods.filter((method) => method.refusal !== null).length;
    process.stdout.write(`${CENSUS_FILE}: ${result.methods.length} methods, ${refused} refused\n`);
    return 0;
  });
}
