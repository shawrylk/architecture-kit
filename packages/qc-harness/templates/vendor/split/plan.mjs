import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { SplitInputError, closureOf, git, importTable, isMain, kebab, loadConfig, runMain, sourceSha256, toIdentifier, topLevel } from "./lib.mjs";
import { CENSUS_FILE, identifierCounts, lineSpan, openSource, routeDirPrefix } from "./census.mjs";

export const PLAN_FILE = ".split/split-plan.json";
const BASELINE_FILE = "size-baseline.json";
const DEFAULT_LIMIT = 800;
const OPTIONS = ["T", "R"];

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

export function plan(root, config, censusData) {
  if (censusData?.version !== 1) {
    throw new SplitInputError("census: unknown version. Run split:census again.");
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
  for (const option of OPTIONS) options[option] = buildOption(option);
  return { version: 1, sourceSha256: censusData.sourceSha256, limit, options };
}

function table(rows) {
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => String(row[column]).length)));
  return rows.map((row) => row.map((cell, column) => String(cell).padEnd(widths[column])).join("  ").trimEnd());
}

export function formatPlan(planData) {
  const lines = [];
  for (const option of OPTIONS) {
    const { groups, shared, refused } = planData.options[option];
    const rows = [["group", "methods", "lines", "shared helpers", "refused"]];
    for (const group of groups) {
      const sharedFiles = shared.filter((entry) => entry.groups.includes(group.name)).map((entry) => entry.target);
      rows.push([group.name, group.methods.length, group.lines, sharedFiles.join(" ") || "-", "-"]);
    }
    for (const entry of refused) rows.push(["(not offered)", entry.method, "-", "-", entry.reason]);
    lines.push(`Option ${option} (limit ${planData.limit} lines)`, ...table(rows), "");
  }
  return lines.join("\n").trimEnd();
}

if (isMain(import.meta.url)) {
  await runMain(() => {
    const root = process.cwd();
    const config = loadConfig(root);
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
