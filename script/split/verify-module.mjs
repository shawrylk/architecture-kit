// Vendored from architecture-harness 0.37.0 (templates/vendor/split/verify-module.mjs). Do not edit. Check with: pnpm kit:drift
import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { Node, Project, ts } from "ts-morph";
import {
  declNames,
  firstDiff,
  identifiersOf,
  importTable,
  isDefaultExport,
  resolvesToHome,
  scanTokens,
} from "./lib.mjs";

const MODULE_EXTS = [".mjs", ".js", ".ts", ".mts", ".tsx"];
const SYNTAX_EXTS = [".mjs", ".js"];

function reasonLine(error) {
  const lines = (String(error.stderr ?? "") + "\n" + String(error.stdout ?? ""))
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines[0] ?? error.message;
}

function isFile(fullPath) {
  try {
    return existsSync(fullPath) && statSync(fullPath).isFile();
  } catch {
    return false;
  }
}

function resolveLocalModule(fsRoot, fromFile, spec) {
  if (!spec.startsWith(".")) return null;
  const candidate = path.posix.join(path.posix.dirname(fromFile), spec);
  if (isFile(path.join(fsRoot, candidate))) return candidate;
  for (const ext of MODULE_EXTS) {
    if (isFile(path.join(fsRoot, candidate + ext))) return candidate + ext;
  }
  for (const ext of MODULE_EXTS) {
    if (isFile(path.join(fsRoot, candidate + "/index" + ext))) return candidate + "/index" + ext;
  }
  return null;
}

// Collects local relative import and re-export edges for C7 cycle checks.
function checkCycles(newTree, config, spec, changes, fail) {
  const isModule = (file) => MODULE_EXTS.some((ext) => file.endsWith(ext));
  const seeds = [...new Set([
    config.file,
    ...Object.values(spec.movedTop),
    ...changes.filter(([status, file]) => status !== "D" && isModule(file)).map(([, file]) => file),
  ])].sort();

  const graphProject = new Project({
    compilerOptions: { allowJs: true, checkJs: false },
    skipAddingFilesFromTsConfig: true,
  });
  const edgesCache = new Map();
  const edgesOf = (file) => {
    if (edgesCache.has(file)) return edgesCache.get(file);
    const full = path.join(newTree.fsRoot, file);
    let sf = file === config.file ? newTree.source : newTree.targets[file];
    if (!sf && isFile(full)) sf = graphProject.addSourceFileAtPath(full);
    const next = [];
    if (sf) {
      const specs = [
        ...sf.getImportDeclarations().map((decl) => decl.getModuleSpecifierValue()),
        ...sf.getExportDeclarations().filter((decl) => decl.hasModuleSpecifier()).map((decl) => decl.getModuleSpecifierValue()),
      ];
      for (const specStr of specs) {
        const target = resolveLocalModule(newTree.fsRoot, file, specStr);
        if (target) next.push(target);
      }
    }
    edgesCache.set(file, next);
    return next;
  };

  const state = new Map();
  const stack = [];
  const reported = new Set();
  const visit = (file) => {
    state.set(file, 1);
    stack.push(file);
    for (const next of edgesOf(file)) {
      const nextState = state.get(next) ?? 0;
      if (nextState === 1) {
        const cycle = [...stack.slice(stack.indexOf(next)), next];
        const key = cycle.join(" -> ");
        if (!reported.has(key)) {
          reported.add(key);
          fail("C7 cycles", key);
        }
      } else if (nextState === 0) {
        visit(next);
      }
    }
    stack.pop();
    state.set(file, 2);
  };
  for (const seed of seeds) {
    if ((state.get(seed) ?? 0) === 0 && isFile(path.join(newTree.fsRoot, seed))) visit(seed);
  }
}

// Runs node --check on changed .mjs and .js files, and tsc when tsconfig is set.
function checkSyntaxAndTypes(newTree, config, spec, changes, fail) {
  const isSyntaxFile = (file) => SYNTAX_EXTS.some((ext) => file.endsWith(ext));
  const files = [...new Set([
    config.file,
    ...Object.values(spec.movedTop),
    ...changes.filter(([status]) => status !== "D").map(([, file]) => file),
  ])]
    .filter((file) => isSyntaxFile(file) && isFile(path.join(newTree.fsRoot, file)))
    .sort();
  for (const file of files) {
    try {
      execFileSync(process.execPath, ["--check", path.join(newTree.fsRoot, file)], {
        cwd: newTree.fsRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      fail("C6 syntax", file + ": " + reasonLine(error));
    }
  }
  if (config.tsconfig !== null) {
    const tscBin = path.join(newTree.fsRoot, "node_modules", "typescript", "bin", "tsc");
    if (isFile(tscBin)) {
      try {
        execFileSync(process.execPath, [tscBin, "--noEmit", "-p", config.tsconfig], {
          cwd: newTree.fsRoot,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (error) {
        fail("C6 types", reasonLine(error));
      }
    } else {
      const diags = newTree.project.getPreEmitDiagnostics();
      if (diags.length > 0) {
        fail("C6 types", diags[0].getMessageText().toString());
      }
    }
  }
}

function exportsMap(tree, includeType) {
  const sym = tree.source.getSymbol();
  if (!sym) return new Map();
  const checker = tree.project.getTypeChecker();
  const map = new Map();
  for (const exp of checker.getExportsOfModule(sym)) {
    const resolved = exp.isAlias() ? (exp.getAliasedSymbol() ?? exp) : exp;
    const decl = resolved.getDeclarations()[0];
    const kind = decl ? decl.getKindName() : "unresolved";
    const type = includeType
      ? checker.getTypeText(resolved.getTypeAtLocation(tree.source), tree.source, ts.TypeFormatFlags.NoTruncation)
      : null;
    map.set(exp.getName(), { kind, type });
  }
  return map;
}

// Checks C1 to C7 on a module-mode split step.
export function checkModuleUnits(baseTree, newTree, config, spec, changes, fail, helpers) {
  const baseDecls = new Map();
  for (const statement of baseTree.source.getStatements()) {
    if (isDefaultExport(statement)) continue;
    const names = declNames(statement);
    if (names.length === 1) baseDecls.set(names[0], statement);
  }

  const units = [];
  const exportedMoved = new Set();
  const movedEntries = Object.entries(spec.movedTop);
  if (movedEntries.length === 0) fail("C1 member", "spec.movedTop is empty");

  for (const [name, file] of movedEntries) {
    if (!file.startsWith(config.targetDir + "/") || file.includes("..")) {
      fail("C1 member", file + ": must be inside " + config.targetDir);
      continue;
    }
    const base = baseDecls.get(name);
    const moved = newTree.targets[file]?.getStatements().filter((statement) => declNames(statement).includes(name)) ?? [];
    if (!base || moved.length !== 1) {
      fail("C1 member", name + " is not in exactly one place (" + (base ? "" : "missing at the merge base, ") + moved.length + " in " + file + ")");
      continue;
    }
    if (newTree.source.getStatements().some((statement) => declNames(statement).includes(name))) {
      fail("C1 member", name + " is still in " + config.file);
    }
    const exported = typeof base.hasExportKeyword === "function" && base.hasExportKeyword();
    if (exported) exportedMoved.add(name);
    units.push([name, base, moved[0], exported ? 0 : 1]);
  }

  for (const [file, sourceFile] of Object.entries(newTree.targets)) {
    const own = new Set(movedEntries.filter(([, home]) => home === file).map(([name]) => name));
    const used = new Set();
    for (const statement of sourceFile.getStatements()) {
      if (Node.isImportDeclaration(statement)) continue;
      const names = declNames(statement);
      if (isDefaultExport(statement) || names.length !== 1 || !own.has(names[0])) {
        fail("C1 member", file + ": " + statement.getText().split(/\r?\n/)[0] + " is not an import or a unit of the step spec");
      }
      for (const name of identifiersOf(statement)) used.add(name);
    }
    for (const decl of sourceFile.getImportDeclarations()) {
      const names = helpers.bindingNames(decl);
      if (names.length === 0) fail("C1 member", file + ": " + decl.getText() + " is an import with no names");
      for (const name of names) {
        if (!used.has(name)) fail("C1 member", file + ": " + name + " from " + decl.getModuleSpecifierValue() + " is imported but not used");
      }
    }
  }

  // C2: the tokens of each moved unit match, except one added export keyword.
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

  // C3: rest of config.file, imports, and named re-exports.
  const fileDir = path.posix.dirname(config.file);
  for (const [name, home] of Object.entries(spec.reexports)) {
    if (spec.movedTop[name] !== home) {
      fail("C3 rest", "reexport " + name + " -> " + home + " does not match movedTop");
    } else if (!exportedMoved.has(name)) {
      fail("C3 rest", name + " was not exported at the merge base");
    }
  }
  for (const name of exportedMoved) {
    if (spec.reexports[name] !== spec.movedTop[name]) {
      fail("C3 rest", "moved export " + name + " is missing from spec.reexports");
    }
  }
  const reexportNames = new Set(Object.keys(spec.reexports));
  const reexportHomes = new Set(Object.values(spec.reexports));
  const stepReexports = new Set();
  const seenReexports = new Set();
  for (const statement of newTree.source.getStatements()) {
    if (!Node.isExportDeclaration(statement) || !statement.hasModuleSpecifier()) continue;
    const specStr = statement.getModuleSpecifierValue();
    const named = statement.getNamedExports();
    const touchesStep =
      named.some((item) => reexportNames.has(item.getNameNode().getText())) ||
      [...reexportHomes].some((home) => resolvesToHome(fileDir, specStr, home));
    if (!touchesStep) continue;
    stepReexports.add(statement);
    if (statement.isNamespaceExport() || named.length === 0) {
      fail("C3 rest", config.file + ": " + statement.getText() + " must use named re-exports");
      continue;
    }
    for (const item of named) {
      const orig = item.getNameNode().getText();
      const alias = item.getAliasNode()?.getText();
      const home = spec.reexports[orig];
      if (!home) {
        fail("C3 rest", config.file + ": re-export " + orig + " is not in spec.reexports");
      } else if (alias && alias !== orig) {
        fail("C3 rest", config.file + ": re-export " + orig + " as " + alias + " changes the exported name");
      } else if (!resolvesToHome(fileDir, specStr, home)) {
        fail("C3 rest", config.file + ": re-export " + orig + " points to " + specStr + " instead of " + home);
      } else if (seenReexports.has(orig)) {
        fail("C3 rest", config.file + ": " + orig + " is re-exported more than once");
      } else {
        seenReexports.add(orig);
      }
    }
  }
  for (const name of reexportNames) {
    if (!seenReexports.has(name)) fail("C3 rest", config.file + ": missing re-export for " + name);
  }

  const movedTop = new Set(Object.keys(spec.movedTop));
  const restBase = baseTree.source
    .getStatements()
    .filter((statement) => !Node.isImportDeclaration(statement) && !declNames(statement).some((name) => movedTop.has(name)))
    .flatMap((statement) => scanTokens(statement.getText(true)));
  const restNew = newTree.source
    .getStatements()
    .filter((statement) => !Node.isImportDeclaration(statement) && !stepReexports.has(statement))
    .flatMap((statement) => scanTokens(statement.getText(true)));
  const restDiff = firstDiff(restBase, restNew);
  if (restDiff !== null) fail("C3 rest", config.file + " differs at token " + restDiff);

  const homeOf = new Map(movedEntries);
  const pointsHome = (local, entry) => {
    const home = homeOf.get(local);
    return Boolean(home && home.startsWith(config.targetDir + "/") && entry.kind === "named" && entry.imported === local && resolvesToHome(fileDir, entry.spec, home));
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
  const bare = (sourceFile) =>
    sourceFile
      .getImportDeclarations()
      .filter((decl) => helpers.bindingNames(decl).length === 0)
      .map((decl) => decl.getModuleSpecifierValue())
      .sort();
  const bareBase = bare(baseTree.source);
  const bareNew = bare(newTree.source);
  if (bareBase.join("\n") !== bareNew.join("\n")) {
    fail("C3 rest", "the imports with no names differ: [" + bareBase.join(", ") + "] vs [" + bareNew.join(", ") + "]");
  }
  const usedInSource = new Set();
  for (const statement of newTree.source.getStatements()) {
    if (Node.isImportDeclaration(statement)) continue;
    if (Node.isExportDeclaration(statement) && statement.hasModuleSpecifier()) continue;
    for (const name of identifiersOf(statement)) usedInSource.add(name);
  }
  for (const [local] of baseImports) {
    if (!newImports.has(local) && usedInSource.has(local)) fail("C3 rest", local + " was dropped from the imports but is still used");
  }

  // C4: every identifier in each moved unit binds to the same declaration.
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
      const keyBefore = helpers.bindingKey(baseTree, base, 0, before[i]);
      const keyAfter = helpers.bindingKey(newTree, moved, added ? "export ".length : 0, after[i]);
      if (keyBefore !== keyAfter) {
        fail("C4 binding", name + " identifier " + before[i].getText() + " line " + before[i].getStartLineNumber() + ": " + keyBefore + " vs " + keyAfter);
      }
    }
  }

  // C5: export surface of config.file matches in names, declaration kinds, and types when tsconfig exists.
  const includeType = config.tsconfig !== null;
  const baseExports = exportsMap(baseTree, includeType);
  const newExports = exportsMap(newTree, includeType);
  const lost = [...baseExports.keys()].filter((name) => !newExports.has(name)).sort();
  const gained = [...newExports.keys()].filter((name) => !baseExports.has(name)).sort();
  if (lost.length > 0 || gained.length > 0) {
    fail("C5 shape", "exports differ: " + [...lost.map((name) => "-" + name), ...gained.map((name) => "+" + name)].join(", "));
  }
  for (const name of [...baseExports.keys()].sort()) {
    const before = baseExports.get(name);
    const after = newExports.get(name);
    if (!after) continue;
    if (after.kind === "unresolved" || before.kind !== after.kind) {
      fail("C5 shape", name + ": declaration kind " + before.kind + " vs " + after.kind);
    } else if (includeType && before.type !== after.type) {
      fail("C5 shape", name + ": " + before.type + " vs " + after.type);
    }
  }

  checkSyntaxAndTypes(newTree, config, spec, changes, fail);
  checkCycles(newTree, config, spec, changes, fail);
  return { units: units.length, identifiers };
}
