import { CATALOG_COMMAND, catalogText, scanComponents } from "../../ui/scan.mjs";
import { aliasMap, checkExemptHelperCalls, checkTenantPredicate, exemptHelperCalls, exemptions, unresolvedHelperImports } from "../../gates/tenant-predicate.mjs";
import { allowedPublicRoutes, checkPublicRoutes, declaredPublicRoutes } from "../../gates/public-routes.mjs";
import { appendLeg } from "../legs.mjs";
import { calledInternalRoutes, checkInternalRoutes, declaredInternalRoutes } from "../../gates/internal-routes.mjs";
import { checkAgreement, declaredValues } from "../../gates/registry-agreement.mjs";
import { checkAuditAppendOnly } from "../../gates/audit-append-only.mjs";
import { checkClaimedRequirements } from "../../gates/claimed-requirements.mjs";
import { checkClosedSetWriters, matchedKeys } from "../../gates/closed-set-writers.mjs";
import { checkContractIdempotency, checkLedgerGrowth } from "../../gates/contract-idempotency.mjs";
import { checkContractKeys } from "../../gates/contract-keys.mjs";
import { checkContractRoutes, declaredTriggerRoutes } from "../../gates/contract-routes.mjs";
import { checkDocClaims, parseDocClaims } from "../../gates/doc-claims.mjs";
import { checkParity, placeholderSlices } from "../../gates/parity.mjs";
import { checkSchemaInMigrations, checkSqlIdentifiers, declaredColumns, migrationNames, schemaTables, sqlStatements, tableOwners } from "../../gates/sql-identifiers.mjs";
import { checkUiCatalog } from "../../gates/ui-catalog.mjs";
import { checkUiDupes } from "../../gates/ui-dupes.mjs";
import { contractHistory } from "../contract-history.mjs";
import { contractOperations } from "../../gates/contract-operations.mjs";
import { enabled } from "../../config.mjs";
import { existsSync, readFileSync } from "node:fs";
import { findDupes } from "../../ui/dupes.mjs";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { runCommand } from "../check-commands.mjs";

// Each skip is tested on "/" + the relative path, so it reads a path the way it read a full one.
export const SKIP = /node_modules|\/dist\/|\.test\.[cm]?[jt]sx?$/;

export const BUILD_OUTPUT = /node_modules|\/dist\//;

export const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;

// A file with none of these cannot import an exempt helper, alias it, or re-export it.
export const MODULE_LINKS = /\bimport\b|\bexport\s*(?:\{|\*|default\b|(?:const|let|var)\b)/;

export const SOURCE_EXTENSION = /\.([cm]?[jt]sx?)$/;

export const CITABLE_EXTENSION = /\.(tsx?|mjs|md)$/;

export const INFRA_EXTENSIONS = [".tf", ".sh", ".tfvars", ".tfvars.example", ".hcl", ".hcl.example"];

export const INFRA_SKIP = [".lock.hcl"];

// Windows caps a command line at 32,767 characters. A longer file list is filtered here instead.
export const PATHSPEC_BUDGET = 8_000;

export const read = (file) => readFile(file, "utf8").catch(() => null);

export function nodeMajor(root) {
  const engines = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).engines?.node;
  const major = /\d+/.exec(engines ?? "")?.[0];
  if (!major) throw new Error("package.json engines.node must name a Node major");
  return major;
}

export function testSuite(root) {
  const manager = existsSync(path.join(root, "pnpm-lock.yaml")) ? "pnpm" : existsSync(path.join(root, "yarn.lock")) ? "yarn" : "npm";
  return runCommand(root, `${manager} test`);
}

export const cleanHead = (git) => git("status", "--porcelain", "--untracked-files=all") === "";

export function recordCleanLeg(config, git, head, clean, os, record = appendLeg) {
  if (process.env.QC_PLATFORM_LEG_PARENT !== config.root && clean && git("rev-parse", "HEAD") === head && cleanHead(git)) {
    record(config.root, { type: "leg", os, head, source: "local" });
  }
}

/** A problem names a path a reader can open — forward slashes always, since every gate splits on "/". */
export const relativeTo = (root) => (file) => (path.relative(root, file) || file).split(path.sep).join("/");

/** A config path as the listing spells it: forward slashes, no `./`, no trailing slash. The root is "". */
export function posix(dir) {
  const normal = path.posix.normalize(String(dir).split(path.sep).join("/")).replace(/\/+$/, "");
  return normal === "." ? "" : normal;
}

export const join = (dir, name) => (dir ? `${dir}/${name}` : name);

/** The one listing of a run, with the names each folder holds, as `readdir` returned them. */
export function treeOf(files) {
  const isFile = new Set(files);
  const children = new Map();
  for (const file of files) {
    let folder = "";
    for (const part of file.split("/")) {
      const names = children.get(folder) ?? new Set();
      names.add(part);
      children.set(folder, names);
      folder = join(folder, part);
    }
  }
  return {
    files,
    isFile: (rel) => isFile.has(rel),
    /** The files at or below `dir`. */
    under(dir) {
      const prefix = posix(dir);
      return prefix === "" ? files : files.filter((file) => file.startsWith(`${prefix}/`));
    },
    /** The names directly in `dir`, files and folders both. */
    namesIn: (dir) => [...(children.get(posix(dir)) ?? [])],
    foldersIn(dir) {
      const prefix = posix(dir);
      return [...(children.get(prefix) ?? [])].filter((name) => children.has(join(prefix, name)));
    },
  };
}

/** Read each listed file. One the listing names but the disk no longer holds is skipped. */
export async function readEach(root, rels) {
  const files = [];
  for (const rel of rels) {
    const contents = await read(path.join(root, rel));
    if (contents !== null) files.push({ path: rel, contents });
  }
  return files;
}

/** The given files, and the feature folders that hold them: all the fast path reads. */
export function scopeOf(config, given) {
  const scope = new Set(given);
  for (const file of given) {
    for (const root of config.featureRoots.map(posix)) {
      const inside = root === "" ? file : file.startsWith(`${root}/`) ? file.slice(root.length + 1) : null;
      if (inside?.includes("/")) scope.add(join(root, inside.split("/")[0]));
    }
  }
  const specs = [...scope];
  return specs.join(" ").length > PATHSPEC_BUDGET ? undefined : specs;
}

export async function readFeature(config, tree, dir) {
  const files = tree.under(dir).map((file) => file.slice(dir.length + 1));
  const contents = [];
  for (const file of files) {
    if (!/\.tsx?$/.test(file)) continue;
    const full = path.join(config.root, dir, file);
    const source = await read(full);
    if (source !== null) contents.push({ path: full, contents: source });
  }
  return { feature: { feature: path.join(config.root, dir), files }, contents };
}

export async function collect(config, tree, only) {
  const features = [];
  const contents = [];
  for (const root of config.featureRoots.map(posix)) {
    for (const name of tree.foldersIn(root)) {
      const dir = join(root, name);
      if (only && !only.some((file) => file === dir || file.startsWith(`${dir}/`))) continue;
      const found = await readFeature(config, tree, dir);
      features.push(found.feature);
      contents.push(...found.contents);
    }
  }
  return { features, contents };
}

export function citableFiles(config, tree, roots) {
  const rels = roots
    .flatMap((root) => tree.under(root))
    .filter((file) => !SKIP.test(`/${file}`) && CITABLE_EXTENSION.test(file));
  return readEach(config.root, rels);
}

/** A regex tested on a file and on each folder above it, as a walk that pruned folders tested it. */
export function prunedBy(pattern) {
  const folders = new Map();
  const parentOf = (rel) => rel.slice(0, Math.max(rel.lastIndexOf("/"), 0));
  const skipped = (folder) => {
    if (folder === "") return false;
    if (!folders.has(folder)) folders.set(folder, skipped(parentOf(folder)) || pattern.test(folder));
    return folders.get(folder);
  };
  return (file) => skipped(parentOf(file)) || pattern.test(file);
}

/** Every listed file under the language roots whose extension matches, minus `language.exclude`. */
export function languageFiles(config, files) {
  const { language } = config;
  const pattern = new RegExp(`\\.(${language.extensions.join("|")})$`);
  const skip = prunedBy(new RegExp(language.exclude.join("|")));
  // The whole repository, not the citable roots: those name where decisions are cited, which has
  // nothing to do with where a language rule applies. Contracts and infrastructure are not citable
  // and were invisible because of it.
  const roots = language.roots.map(posix);
  const inRoot = (file) => roots.some((root) => root === "" || file.startsWith(`${root}/`));
  return files.filter((file) => inRoot(file) && pattern.test(file) && !skip(file));
}

/** Every source file under the citable roots, tests included. */
export function sourceFiles(config, tree, only) {
  const roots = only === undefined ? config.paths.citable : [only];
  const rels = roots
    .flatMap((root) => tree.under(root))
    .filter((file) => !BUILD_OUTPUT.test(`/${file}`) && SOURCE_EXTENSION.test(file));
  return readEach(config.root, rels);
}

export function parsedJson(source) {
  if (source === null) return null;
  try {
    return JSON.parse(source);
  } catch {
    return null;
  }
}

export async function registered(file) {
  const source = await read(file);
  if (source === null) return [];
  try {
    return JSON.parse(source).requirements ?? [];
  } catch {
    return [];
  }
}

/** Where a tool demands a literal the registry already owns, assert the two agree. */
export async function agreements(config) {
  const problems = [];
  for (const entry of config.agreements) {
    const source = await read(path.join(config.root, entry.source));
    const registryFile = await read(path.join(config.root, entry.registry));
    if (source === null || registryFile === null) continue;
    const registry = JSON.parse(registryFile)[entry.registryKey];
    if (!registry) {
      problems.push({
        path: entry.registry,
        rule: "unknown-registry-key",
        detail: `'${entry.registryKey}' is not a key of ${entry.registry}`,
      });
      continue;
    }
    const declared = declaredValues(source, entry.constant);
    // A constant this config named but the source does not hold means the agreement is
    // checking nothing. Silence there is how a gate stops meaning anything.
    if (Object.keys(declared).length === 0) {
      problems.push({
        path: entry.source,
        rule: "unfound-constant",
        detail: `'${entry.constant}' declares no values here — the agreement checks nothing`,
      });
      continue;
    }
    const toKey = (key) => `${entry.prefix ?? ""}${entry.lowercase === false ? key : key.toLowerCase()}`;
    problems.push(...checkAgreement(declared, registry, toKey, entry.source));
  }
  return problems;
}

/** Every file inside a server feature that carries SQL, with the feature that owns it. */
export async function resourceFiles(config, tree) {
  const root = posix(config.paths.serverFeatures);
  const resources = [];
  const take = async (rel, feature) => {
    const source = tree.isFile(rel) ? await read(path.join(config.root, rel)) : null;
    if (source) resources.push({ path: rel, source, feature });
  };
  for (const feature of tree.namesIn(root)) {
    const dir = join(root, feature);
    for (const name of config.paths.resourceFiles) await take(`${dir}/${name}`, feature);
    for (const subdir of config.paths.resourceDirs) {
      for (const name of tree.namesIn(`${dir}/${subdir}`)) {
        if (!/\.tsx?$/.test(name) || name.includes(".test.")) continue;
        await take(`${dir}/${subdir}/${name}`, feature);
      }
    }
  }
  return resources;
}

/** Nothing runs the schema and the queries together, so this asserts their names agree. */
export async function sqlAgreement(config, tree, taken, lines) {
  const migrationDir = posix(config.paths.migrations);
  const migrations = await readEach(
    config.root,
    tree.namesIn(migrationDir).filter((name) => name.endsWith(".sql")).map((name) => join(migrationDir, name)),
  );
  const resources = await resourceFiles(config, tree);
  const features = tree.namesIn(config.paths.serverFeatures);
  const tables = declaredColumns(migrations.map((migration) => migration.contents));
  const owned = new Set(
    [...tables]
      .filter(([, columns]) => columns.has(config.tenant.sqlColumn))
      .map(([table]) => table),
  );

  const sharedSql = await read(path.join(config.root, config.paths.sharedSql));
  const scanned = sharedSql
    ? [...resources, { path: config.paths.sharedSql, source: sharedSql }]
    : resources;
  const scoped = scanned.map(({ path: file, source }) => ({ path: file, statements: sqlStatements(source) }));
  taken.push(...exemptions(scoped));

  lines.push(
    migrations.length === 0 && scoped.every((resource) => resource.statements.length === 0)
      ? `OK  sql          skipped: no migration under ${migrationDir} and no sql statement in a resource`
      : "OK  sql          every column is declared, every statement and every exempt helper's caller carries the tenant",
  );

  const tenantOptions = { column: config.tenant.sqlColumn };
  const problems = [];
  if (enabled(config.gates, "audit-append-only")) {
    problems.push(...checkAuditAppendOnly(scoped, { table: config.audit.table }));
  }
  if (enabled(config.gates, "sql-identifiers")) {
    const byName = migrations.map((migration) => ({ file: path.posix.basename(migration.path), sql: migration.contents }));
    problems.push(...checkSqlIdentifiers(tables, resources, tableOwners(byName, features)));
    const declared = [];
    // With no migration yet there is no ledger to compare with, as with any path that does not exist.
    for (const feature of migrations.length > 0 ? features : []) {
      const rel = `${join(posix(config.paths.serverFeatures), feature)}/${config.paths.schemaFile}`;
      const source = tree.isFile(rel) ? await read(path.join(config.root, rel)) : null;
      if (source === null) continue;
      for (const entry of schemaTables(source, { tableFactory: config.tenant.tableFactory })) declared.push({ path: rel, ...entry });
    }
    problems.push(...checkSchemaInMigrations(declared, migrationNames(migrations.map((migration) => migration.contents))));
    const columns = declared.reduce((sum, entry) => sum + entry.columns.length, 0);
    if (declared.length > 0) lines.push(`OK  schema       ${declared.length} table(s), ${columns} column(s) in schema files, each named by a migration`);
  }
  if (enabled(config.gates, "tenant-predicate")) {
    // A default also listed in `extraExemptHelpers` is one helper, so each call is judged once.
    const helpers = [...config.tenantPredicate.exemptHelpers, ...config.tenantPredicate.extraExemptHelpers].filter(
      (helper, at, all) => all.findIndex((first) => first.module === helper.module && first.name === helper.name) === at,
    );
    // A file with no import and no export list cannot reach a helper, and cannot be a barrel: the gate
    // treats it as read, so a barrel that re-exports it is not an untraceable one. A helper's own
    // module is always parsed, since it may export its helper under another name, or as its default.
    const scanned = await sourceFiles(config, tree);
    const isCaller = (file) =>
      !TEST_FILE.test(file.path) && (MODULE_LINKS.test(file.contents) || helpers.some((helper) => helper.module === file.path));
    const callers = scanned.filter(isCaller);
    const leaves = new Set(scanned.filter((file) => !isCaller(file)).map((file) => file.path));
    const tsconfig = posix(config.tenantPredicate.tsconfig);
    const tsconfigText = tsconfig && tree.isFile(tsconfig) ? await read(path.join(config.root, tsconfig)) : null;
    let aliases = [];
    try {
      aliases = tsconfigText === null ? [] : aliasMap(tsconfigText, path.posix.dirname(tsconfig).replace(/^\.$/, ""));
    } catch (error) {
      problems.push({ path: tsconfig, rule: "unresolved-helper-import", detail: `${error.message}, so no alias resolves` });
    }
    const helperOptions = { column: config.tenant.sqlColumn, identifier: config.tenant.column, aliases, leaves };
    problems.push(
      ...checkTenantPredicate(scoped, owned, tenantOptions),
      ...unresolvedHelperImports(callers, helpers, helperOptions),
      ...checkExemptHelperCalls(callers, helpers, helperOptions),
    );
    const calls = exemptHelperCalls(callers, helpers, helperOptions).length;
    if (calls > 0) lines.push(`OK  helpers      ${calls} call(s) of ${helpers.length} exempt helper(s), each naming the tenant`);
  }
  return problems;
}

/** Each server feature's trigger: routes, and the requirements they claim. */
export async function triggers(config, tree) {
  const root = posix(config.paths.serverFeatures);
  const rels = tree
    .namesIn(root)
    .map((feature) => `${join(root, feature)}/${config.paths.triggerFile}`)
    .filter((rel) => tree.isFile(rel));
  return (await readEach(config.root, rels)).map(({ path: file, contents }) => ({ path: file, source: contents }));
}

/** Every unit's definition of done ends here: a claim a route makes must be backed. */
export async function claimAgreement(config, routes) {
  const entries = await registered(path.join(config.root, config.paths.traceability));
  if (entries.length === 0) return null;
  const tests = new Map(entries.map((entry) => [entry.id, entry.tests ?? []]));
  return checkClaimedRequirements(routes, tests);
}

/** The api opens a route; the edge must let exactly that route through. */
export async function publicRouteAgreement(config, routes) {
  const file = path.join(config.root, config.paths.publicRoutes);
  const allowed = await read(file);
  if (allowed === null) return null;
  return checkPublicRoutes(
    declaredPublicRoutes(routes.map((route) => route.source)),
    allowedPublicRoutes(allowed),
    config.paths.publicRoutes,
  );
}

/** A worker builds its path as a string; nothing type-checks it against the route table. */
export async function internalRouteAgreement(config, tree, routes) {
  const root = posix(config.paths.workers);
  const rels = tree
    .foldersIn(root)
    .filter((worker) => worker !== "node_modules")
    .map((worker) => `${join(root, worker)}/${config.paths.workerEntry}`)
    .filter((rel) => tree.isFile(rel));
  const entries = (await readEach(config.root, rels)).map(({ path: file, contents }) => ({ path: file, source: contents }));
  if (entries.length === 0) return null;
  return checkInternalRoutes(
    declaredInternalRoutes(routes.map((route) => route.source)),
    calledInternalRoutes(entries),
  );
}

export function platformFiles(config, tree) {
  const rels = tree
    .under(config.paths.platform ?? "frontend/src/platform")
    .filter((file) => !BUILD_OUTPUT.test(`/${file}`) && SOURCE_EXTENSION.test(file));
  return readEach(config.root, rels);
}

export function isInfraFile(name) {
  if (INFRA_SKIP.some((suffix) => name.endsWith(suffix))) return false;
  return INFRA_EXTENSIONS.some((suffix) => name.endsWith(suffix));
}

/** Terraform/shell files under the configured infra roots — absent is ordinary, not an error. */
export function infraFiles(config, tree) {
  const rels = (config.paths.infra ?? [])
    .flatMap((root) => tree.under(root))
    .filter((file) => !/node_modules|\.terraform/.test(file) && isInfraFile(file));
  return readEach(config.root, rels);
}

export const SLICE_FILE = /\.[jt]sx?$/;

export const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Both surfaces, feature by feature, and every slice file either one holds. */
export async function parityAgreement(config, tree) {
  const { sliceDir } = config.anatomy.slice;
  const server = posix(config.paths.serverFeatures);
  const client = posix(config.paths.frontendFeatures);
  const sliceFiles = [];
  const slicesOf = (dir) => {
    const folder = `${dir}/${sliceDir}`;
    const names = tree
      .namesIn(folder)
      .filter((name) => SLICE_FILE.test(name) && !TEST_FILE.test(name) && tree.isFile(`${folder}/${name}`));
    sliceFiles.push(...names.map((name) => `${folder}/${name}`));
    return [...new Set(names.map((name) => name.replace(SLICE_FILE, "")))];
  };
  const routeImport = new RegExp(`from\\s+["']\\./${escapeRegex(sliceDir)}/([^"']+)\\.[cm]?[jt]sx?["']`, "g");
  const serverSide = [];
  for (const name of tree.foldersIn(server).sort()) {
    const dir = join(server, name);
    const trigger = (await read(path.join(config.root, dir, config.paths.triggerFile))) ?? "";
    serverSide.push({ name, slices: slicesOf(dir), routes: [...trigger.matchAll(routeImport)].map((match) => match[1]) });
  }
  const clientSide = tree.foldersIn(client).sort().map((name) => ({ name, slices: slicesOf(join(client, name)) }));
  const registry = parsedJson(await read(path.join(config.root, config.parity.registry))) ?? {};
  const roots = { server, client, registry: config.parity.registry, trigger: config.paths.triggerFile };
  return {
    problems: [
      ...checkParity({ server: serverSide, client: clientSide, registry }, roots),
      ...placeholderSlices(await readEach(config.root, sliceFiles)),
    ],
    paired: serverSide.filter(({ name }) => clientSide.some((feature) => feature.name === name)).length,
  };
}

/** Every file under the configured roots that the integration subject pattern matches. */
export function integrationSubjects(config, tree) {
  const { roots, subject } = config.integrationImports;
  const pattern = new RegExp(subject);
  const skip = prunedBy(/(?:^|\/)(?:node_modules|dist|\.[^/]+)$/);
  const rels = new Set(roots.flatMap((root) => tree.under(root)).filter((file) => pattern.test(file) && !skip(file)));
  return readEach(config.root, [...rels].sort());
}

/** Each closed set against the keys its writers write. */
export async function closedSets(config, tree, lines) {
  const problems = [];
  for (const set of config.closedSetWriters.sets) {
    const declared = matchedKeys((await read(path.join(config.root, set.source))) ?? "", set.key);
    const rels = (set.roots ?? []).flatMap((root) => tree.under(root)).filter((file) => SOURCE_EXTENSION.test(file) && !SKIP.test(`/${file}`));
    const written = new Set();
    for (const file of await readEach(config.root, rels)) {
      for (const key of matchedKeys(file.contents, set.writer)) written.add(key);
    }
    problems.push(...checkClosedSetWriters(declared, written, set));
    const waiting = Object.keys(set.declaredAhead ?? {}).length;
    lines.push(`OK  closed set   ${set.name}: ${written.size} of ${declared.length} key(s) written, ${waiting} waiting for a mutation`);
  }
  return problems;
}

/** Every state-claim block in the configured documents, against the file it counts. */
export async function docClaims(config, lines) {
  const problems = [];
  for (const doc of config.docClaims.files) {
    const contents = await read(path.join(config.root, doc));
    if (contents === null) continue;
    const claims = parseDocClaims(contents);
    const targets = new Map();
    for (const claim of claims) targets.set(claim.file, await read(path.join(config.root, claim.file)));
    problems.push(...checkDocClaims(doc, claims, targets));
    lines.push(`OK  doc claims   ${claims.length} claim(s) in ${doc}, each still true`);
  }
  return problems;
}

/** No key of the composed contract ends with a dot or holds no value. */
export async function contractKeys(config, lines) {
  const { contract } = config;
  const text = await read(path.join(config.root, contract));
  if (text === null) return [];
  let document;
  try {
    const { importConsumerPackage } = await import("../consumer-package.mjs");
    const { parse } = await importConsumerPackage("yaml", config.root);
    document = parse(text);
  } catch (error) {
    const rule = ["ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND"].includes(error?.code) ? "contract-reader-unavailable" : "unreadable-contract";
    return [{ path: contract, rule, detail: error.message }];
  }
  const problems = checkContractKeys(document, contract);
  if (problems.length === 0) lines.push("OK  contract     no key ends with a dot, and every key holds a value");
  return problems;
}

/** Every write of the composed contract names its idempotency key, or sits in the ledger. */
export async function contractIdempotency(config, lines) {
  const { contract } = config;
  const { legacy, exemptDeleteById } = config.contractIdempotency;
  const text = await read(path.join(config.root, contract));
  if (text === null) return [];
  let operations;
  try {
    operations = await contractOperations(text, { root: config.root });
  } catch (error) {
    const rule = error.code === "CONTRACT_PEER_MISSING" ? "contract-reader-unavailable" : "unreadable-contract";
    return [{ path: contract, rule, detail: error.message }];
  }
  const ledgerText = await read(path.join(config.root, legacy));
  const ledger = parsedJson(ledgerText);
  if (ledgerText !== null && !(Array.isArray(ledger) && ledger.every((id) => typeof id === "string"))) {
    return [{ path: legacy, rule: "unreadable-ledger", detail: "the ledger is not a JSON array of operation-id strings" }];
  }
  const fields = config.idempotency.keys;
  const problems = checkContractIdempotency(operations, ledger ?? [], { fields, exemptDeleteById, contract, ledger: legacy });
  lines.push(`OK  idempotency  ${operations.length} operation(s), each write names its key or sits in the ${(ledger ?? []).length}-entry ledger`);
  const history = await contractHistory(config.root, { base: config.ratchet.base, contract, legacy, fields, exemptDeleteById });
  if (history.skip) {
    lines.push("NOTE  idempotency  ledger growth skipped: " + history.skip);
  } else if (history.unreadable) {
    problems.push({ path: contract, rule: "unreadable-base-contract", detail: history.unreadable });
  } else {
    problems.push(...checkLedgerGrowth(ledger ?? [], history, operations, { ledger: legacy }));
  }
  return problems;
}

/** A feature serves exactly the operations the composed contract lists. */
export async function contractRouteAgreement(config, routes, lines) {
  const { contract } = config;
  const text = await read(path.join(config.root, contract));
  if (text === null) return [];
  let operations;
  try {
    operations = await contractOperations(text, { root: config.root });
  } catch (error) {
    const rule = error.code === "CONTRACT_PEER_MISSING" ? "contract-reader-unavailable" : "unreadable-contract";
    return [{ path: contract, rule, detail: error.message }];
  }
  const { exempt } = config.contractRoutes;
  if (!Array.isArray(exempt)) {
    return [{ path: "qc.config.json", rule: "malformed-exemption", detail: "contractRoutes.exempt must be an array of { method, path, why }" }];
  }
  const served = declaredTriggerRoutes(routes);
  const problems = checkContractRoutes(served, operations, { contract, exempt });
  if (problems.length === 0) {
    lines.push(`OK  contract     ${served.length} route(s) and ${operations.length} operation(s) agree by method and path`);
  }
  return problems;
}

/** The UI gates: the catalog and its documentation, and the duplicates. A repository with no component under its roots passes both. */
export async function uiAgreement(config, tree, lines) {
  let scan;
  try {
    scan = await scanComponents(config, tree.files);
  } catch (cause) {
    return [{ path: "qc.config.json", rule: "ui-no-typescript", detail: cause.message }];
  }
  const { options, files, entries, ts } = scan;
  const baselineOf = async (file, key) => parsedJson(await read(path.join(config.root, file)))?.[key] ?? null;
  const problems = [];
  if (enabled(config.gates, "ui-catalog")) {
    const actual = await read(path.join(config.root, options.catalog));
    problems.push(
      ...checkUiCatalog(entries, {
        catalog: { path: options.catalog, actual, expected: catalogText(entries, options), command: CATALOG_COMMAND },
        baseline: await baselineOf(options.catalogBaseline, "undocumented"),
        baselineFile: options.catalogBaseline,
      }),
    );
    lines.push(`OK  ui-catalog   ${entries.length} component(s), each described, and ${options.catalog} matches the code`);
  }
  if (enabled(config.gates, "ui-dupes")) {
    const found = ts ? findDupes(ts, files, { entries, callees: options.classCallees, ...options.dupes }) : [];
    problems.push(...checkUiDupes(found, { baseline: await baselineOf(options.dupes.baseline, "findings"), baselineFile: options.dupes.baseline }));
    lines.push("OK  ui-dupes     no class string, component name or JSX tree is written twice beyond the baseline");
  }
  return problems;
}
