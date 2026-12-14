// Vendored from architecture-harness 0.37.0 (templates/vendor/split/verify.mjs). Do not edit. Check with: pnpm kit:drift
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Node, Project, ts } from "ts-morph";
import {
  SplitInputError,
  declName,
  firstDiff,
  git,
  identifiersOf,
  importTable,
  isMain,
  lf,
  loadConfig,
  resolveTarget,
  runMain,
  scanTokens,
  sha256,
} from "./lib.mjs";
import { checkModuleUnits } from "./verify-module.mjs";

const USAGE = "usage: node verify.mjs --base <ref>";
const SIZE_BASELINE = "size-baseline.json";
const LOCK_FILE = "pnpm-lock.yaml";
const DEFINE_CALL = "defineStorageMethods";

const toPosix = (value) => value.split(path.sep).join("/");
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function normalizeDrive(posixPath) {
  return process.platform === "win32" && /^[a-z]:\//.test(posixPath)
    ? posixPath[0].toUpperCase() + posixPath.slice(1)
    : posixPath;
}

// Counts characters between two positions after normalizing CRLF to LF so C4 offsets match across checkouts.
function lfOffset(sourceFile, pos, from = 0) {
  const text = sourceFile.getFullText();
  // An LF checkout needs no copy, and C4 calls this once for each identifier.
  if (!text.includes("\r")) return pos - from;
  return lf(text.slice(from, pos)).length;
}

// Reads the blob hash of a path at a commit, or "missing" when the commit has no such path.
function blobOf(root, ref, file) {
  try {
    return execFileSync("git", ["rev-parse", "--verify", "--quiet", ref + ":" + file], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "missing";
  }
}

// Lists the changes from the merge base to HEAD as [status, path] pairs. Renames count as a delete and an add.
function changesOf(root, mergeBase) {
  const out = execFileSync("git", ["diff", "--name-status", "--no-renames", "-z", mergeBase, "HEAD"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 1 << 28,
  });
  const parts = out.split("\0").filter(Boolean);
  const changes = [];
  for (let i = 0; i + 1 < parts.length; i += 2) changes.push([parts[i][0], parts[i + 1]]);
  return changes;
}

function readSpec(root, specPath) {
  let spec;
  try {
    spec = JSON.parse(readFileSync(path.join(root, specPath), "utf8"));
  } catch (error) {
    throw new SplitInputError(specPath + ": not valid JSON: " + error.message);
  }
  const isObj = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  if (spec?.mode === "module") {
    if (typeof spec.file !== "string" || spec.file.length === 0) {
      throw new SplitInputError(specPath + ": file must be a non-empty string");
    }
    for (const key of ["movedTop", "reexports"]) {
      if (!isObj(spec[key])) throw new SplitInputError(specPath + ": " + key + " must be an object");
    }
    return spec;
  }
  for (const key of ["objects", "movedTop", "methods"]) {
    if (!isObj(spec?.[key])) {
      throw new SplitInputError(specPath + ": " + key + " must be an object");
    }
  }
  return spec;
}

function resolveSpecTarget(config, spec, specPath) {
  let targetConfig;
  if (config.targets) {
    if (typeof spec.target === "string" && config.targets[spec.target]) {
      targetConfig = resolveTarget(config, spec.target);
    } else if (typeof spec.file === "string") {
      const match = Object.entries(config.targets).find(([, entry]) => entry.file === spec.file);
      if (!match) throw new SplitInputError(specPath + ": file " + spec.file + " is not in targets");
      targetConfig = resolveTarget(config, match[0]);
    } else {
      throw new SplitInputError(specPath + ": target or file is missing");
    }
  } else {
    targetConfig = { ...config, target: null };
  }
  if ((spec.mode === "module") !== (targetConfig.mode === "module")) {
    throw new SplitInputError(specPath + ": mode does not match split.config.json");
  }
  if (targetConfig.mode === "module" && spec.file !== targetConfig.file) {
    throw new SplitInputError(specPath + ": file " + spec.file + " does not match target " + targetConfig.file);
  }
  return targetConfig;
}

// C0: a step changes only the source file, new files of its spec under targetDir, its spec, the size baseline and alsoAllowed.
function checkScope(changes, config, spec, specPath, fail) {
  const targets = new Set([...Object.values(spec.objects ?? {}), ...Object.values(spec.movedTop)]);
  const allowed = new Set([specPath, SIZE_BASELINE, ...config.alsoAllowed]);
  for (const [status, file] of changes) {
    if (file === config.file) {
      if (status === "D") fail("C0 scope", file + " (" + status + "): the source file was deleted");
      continue;
    }
    if (allowed.has(file)) continue;
    if (status === "A" && targets.has(file) && file.startsWith(config.targetDir + "/")) continue;
    let reason;
    if (file.startsWith(config.stepsDir + "/") && !file.endsWith(".json")) {
      reason = "not a step spec";
    } else if (file.startsWith(config.targetDir + "/")) {
      reason = status === "A" ? "a new file that the step spec does not name" : "a file that exists at the merge base changed";
    } else {
      reason = "a file outside the step";
    }
    fail("C0 scope", file + " (" + status + "): " + reason);
  }
}

// Each glue statement of this step: the type alias, the interface merge and the define call of one object of the spec.
// byObject holds the statement index of each glue statement of each object, so C3 can count them and check the order.
function glueOf(sourceFile, config, objects) {
  const cls = escapeRegExp(config.className);
  const typeRe = /^type (\w+) = typeof (\w+);$/;
  const interfaceRe = new RegExp("^export interface " + cls + " extends (\\w+) \\{\\}$");
  const defineRe = new RegExp("^" + DEFINE_CALL + "\\(" + cls + ", (\\w+)\\);$");
  const typeOwner = new Map();
  const glue = new Set();
  const byObject = new Map([...objects].map((object) => [object, { type: [], merge: [], define: [] }]));
  const statements = sourceFile.getStatements();
  statements.forEach((statement, index) => {
    const match = typeRe.exec(statement.getText());
    if (match && objects.has(match[2])) {
      typeOwner.set(match[1], match[2]);
      byObject.get(match[2]).type.push(index);
      glue.add(statement);
    }
  });
  statements.forEach((statement, index) => {
    const text = statement.getText();
    const asInterface = interfaceRe.exec(text);
    if (asInterface && typeOwner.has(asInterface[1])) {
      byObject.get(typeOwner.get(asInterface[1])).merge.push(index);
      glue.add(statement);
    }
    const asDefine = defineRe.exec(text);
    if (asDefine && objects.has(asDefine[1])) {
      byObject.get(asDefine[1]).define.push(index);
      glue.add(statement);
    }
  });
  return { glue, byObject };
}

// The text of a class without some of its members.
function cutMembers(cls, drop) {
  const start = cls.getStart(true);
  let text = cls.getText(true);
  const spans = cls
    .getMembers()
    .filter((member) => drop(member))
    .map((member) => [Math.max(0, member.getPos() - start), member.getEnd() - start])
    .sort((a, b) => b[0] - a[0]);
  for (const [from, to] of spans) text = text.slice(0, from) + text.slice(to);
  return text;
}

// The local names that one import declaration binds. An import with no names runs its module for an effect only.
function bindingNames(decl) {
  const names = decl.getNamedImports().map((named) => (named.getAliasNode() ?? named.getNameNode()).getText());
  if (decl.getDefaultImport()) names.push(decl.getDefaultImport().getText());
  if (decl.getNamespaceImport()) names.push(decl.getNamespaceImport().getText());
  return names;
}

function memberName(member) {
  return typeof member.getName === "function" ? member.getName() : undefined;
}

function propertyKeyName(property) {
  if (typeof property.getNameNode === "function") {
    const nameNode = property.getNameNode();
    if (Node.isStringLiteral(nameNode) || Node.isNumericLiteral(nameNode)) return String(nameNode.getLiteralValue());
  }
  return memberName(property);
}

function unwrapExpression(expr) {
  let current = expr;
  while (current && (Node.isParenthesizedExpression(current) || Node.isAsExpression(current) || Node.isSatisfiesExpression(current))) {
    current = current.getExpression();
  }
  return current;
}

function unwrapObjectLiteral(expr) {
  const current = unwrapExpression(expr);
  return current && Node.isObjectLiteralExpression(current) ? current : undefined;
}

function collectKeys(literal, literalsByName, keys, visited = new Set()) {
  if (visited.has(literal)) return;
  visited.add(literal);
  for (const property of literal.getProperties()) {
    if (Node.isSpreadAssignment(property)) {
      const target = unwrapExpression(property.getExpression());
      if (target && Node.isObjectLiteralExpression(target)) {
        collectKeys(target, literalsByName, keys, visited);
      } else if (target && Node.isIdentifier(target) && literalsByName.has(target.getText())) {
        collectKeys(literalsByName.get(target.getText()), literalsByName, keys, visited);
      }
      // Ignore a spread whose target is not an object literal in the same file.
      continue;
    }
    const key = propertyKeyName(property);
    if (key !== undefined) keys.add(key);
  }
}

function walkTsFiles(root, relativeDir, found) {
  const dir = path.join(root, relativeDir);
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const relative = relativeDir === "" ? entry.name : relativeDir + "/" + entry.name;
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && entry.name !== ".git") walkTsFiles(root, relative, found);
    } else if (entry.isFile() && (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx"))) {
      found.push(relative);
    }
  }
}

// Finds every methods object in file or targetDir: any object literal passed to defineStorageMethods,
// named in spec.objects, or named *Methods at the top level of file or a .ts or .tsx file under targetDir.
function methodsObjectsIn(root, newTree, config, spec) {
  const defineRe = new RegExp("^" + DEFINE_CALL + "\\(" + escapeRegExp(config.className) + ", (\\w+)\\);$");
  const definedLocals = new Set();
  for (const statement of newTree.source.getStatements()) {
    const match = defineRe.exec(statement.getText());
    if (match) definedLocals.add(match[1]);
  }
  const imports = importTable(newTree.source);
  const fileDir = path.posix.dirname(config.file);
  const registered = new Set();
  for (const local of definedLocals) {
    const entry = imports.get(local);
    if (entry && entry.spec.startsWith(".")) {
      const base = path.posix.join(fileDir, entry.spec).replace(/\.tsx?$/, "");
      const exportName = entry.kind === "named" ? entry.imported : local;
      registered.add(base + ".ts:" + exportName);
      registered.add(base + ".tsx:" + exportName);
    } else {
      registered.add(config.file + ":" + local);
    }
  }
  for (const [object, file] of Object.entries(spec.objects)) {
    registered.add(file + ":" + object);
  }

  const files = [config.file];
  const targetTs = [];
  walkTsFiles(root, config.targetDir, targetTs);
  for (const file of targetTs.sort()) if (file !== config.file) files.push(file);

  let extraProject = null;
  const objects = [];
  for (const file of files) {
    const abs = path.join(root, file);
    let sourceFile = file === config.file ? newTree.source : (newTree.targets[file] ?? newTree.project.getSourceFile(abs));
    if (!sourceFile) {
      if (!extraProject) extraProject = new Project({ skipAddingFilesFromTsConfig: true });
      sourceFile = extraProject.addSourceFileAtPath(abs);
    }
    const literalsByName = new Map();
    for (const statement of sourceFile.getStatements()) {
      if (!Node.isVariableStatement(statement)) continue;
      for (const decl of statement.getDeclarations()) {
        const literal = unwrapObjectLiteral(decl.getInitializer());
        if (literal) literalsByName.set(decl.getName(), literal);
      }
    }
    for (const [name, literal] of literalsByName) {
      if (!registered.has(file + ":" + name) && !name.endsWith("Methods")) continue;
      const keys = new Set();
      collectKeys(literal, literalsByName, keys);
      objects.push({ file, object: name, keys });
    }
  }
  return objects;
}

// Tokens of a declaration without a leading "export", so a declaration that a step exported keeps its hash.
function declarationHash(decl) {
  const tokens = scanTokens(decl.getText());
  return sha256((tokens[0] === "export" ? tokens.slice(1) : tokens).join(" "));
}

function bindingKey(tree, unit, shift, id) {
  let symbol = id.getSymbol();
  if (!symbol) return "none";
  if (symbol.isAlias()) symbol = symbol.getAliasedSymbol() ?? symbol;
  const decl = symbol.getDeclarations()[0];
  if (!decl) return "nodecl:" + symbol.getName();
  if (decl.getSourceFile() === unit.getSourceFile() && decl.getPos() >= unit.getPos() && decl.getEnd() <= unit.getEnd()) {
    const offset = lfOffset(unit.getSourceFile(), decl.getStart(), unit.getStart());
    return "local:" + (offset > 0 ? offset - shift : offset) + ":" + symbol.getName();
  }
  const filePath = normalizeDrive(toPosix(decl.getSourceFile().getFilePath()));
  const marker = filePath.lastIndexOf("/node_modules/");
  const relative = marker >= 0 ? filePath.slice(marker + "/node_modules/".length) : path.posix.relative(tree.root, filePath);
  if (relative === tree.config.file || relative.startsWith(tree.config.targetDir + "/")) {
    return "split:" + symbol.getName() + ":" + decl.getKindName() + ":" + declarationHash(decl);
  }
  return relative + ":" + lfOffset(decl.getSourceFile(), decl.getStart());
}

function openTree(root, config, extra) {
  const fsRoot = realpathSync.native(root);
  const tsConfig = config.tsconfig === undefined ? "tsconfig.json" : config.tsconfig;
  const projectOptions =
    tsConfig === null
      ? {
          compilerOptions: {
            allowJs: true,
            checkJs: false,
            module: ts.ModuleKind.NodeNext,
            moduleResolution: ts.ModuleResolutionKind.NodeNext,
          },
          skipAddingFilesFromTsConfig: true,
        }
      : {
          tsConfigFilePath: path.join(fsRoot, tsConfig),
          ...(config.mode === "module" ? { compilerOptions: { allowJs: true, checkJs: false } } : {}),
          skipAddingFilesFromTsConfig: true,
        };
  const project = new Project(projectOptions);
  const source = project.addSourceFileAtPath(path.join(fsRoot, config.file));
  const targets = {};
  for (const file of extra) {
    if (existsSync(path.join(fsRoot, file))) targets[file] = project.addSourceFileAtPath(path.join(fsRoot, file));
  }
  project.resolveSourceFileDependencies();
  return { root: normalizeDrive(toPosix(fsRoot)), fsRoot, config, project, source, targets };
}

// C1 to C5 on the base tree and the new tree.
function checkUnits(baseTree, newTree, config, spec, fail) {
  const bcls = baseTree.source.getClass(config.className);
  const ncls = newTree.source.getClass(config.className);
  if (!bcls || !ncls) {
    fail("C1 member", "class " + config.className + " is missing in " + (bcls ? "HEAD" : "the merge base"));
    return { units: 0, identifiers: 0 };
  }
  const units = [];
  const methodsObjects = methodsObjectsIn(newTree.fsRoot, newTree, config, spec);
  for (const [method, object] of Object.entries(spec.methods)) {
    const base = bcls.getMethod(method);
    const targetFile = newTree.targets[spec.objects[object]];
    const literal = targetFile
      ?.getVariableDeclaration(object)
      ?.getInitializerIfKind(ts.SyntaxKind.ObjectLiteralExpression);
    if (!base) {
      fail("C1 member", method + " is not a method of the base class");
      continue;
    }
    if (!literal) {
      fail("C1 member", object + " is not an object in " + spec.objects[object]);
      continue;
    }
    const found = literal.getProperties().filter((property) => memberName(property) === method);
    if (found.length !== 1 || !Node.isMethodDeclaration(found[0])) {
      fail("C1 member", method + " is not a method of " + object + " exactly once");
      continue;
    }
    if (ncls.getMembers().some((member) => memberName(member) === method)) fail("C1 member", method + " is still in the class");
    const expectedFile = spec.objects[object];
    for (const other of methodsObjects) {
      if (other.file === expectedFile && other.object === object) continue;
      if (other.keys.has(method)) {
        fail("C1 member", method + " is also a key in " + other.object + " (" + other.file + ")");
      }
    }
    units.push([method, base, found[0], 0]);
  }
  for (const [name, file] of Object.entries(spec.movedTop)) {
    const base = baseTree.source.getStatements().find((statement) => declName(statement) === name);
    const moved = newTree.targets[file]?.getStatements().filter((statement) => declName(statement) === name) ?? [];
    if (!base || moved.length !== 1) {
      fail("C1 member", name + " is not in exactly one place (" + (base ? "" : "missing at the merge base, ") + moved.length + " in " + file + ")");
      continue;
    }
    if (newTree.source.getStatements().some((statement) => declName(statement) === name)) fail("C1 member", name + " is still in " + config.file);
    const exported = typeof base.hasExportKeyword === "function" && base.hasExportKeyword();
    units.push([name, base, moved[0], exported ? 0 : 1]);
  }

  // C1: the statement of each object is "export const <object> = {", then each method of the spec for this object
  // followed by ",", then "};". So a spread, a property, a getter or a second declarator cannot add code to it.
  for (const [object, file] of Object.entries(spec.objects)) {
    const sourceFile = newTree.targets[file];
    if (!sourceFile) continue;
    const statements = sourceFile.getStatements().filter((statement) => declName(statement) === object);
    const literal =
      statements.length === 1 && Node.isVariableStatement(statements[0])
        ? statements[0].getDeclarations()[0].getInitializerIfKind(ts.SyntaxKind.ObjectLiteralExpression)
        : undefined;
    if (!literal) {
      fail("C1 member", file + ": " + object + " is not one object statement");
      continue;
    }
    const expected = scanTokens("export const " + object + " = {");
    for (const property of literal.getProperties()) {
      const name = memberName(property);
      if (!Node.isMethodDeclaration(property) || !Object.hasOwn(spec.methods, name) || spec.methods[name] !== object) {
        fail("C1 member", file + ": " + object + " holds " + property.getText().split(/\r?\n/)[0] + ", which is not a method of the step spec for " + object);
      }
      expected.push(...scanTokens(property.getText(true)), ",");
    }
    expected.push("}", ";");
    const diff = firstDiff(expected, scanTokens(statements[0].getText(true)));
    if (diff !== null) fail("C1 member", file + ": the statement of " + object + " holds more than its methods, at token " + diff);
  }

  // C1: a new target file holds only imports and the units that the step spec names for that file.
  // Each import binds a name, and each name is used, so an import cannot run code of its own.
  for (const [file, sourceFile] of Object.entries(newTree.targets)) {
    const own = new Set([
      ...Object.entries(spec.objects).filter(([, home]) => home === file).map(([name]) => name),
      ...Object.entries(spec.movedTop).filter(([, home]) => home === file).map(([name]) => name),
    ]);
    const used = new Set();
    for (const statement of sourceFile.getStatements()) {
      if (Node.isImportDeclaration(statement)) continue;
      if (!own.has(declName(statement))) {
        fail("C1 member", file + ": " + statement.getText().split(/\r?\n/)[0] + " is not an import or a unit of the step spec");
      }
      for (const name of identifiersOf(statement)) used.add(name);
    }
    for (const decl of sourceFile.getImportDeclarations()) {
      const names = bindingNames(decl);
      if (names.length === 0) fail("C1 member", file + ": " + decl.getText() + " is an import with no names");
      for (const name of names) if (!used.has(name)) fail("C1 member", file + ": " + name + " from " + decl.getModuleSpecifierValue() + " is imported but not used");
    }
  }

  // C2: the tokens of each unit are the same, except one added export.
  for (const [name, base, moved, added] of units) {
    const before = scanTokens(base.getText(true));
    let after = scanTokens(moved.getText(true));
    if (added) {
      if (after[0] !== "export") {
        fail("C2 tokens", name + ": expected one added export");
        continue;
      }
      after = after.slice(1);
    }
    const diff = firstDiff(before, after);
    if (diff !== null) fail("C2 tokens", name + " differs at token " + diff);
  }

  // C3: the rest of the file has the same tokens, outside imports and the glue of this step.
  const movedTop = new Set(Object.keys(spec.movedTop));
  const methods = new Set(Object.keys(spec.methods));
  const { glue, byObject } = glueOf(newTree.source, config, new Set(Object.keys(spec.objects)));
  // C3: each object of the spec has one type alias and one interface merge before the class, and one define call after it.
  // Without the define call the methods are missing from the prototype at run time, and C5 cannot see that.
  const classIndex = newTree.source.getStatements().indexOf(ncls);
  for (const [object, found] of byObject) {
    const counts = "type " + found.type.length + ", interface " + found.merge.length + ", " + DEFINE_CALL + " " + found.define.length;
    if (found.type.length !== 1 || found.merge.length !== 1 || found.define.length !== 1) {
      fail("C3 rest", config.file + ": " + object + " needs one type alias, one interface merge and one " + DEFINE_CALL + " call (" + counts + ")");
    } else if (!(found.type[0] < found.merge[0] && found.merge[0] < classIndex && classIndex < found.define[0])) {
      fail("C3 rest", config.file + ": the glue of " + object + " is not in the order type, interface, class, " + DEFINE_CALL);
    }
  }
  const restBase = baseTree.source
    .getStatements()
    .filter((statement) => !Node.isImportDeclaration(statement) && !movedTop.has(declName(statement)))
    .flatMap((statement) => scanTokens(statement === bcls ? cutMembers(bcls, (member) => methods.has(memberName(member))) : statement.getText(true)));
  const restNew = newTree.source
    .getStatements()
    .filter((statement) => !Node.isImportDeclaration(statement) && !glue.has(statement))
    .flatMap((statement) => scanTokens(statement.getText(true)));
  const restDiff = firstDiff(restBase, restNew);
  if (restDiff !== null) fail("C3 rest", config.file + " differs at token " + restDiff);

  // C3: each import of the file is the same as at the merge base, or is a new import of a name this step moved
  // into targetDir, or of the define helper. A dropped import name is unused.
  const fileDir = path.posix.dirname(config.file);
  const homeOf = new Map([[DEFINE_CALL, config.defineHelper]]);
  for (const [name, file] of Object.entries(spec.movedTop)) homeOf.set(name, file);
  for (const [name, file] of Object.entries(spec.objects)) homeOf.set(name, file);
  const pointsHome = (local, entry) => {
    const home = homeOf.get(local);
    if (!home || !home.startsWith(config.targetDir + "/") || entry.kind !== "named" || entry.imported !== local) return false;
    return entry.spec.startsWith(".") && path.posix.join(fileDir, entry.spec) + ".ts" === home;
  };
  const baseImports = importTable(baseTree.source);
  const newImports = importTable(newTree.source);
  for (const [local, entry] of newImports) {
    const old = baseImports.get(local);
    if (old) {
      const same = old.spec === entry.spec && old.kind === entry.kind && old.imported === entry.imported && old.typeOnly === entry.typeOnly;
      if (!same) fail("C3 rest", local + " from " + entry.spec + " was imported from " + old.spec + " at the merge base");
    } else if (!pointsHome(local, entry)) {
      fail("C3 rest", local + " from " + entry.spec + " is a new import that this step does not explain");
    }
  }
  // C3: an import with no names runs its module for an effect. The same such imports are at the merge base and at HEAD.
  const bare = (sourceFile) =>
    sourceFile
      .getImportDeclarations()
      .filter((decl) => bindingNames(decl).length === 0)
      .map((decl) => decl.getModuleSpecifierValue())
      .sort();
  const bareBase = bare(baseTree.source);
  const bareNew = bare(newTree.source);
  if (bareBase.join("\n") !== bareNew.join("\n")) {
    fail("C3 rest", "the imports with no names differ: [" + bareBase.join(", ") + "] vs [" + bareNew.join(", ") + "]");
  }

  const used = new Set();
  for (const statement of newTree.source.getStatements()) {
    if (!Node.isImportDeclaration(statement)) for (const name of identifiersOf(statement)) used.add(name);
  }
  for (const [local] of baseImports) {
    if (!newImports.has(local) && used.has(local)) fail("C3 rest", local + " was dropped from the imports but is still used");
  }

  // C4: each identifier of each unit binds to the same declaration.
  let identifiers = 0;
  for (const [name, base, moved, added] of units) {
    const before = base.getDescendantsOfKind(ts.SyntaxKind.Identifier);
    const after = moved.getDescendantsOfKind(ts.SyntaxKind.Identifier);
    if (before.length !== after.length) {
      fail("C4 binding", name + ": identifier count " + before.length + " vs " + after.length);
      continue;
    }
    for (let i = 0; i < before.length; i += 1) {
      identifiers += 1;
      const keyBefore = bindingKey(baseTree, base, 0, before[i]);
      const keyAfter = bindingKey(newTree, moved, added ? "export ".length : 0, after[i]);
      if (keyBefore !== keyAfter) {
        fail("C4 binding", name + " identifier " + before[i].getText() + " line " + before[i].getStartLineNumber() + ": " + keyBefore + " vs " + keyAfter);
      }
    }
  }

  // C5: the class has the same member names, and each member has the same type.
  const typeText = (tree, cls, symbol) =>
    tree.project.getTypeChecker().getTypeText(symbol.getTypeAtLocation(cls), cls, ts.TypeFormatFlags.NoTruncation);
  const baseType = bcls.getType();
  const newType = ncls.getType();
  const baseNames = baseType.getProperties().map((symbol) => symbol.getName()).sort();
  const newNames = newType.getProperties().map((symbol) => symbol.getName()).sort();
  const lost = baseNames.filter((name) => !newNames.includes(name));
  const gained = newNames.filter((name) => !baseNames.includes(name));
  if (lost.length > 0 || gained.length > 0) {
    fail("C5 shape", "member names differ: " + [...lost.map((name) => "-" + name), ...gained.map((name) => "+" + name)].join(", "));
  }
  for (const name of baseNames) {
    const before = baseType.getProperty(name);
    const after = newType.getProperty(name);
    if (!before || !after) continue;
    const typeBefore = typeText(baseTree, bcls, before);
    const typeAfter = typeText(newTree, ncls, after);
    if (typeBefore !== typeAfter) fail("C5 shape", name + ": " + typeBefore + " vs " + typeAfter);
  }
  return { units: units.length, identifiers };
}

function formatVerifyError(message) {
  const lines = String(message)
    .split(/\r?\n/)
    .filter((line) => line.length > 0);
  if (lines.length === 0) return ["split:verify: unexpected error"];
  return lines.map((line) => (line.startsWith("split:verify: ") ? line : "split:verify: " + line));
}

// Checks out the merge base into a temporary worktree, links node_modules to the root, and runs fn on it.
export function withBaseTree(root, mergeBase, fn, hooks = {}) {
  const unlink = hooks.unlink ?? unlinkSync;
  const dir = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "split-verify-base-")));
  const link = path.join(dir, "node_modules");
  let added = false;
  let linked = false;
  let primaryError;
  let hasPrimary = false;
  try {
    git(root, "worktree", "add", "--detach", "--quiet", dir, mergeBase);
    added = true;
    if (existsSync(link)) {
      throw new SplitInputError("the merge base holds node_modules. A base tree must reach packages through the link");
    }
    const target = path.join(root, "node_modules");
    if (!existsSync(target)) throw new SplitInputError("node_modules: not found in " + root + ". Install the packages first");
    symlinkSync(target, link, "junction");
    linked = true;
    return fn(dir);
  } catch (error) {
    primaryError = error;
    hasPrimary = true;
    throw error;
  } finally {
    let cleanupError = null;
    try {
      // Unlink the junction first. On Windows, a remove or an rm that meets it can delete the files of the real node_modules.
      // If unlink throws, skip worktree remove and rmSync so they cannot follow the link into the real node_modules.
      if (linked && lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) unlink(link);
      if (added) {
        try {
          git(root, "worktree", "remove", "--force", dir);
        } catch {
          // The prune below clears the record when the remove fails.
        }
      }
      rmSync(dir, { recursive: true, force: true });
      git(root, "worktree", "prune");
    } catch (error) {
      cleanupError = error;
    }
    if (cleanupError) {
      if (hasPrimary) {
        if (primaryError && typeof primaryError === "object") {
          primaryError.cleanupError = cleanupError;
        } else {
          const detail = cleanupError instanceof Error ? cleanupError.message : String(cleanupError);
          process.stderr.write("split:verify: base worktree cleanup failed: " + detail + "\n");
        }
      } else {
        throw cleanupError;
      }
    }
  }
}

function runChecks(root, config, options) {
  const { base, onBaseTree, unlink } = options ?? {};
  if (typeof base !== "string" || base === "" || base.startsWith("-")) throw new SplitInputError(USAGE);
  const failures = [];
  const fail = (check, message) => failures.push(check + ": " + message);
  let mergeBase;
  try {
    mergeBase = git(root, "merge-base", base, "HEAD");
  } catch (error) {
    throw new SplitInputError("--base " + base + ": no merge base with HEAD: " + error.message);
  }
  if (git(root, "status", "--porcelain", "--untracked-files=no") !== "") {
    throw new SplitInputError("the working tree has changes to tracked files. Commit them, so verify reads HEAD");
  }
  const changes = changesOf(root, mergeBase);

  // The rows of the stepsDir table. Only *.json files under stepsDir are step specs.
  const inSteps = changes.filter(([, file]) => file.startsWith(config.stepsDir + "/"));
  const specChanges = inSteps.filter(([, file]) => file.endsWith(".json"));
  const nonSpecs = inSteps.filter(([, file]) => !file.endsWith(".json"));
  if (specChanges.length === 0) {
    if (nonSpecs.length > 0) {
      for (const [status, file] of nonSpecs) fail("C0 scope", file + " (" + status + "): not a step spec");
      return { exitCode: 1, failures };
    }
    return { exitCode: 0, failures, notes: ["split:verify: no new step spec"] };
  }
  const added = specChanges.filter(([status]) => status === "A").map(([, file]) => file);
  const changed = specChanges.filter(([status]) => status !== "A").map(([, file]) => file);
  for (const file of changed) fail("steps", file + ": a merged step spec changed. A merged spec is a record");
  if (added.length > 1) fail("steps", "one pull request holds one step, and these specs are new: " + added.join(", "));
  if (failures.length > 0) return { exitCode: 1, failures };
  const specPath = added[0];

  // Steps 1 and 2: the full test suite runs, and the packages do not change.
  if (process.env.SPLIT_FULL_TESTS !== "1") fail("C8 tests", "a step needs the full test suite. Set SPLIT_FULL_TESTS=1 only with the full-ci scope");
  const lockBase = blobOf(root, mergeBase, LOCK_FILE);
  const lockHead = blobOf(root, "HEAD", LOCK_FILE);
  if (lockBase !== lockHead) fail("lockfile", LOCK_FILE + " changed: " + lockBase + " vs " + lockHead + ". A step does not change packages");
  if (failures.length > 0) return { exitCode: 1, failures };

  const spec = readSpec(root, specPath);
  const targetConfig = resolveSpecTarget(config, spec, specPath);
  checkScope(changes, targetConfig, spec, specPath, fail);
  if (!existsSync(path.join(root, targetConfig.file))) {
    if (failures.length === 0) fail("C0 scope", targetConfig.file + " (D): the source file was deleted");
    return { exitCode: 1, failures };
  }
  const targetFiles = [...new Set([...Object.values(spec.objects ?? {}), ...Object.values(spec.movedTop)])];
  const summary = withBaseTree(
    root,
    mergeBase,
    (baseRoot) => {
      if (onBaseTree) onBaseTree(baseRoot);
      const baseTree = openTree(baseRoot, targetConfig, []);
      const newTree = openTree(root, targetConfig, targetFiles);
      for (const file of targetFiles) if (!newTree.targets[file]) fail("C1 member", file + ": the target file is missing");
      if (targetConfig.mode === "module") {
        return checkModuleUnits(baseTree, newTree, targetConfig, spec, changes, fail, { bindingKey, bindingNames });
      }
      return checkUnits(baseTree, newTree, targetConfig, spec, fail);
    },
    { unlink },
  );
  if (failures.length > 0) return { exitCode: 1, failures };
  const label = targetConfig.mode === "module" ? "C0 to C8" : "C0 to C5, C8";
  return {
    exitCode: 0,
    failures,
    notes: ["split:verify: " + specPath + " passes " + label + " and the lockfile check (" + summary.units + " units, " + summary.identifiers + " identifiers)"],
  };
}

export function verify(root, config, options) {
  try {
    const { exitCode, failures, notes = [] } = runChecks(root, config, options);
    for (const note of notes) (options?.say ?? ((line) => process.stdout.write(line + "\n")))(note);
    return { exitCode, failures };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const failures = formatVerifyError(message);
    if (error && typeof error === "object" && error.cleanupError) {
      const cleanup = error.cleanupError instanceof Error ? error.cleanupError.message : String(error.cleanupError);
      failures.push(...formatVerifyError("base worktree cleanup failed: " + cleanup));
    }
    return { exitCode: 2, failures };
  }
}

export function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--base" && i + 1 < argv.length) {
      options.base = argv[i + 1];
      i += 1;
    } else {
      throw new SplitInputError(USAGE);
    }
  }
  if (!options.base) throw new SplitInputError(USAGE);
  return options;
}

if (isMain(import.meta.url)) {
  runMain(() => {
    try {
      const options = parseArgs(process.argv.slice(2));
      const root = process.cwd();
      const result = verify(root, loadConfig(root), options);
      for (const failure of result.failures) process.stderr.write(failure + "\n");
      return result.exitCode;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      for (const line of formatVerifyError(message)) process.stderr.write(line + "\n");
      return 2;
    }
  });
}
