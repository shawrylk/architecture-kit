// Vendored from architecture-harness 0.37.0 (templates/vendor/split/plan.mjs). Do not edit. Check with: pnpm kit:drift
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  SplitInputError,
  closureOf,
  git,
  importTable,
  isMain,
  kebab,
  loadConfig,
  moduleKebab,
  parseTargetFlag,
  resolveTarget,
  runMain,
  sourceSha256,
  toIdentifier,
  topLevel,
} from "./lib.mjs";
import { CENSUS_FILE, identifierCounts, lineSpan, openSource, routeDirPrefix } from "./census.mjs";

export const PLAN_FILE = ".split/split-plan.json";
const BASELINE_FILE = "size-baseline.json";
const DEFAULT_LIMIT = 800;
const CLASS_OPTIONS = ["T", "R"];
const MODULE_OPTIONS = ["E", "H"];

function readLimit(root) {
  let raw;
  try {
    const prefix = git(root, "rev-parse", "--show-prefix");
    const repoPath = path.posix.join(prefix, BASELINE_FILE);
    raw = git(root, "show", `HEAD:${repoPath}`);
  } catch (error) {
    throw new SplitInputError(`${BASELINE_FILE}: cannot read it at HEAD. Run the size ratchet baseline and commit it. ${error.message}`);
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    throw new SplitInputError(`${BASELINE_FILE}: not valid JSON at HEAD: ${error.message}`);
  }
  const limit = data.limit ?? DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1) {
    throw new SplitInputError(`${BASELINE_FILE}: limit must be a positive integer`);
  }
  return limit;
}

// a, b, ... z, aa, ab, ...
function partSuffix(index) {
  const head = index >= 26 ? partSuffix(Math.floor(index / 26) - 1) : "";
  return head + String.fromCharCode(97 + (index % 26));
}

function routeNamer(config, censusData) {
  const prefix = routeDirPrefix(config.routeGlob);
  const files = new Set(censusData.methods.flatMap((method) => method.routeCalls.map((call) => call.file)));
  const stem = (file) => path.posix.basename(file, ".ts");
  const stemCount = new Map();
  for (const file of files) stemCount.set(stem(file), (stemCount.get(stem(file)) ?? 0) + 1);
  return (file) => {
    if (stemCount.get(stem(file)) === 1) return stem(file);
    const rest = file.startsWith(prefix) ? file.slice(prefix.length) : file;
    return rest.replace(/\.ts$/, "").replaceAll("/", "-");
  };
}

// The first entry with the highest count. The input order breaks a tie.
function topEntry(entries, keyOf) {
  let best = null;
  for (const entry of entries) {
    if (best === null || entry.count > best.count) best = entry;
  }
  return best === null ? null : keyOf(best);
}

function sortRefused(refused, nameKey) {
  const seen = new Set();
  return refused
    .slice()
    .sort((a, b) => a.start - b.start)
    .filter((entry) => {
      const id = JSON.stringify([entry.name, entry.reason]);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .map((entry) => ({ [nameKey]: entry.name, reason: entry.reason }));
}

function buildConnectedShared(items, namesOf, tops, stop, targetDir, kebabFn, ext, posOf, bySource) {
  const seenCount = new Map();
  for (const item of items) {
    for (const name of namesOf(item)) seenCount.set(name, (seenCount.get(name) ?? 0) + 1);
  }
  const finalShared = new Set([...seenCount].filter(([, count]) => count > 1).map(([name]) => name));
  const parent = new Map([...finalShared].map((name) => [name, name]));
  const find = (name) => (parent.get(name) === name ? name : find(parent.get(name)));
  for (const name of finalShared) {
    for (const dep of closureOf([name], tops, stop).names) {
      if (finalShared.has(dep)) parent.set(find(dep), find(name));
    }
  }
  const components = new Map();
  for (const name of finalShared) {
    const top = find(name);
    if (!components.has(top)) components.set(top, []);
    components.get(top).push(name);
  }
  const seenTargets = new Set();
  const shared = [...components.values()]
    .map((names) => bySource(names))
    .sort((a, b) => posOf(a[0]) - posOf(b[0]))
    .map((closure) => {
      const target = `${targetDir}/shared/${kebabFn(closure[0])}${ext}`;
      if (seenTargets.has(target)) {
        throw new SplitInputError(`shared helper file collision at ${target}`);
      }
      seenTargets.add(target);
      return {
        closure,
        groups: items
          .filter((item) => closure.some((name) => namesOf(item).has(name)))
          .map((item) => item.name)
          .sort(),
        target,
      };
    });
  return { finalShared, shared };
}

function planModule(root, config, censusData) {
  if (censusData.mode !== "module") {
    throw new SplitInputError("census mode mismatch. Run split:census again.");
  }
  const { sourceFile, text } = openSource(root, config);
  if (censusData.file !== config.file || censusData.sourceSha256 !== sourceSha256(root, config.file, text)) {
    throw new SplitInputError(`${config.file}: changed since the census. Run split:census again.`);
  }
  const limit = readLimit(root);
  const tops = topLevel(sourceFile);
  const imports = importTable(sourceFile);
  const ext = path.posix.extname(config.file);
  const stem = path.posix.basename(config.file, ext);
  const posOf = (name) => tops.get(name).getPos();
  const bySource = (names) => [...names].sort((a, b) => posOf(a) - posOf(b));
  const idCache = new Map();
  const idsOf = (name) => {
    if (!idCache.has(name)) idCache.set(name, identifierCounts(tops.get(name)));
    return idCache.get(name);
  };
  const sharedAmong = (sets) => {
    const counts = new Map();
    for (const set of sets) for (const name of set) counts.set(name, (counts.get(name) ?? 0) + 1);
    return new Set([...counts].filter(([, count]) => count > 1).map(([name]) => name));
  };
  const linesOf = (names, shared) => {
    const own = bySource(names.filter((name) => !shared.has(name)));
    let total = 0;
    const used = new Set();
    for (const name of own) {
      const span = lineSpan(tops.get(name));
      total += span.end - span.start + 1;
      for (const local of idsOf(name).keys()) {
        if (imports.has(local) || shared.has(local)) used.add(local);
      }
    }
    return total + (used.size > 0 ? used.size + 1 : 0) + Math.max(0, own.length - 1);
  };

  const baseRefused = censusData.declarations
    .filter((decl) => decl.refusal !== null)
    .map((decl) => ({ name: decl.name, reason: decl.refusal, start: decl.start }));
  const refusedNames = censusData.declarations
    .filter((decl) => decl.refusal !== null)
    .flatMap((decl) => decl.name.split(", ").map((part) => part.trim()));
  const usable = censusData.declarations.filter((decl) => decl.refusal === null);
  for (const decl of usable) {
    if (!tops.has(decl.name)) {
      throw new SplitInputError(`${config.file}: declaration ${decl.name} not found. Run split:census again.`);
    }
  }

  const buildOptionE = () => {
    const exportsList = usable.filter((decl) => decl.exported);
    const exportNames = exportsList.map((decl) => decl.name);
    const refused = [...baseRefused];
    let candidates = [];
    for (const decl of exportsList) {
      const others = exportNames.filter((name) => name !== decl.name);
      const closure = closureOf([decl.name], tops, [...config.stop, ...others, ...refusedNames]);
      if (closure.stopHit) {
        refused.push({ name: decl.name, reason: `closure reaches ${closure.stopHit.uses}`, start: decl.start });
      } else {
        candidates.push({ name: moduleKebab(decl.name), seed: decl.name, closure, start: decl.start });
      }
    }
    let changed = true;
    while (changed) {
      changed = false;
      const sharedSet = sharedAmong(candidates.map((item) => new Set(item.closure.names)));
      const kept = [];
      for (const item of candidates) {
        const lines = linesOf(item.closure.names, sharedSet);
        if (lines > limit) {
          refused.push({ name: item.seed, reason: `exceeds limit (${lines} > ${limit}); use Option H`, start: item.start });
          changed = true;
        } else {
          kept.push(item);
        }
      }
      candidates = kept;
    }
    const seenFiles = new Map();
    for (const item of candidates) {
      const earlier = seenFiles.get(item.name);
      if (earlier) {
        throw new SplitInputError(`option E: exports ${earlier} and ${item.seed} map to the same file ${item.name}${ext}`);
      }
      seenFiles.set(item.name, item.seed);
    }
    const { finalShared, shared } = buildConnectedShared(
      candidates,
      (item) => new Set(item.closure.names),
      tops,
      [...config.stop, ...refusedNames],
      config.targetDir,
      moduleKebab,
      ext,
      posOf,
      bySource,
    );
    const groups = candidates.map((item) => ({
      name: item.name,
      seeds: [item.seed],
      declarations: bySource(item.closure.names.filter((name) => !finalShared.has(name))),
      lines: linesOf(item.closure.names, finalShared),
      target: `${config.targetDir}/${item.name}${ext}`,
      helpers: bySource(item.closure.names.filter((name) => name !== item.seed)),
    }));
    return { groups, shared, refused: sortRefused(refused, "declaration") };
  };

  const buildOptionH = () => {
    const nonExported = usable.filter((decl) => !decl.exported);
    const nonExportedSet = new Set(nonExported.map((decl) => decl.name));
    const exportedNames = censusData.declarations
      .filter((decl) => decl.exported)
      .flatMap((decl) => decl.name.split(", ").map((part) => part.trim()));
    const referenced = new Set();
    for (const decl of nonExported) {
      for (const helper of decl.helpers) {
        if (helper !== decl.name && nonExportedSet.has(helper)) referenced.add(helper);
      }
    }
    const roots = nonExported.filter((decl) => !referenced.has(decl.name));
    const stopH = [...config.stop, ...exportedNames, ...refusedNames];
    const visited = new Set();
    for (const rootDecl of roots) {
      for (const name of closureOf([rootDecl.name], tops, stopH).names) visited.add(name);
    }
    for (const decl of nonExported) {
      if (visited.has(decl.name)) continue;
      roots.push(decl);
      for (const name of closureOf([decl.name], tops, stopH).names) visited.add(name);
    }
    roots.sort((a, b) => a.start - b.start);

    const refused = [...baseRefused];
    let safeRoots = [];
    for (const rootDecl of roots) {
      const closure = closureOf([rootDecl.name], tops, stopH);
      if (closure.stopHit) {
        refused.push({ name: rootDecl.name, reason: `closure reaches ${closure.stopHit.uses}`, start: rootDecl.start });
      } else {
        safeRoots.push({ root: rootDecl, closure });
      }
    }
    let changed = true;
    while (changed) {
      changed = false;
      const sharedSet = sharedAmong(safeRoots.map((item) => new Set(item.closure.names)));
      const kept = [];
      for (const item of safeRoots) {
        const lines = linesOf(item.closure.names, sharedSet);
        if (lines > limit) {
          refused.push({ name: item.root.name, reason: `exceeds limit (${lines} > ${limit})`, start: item.root.start });
          changed = true;
        } else {
          kept.push(item);
        }
      }
      safeRoots = kept;
    }
    const rootShared = sharedAmong(safeRoots.map((item) => new Set(item.closure.names)));
    const combinedNames = (list) => bySource(new Set(list.flatMap((item) => item.closure.names)));
    const parts = [];
    let current = [];
    for (const item of safeRoots) {
      if (current.length > 0 && linesOf(combinedNames([...current, item]), rootShared) > limit) {
        parts.push(current);
        current = [];
      }
      current.push(item);
    }
    if (current.length > 0) parts.push(current);

    const namedParts = parts.map((items, index) => ({
      name: parts.length === 1 ? `${stem}-helpers` : `${stem}-helpers-${partSuffix(index)}`,
      items,
      names: combinedNames(items),
    }));
    const { finalShared, shared } = buildConnectedShared(
      namedParts,
      (part) => new Set(part.names),
      tops,
      stopH,
      config.targetDir,
      moduleKebab,
      ext,
      posOf,
      bySource,
    );
    const groups = namedParts.map((part) => {
      const rootNames = new Set(part.items.map((item) => item.root.name));
      return {
        name: part.name,
        seeds: part.items.map((item) => item.root.name),
        declarations: bySource(part.names.filter((name) => !finalShared.has(name))),
        lines: linesOf(part.names, finalShared),
        target: `${config.targetDir}/${part.name}${ext}`,
        helpers: bySource(part.names.filter((name) => !rootNames.has(name))),
      };
    });
    return { groups, shared, refused: sortRefused(refused, "declaration") };
  };

  return {
    version: 1,
    mode: "module",
    target: config.target ?? null,
    file: config.file,
    sourceSha256: censusData.sourceSha256,
    limit,
    options: { E: buildOptionE(), H: buildOptionH() },
  };
}

export function plan(root, config, censusData) {
  if (censusData?.version !== 1) {
    throw new SplitInputError("census: unknown version. Run split:census again.");
  }
  if (config.mode === "module") return planModule(root, config, censusData);
  if (censusData.mode === "module") {
    throw new SplitInputError("census mode mismatch. Run split:census again.");
  }
  const { sourceFile, cls, text } = openSource(root, config);
  if (censusData.file !== config.file || censusData.sourceSha256 !== sourceSha256(root, config.file, text)) {
    throw new SplitInputError(`${config.file}: changed since the census. Run split:census again.`);
  }
  const limit = readLimit(root);
  const tops = topLevel(sourceFile);
  const imports = importTable(sourceFile);
  const routeName = routeNamer(config, censusData);
  const posOf = (name) => tops.get(name).getPos();
  const bySource = (names) => [...names].sort((a, b) => posOf(a) - posOf(b));

  const identifiers = new Map();
  const identifiersOf = (key, node) => {
    if (!identifiers.has(key)) identifiers.set(key, identifierCounts(node));
    return identifiers.get(key);
  };

  const usable = censusData.methods.filter((method) => method.refusal === null);
  const baseRefused = censusData.methods
    .filter((method) => method.refusal !== null)
    .map((method) => ({ method: method.name, reason: method.refusal, start: method.start }));
  const facts = new Map();
  for (const method of usable) {
    const node = cls.getMethod(method.name);
    if (!node) {
      throw new SplitInputError(`${config.file}: method ${method.name} not found. Run split:census again.`);
    }
    facts.set(method.name, {
      node,
      span: method.end - method.start + 1,
      closure: closureOf(method.helpers, tops, config.stop),
    });
  }

  const closureNames = (methods) => new Set(methods.flatMap((method) => facts.get(method.name).closure.names));

  // An upper bound of the lines of the new file. See the ruling in the Task 2 brief.
  const linesOf = (methods, shared) => {
    const own = bySource([...closureNames(methods)].filter((name) => !shared.has(name)));
    let total = methods.reduce((sum, method) => sum + facts.get(method.name).span, 0);
    const used = new Set();
    const note = (counts) => {
      for (const local of counts.keys()) {
        if (imports.has(local) || shared.has(local)) used.add(local);
      }
    };
    for (const method of methods) note(identifiersOf(`method:${method.name}`, facts.get(method.name).node));
    for (const name of own) {
      const span = lineSpan(tops.get(name));
      total += span.end - span.start + 1;
      note(identifiersOf(`top:${name}`, tops.get(name)));
    }
    return total + used.size + (own.length + 1) + 2;
  };

  const sharedAmong = (helperSets) => {
    const seen = new Map();
    for (const set of helperSets) {
      for (const name of set) seen.set(name, (seen.get(name) ?? 0) + 1);
    }
    return new Set([...seen].filter(([, count]) => count > 1).map(([name]) => name));
  };

  const buildOption = (option) => {
    const buckets = new Map();
    for (const method of usable) {
      let key;
      let name;
      if (option === "T") {
        key = topEntry(method.tables, (entry) => entry.name);
        name = key === null ? "misc" : kebab(key);
      } else {
        key = topEntry(method.routeCalls, (entry) => entry.file);
        name = key === null ? "misc" : routeName(key);
      }
      const id = key ?? "";
      if (!buckets.has(id)) buckets.set(id, { key, name, methods: [] });
      buckets.get(id).methods.push(method);
    }

    const refused = [...baseRefused];
    const offered = [];
    for (const bucket of buckets.values()) {
      const hit = bucket.methods.map((method) => facts.get(method.name).closure.stopHit).find(Boolean);
      if (hit) {
        for (const method of bucket.methods) {
          refused.push({ method: method.name, reason: `closure reaches ${hit.uses}`, start: method.start });
        }
      } else {
        offered.push(bucket);
      }
    }

    // Split a large group in source order. A helper that two groups of the option share is not counted as own.
    const keyShared = sharedAmong(offered.map((bucket) => closureNames(bucket.methods)));
    const groups = [];
    for (const bucket of offered) {
      let pieces = [bucket.methods];
      if (linesOf(bucket.methods, keyShared) > limit) {
        pieces = [];
        let current = [];
        for (const method of bucket.methods) {
          if (current.length > 0 && linesOf([...current, method], keyShared) > limit) {
            pieces.push(current);
            current = [];
          }
          current.push(method);
        }
        pieces.push(current);
      }
      pieces.forEach((methods, index) => {
        const name = pieces.length === 1 ? bucket.name : `${bucket.name}-${partSuffix(index)}`;
        groups.push({ name, key: bucket.key, methods });
      });
    }

    const finalShared = sharedAmong(groups.map((group) => closureNames(group.methods)));
    const parent = new Map([...finalShared].map((name) => [name, name]));
    const find = (name) => (parent.get(name) === name ? name : find(parent.get(name)));
    for (const name of finalShared) {
      for (const dependency of closureOf([name], tops, config.stop).names) {
        if (finalShared.has(dependency)) parent.set(find(dependency), find(name));
      }
    }
    const components = new Map();
    for (const name of finalShared) {
      const top = find(name);
      if (!components.has(top)) components.set(top, []);
      components.get(top).push(name);
    }
    const shared = [...components.values()]
      .map((names) => bySource(names))
      .sort((a, b) => posOf(a[0]) - posOf(b[0]))
      .map((closure) => ({
        closure,
        groups: groups
          .filter((group) => closure.some((name) => closureNames(group.methods).has(name)))
          .map((group) => group.name)
          .sort(),
        target: `${config.targetDir}/shared/${kebab(closure[0])}.ts`,
      }));

    const seenObjects = new Map();
    const planned = groups.map((group) => {
      const object = `${toIdentifier(group.name)}Methods`;
      const earlier = seenObjects.get(object);
      if (earlier) {
        throw new SplitInputError(`option ${option}: groups ${earlier} and ${group.name} map to the same object name ${object}`);
      }
      seenObjects.set(object, group.name);
      return {
        name: group.name,
        key: group.key,
        methods: group.methods.map((method) => method.name),
        lines: linesOf(group.methods, finalShared),
        object,
        type: object[0].toUpperCase() + object.slice(1),
        target: `${config.targetDir}/${group.name}.ts`,
        helpers: bySource(closureNames(group.methods)),
      };
    });

    const seenRefusals = new Set();
    const refusedList = refused
      .sort((a, b) => a.start - b.start)
      .filter((entry) => {
        const id = JSON.stringify([entry.method, entry.reason]);
        if (seenRefusals.has(id)) return false;
        seenRefusals.add(id);
        return true;
      })
      .map(({ method, reason }) => ({ method, reason }));
    return { groups: planned, shared, refused: refusedList };
  };

  const options = {};
  for (const option of CLASS_OPTIONS) options[option] = buildOption(option);
  return { version: 1, sourceSha256: censusData.sourceSha256, limit, options };
}

function table(rows) {
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => String(row[column]).length)));
  return rows.map((row) => row.map((cell, column) => String(cell).padEnd(widths[column])).join("  ").trimEnd());
}

export function formatPlan(planData) {
  const lines = [];
  const optionKeys = planData.mode === "module" ? MODULE_OPTIONS : CLASS_OPTIONS;
  const itemLabel = planData.mode === "module" ? "declarations" : "methods";
  for (const option of optionKeys) {
    const { groups, shared, refused } = planData.options[option];
    const rows = [["group", itemLabel, "lines", "shared helpers", "refused"]];
    for (const group of groups) {
      const count = planData.mode === "module" ? group.declarations.length : group.methods.length;
      const sharedFiles = shared.filter((entry) => entry.groups.includes(group.name)).map((entry) => entry.target);
      rows.push([group.name, count, group.lines, sharedFiles.join(" ") || "-", "-"]);
    }
    for (const entry of refused) rows.push(["(not offered)", entry.declaration ?? entry.method, "-", "-", entry.reason]);
    lines.push(`Option ${option} (limit ${planData.limit} lines)`, ...table(rows), "");
  }
  return lines.join("\n").trimEnd();
}

if (isMain(import.meta.url)) {
  await runMain(() => {
    const root = process.cwd();
    const targetName = parseTargetFlag(process.argv.slice(2), "usage: node plan.mjs [--target <name>]");
    const config = resolveTarget(loadConfig(root), targetName);
    const censusPath = path.join(root, CENSUS_FILE);
    if (!existsSync(censusPath)) {
      throw new SplitInputError(`${CENSUS_FILE}: not found. Run split:census first.`);
    }
    let censusData;
    try {
      censusData = JSON.parse(readFileSync(censusPath, "utf8"));
    } catch (error) {
      throw new SplitInputError(`${CENSUS_FILE}: not valid JSON: ${error.message}`);
    }
    const result = plan(root, config, censusData);
    const target = path.join(root, PLAN_FILE);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, JSON.stringify(result, null, 2) + "\n");
    process.stdout.write(formatPlan(result) + "\n");
    return 0;
  });
}
