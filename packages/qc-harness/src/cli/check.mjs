// I/O only. Every decision is a pure function under src/gates/, each with a test
// beside it. ADR-0032. Where this file names a path, that path came from config.

import { stat } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { appendLeg, gitText, hostOS } from "./legs.mjs";
import { runCheckCommands } from "./check-commands.mjs";
import { checkFeatureAnatomy, checkNoEmptyBlock } from "../gates/eight-blocks.mjs";
import { checkCitations, checkDocPaths, checkSelfContained, definedIds } from "../gates/citations.mjs";
import { checkHeadlessPipelines } from "../gates/headless-sagas.mjs";
import { checkSagaKey } from "../gates/saga-key.mjs";
import { checkFeatureCommands, governedFeatures } from "../gates/feature-cli.mjs";
import { checkSagaTests, declaredSagas } from "../gates/saga-tests.mjs";
import { checkTenantIsolationTests, tenantFeatures } from "../gates/tenant-isolation-test.mjs";
import { checkGatesAreTested } from "../gates/gate-tests.mjs";
import { checkEnforcementMap } from "../gates/enforcement-map.mjs";
import { checkFrontendBoundaries } from "../gates/frontend-boundaries.mjs";
import { checkTestMirror, mirrorFolders } from "../gates/test-mirror.mjs";
import { checkCommentStyle } from "../gates/comment-style.mjs";
import { checkEnglishFiles, checkEnglishSource, checkTranslationPairs } from "../gates/english-source.mjs";
import { checkPlainLanguage } from "../gates/plain-language.mjs";
import { checkAdrFormat } from "../gates/adr-format.mjs";
import { checkConfigFloor } from "../gates/config-floor.mjs";
import { defaults } from "../config.mjs";
import { rules as lintRules } from "../eslint/index.mjs";
import { adrLog, enabled, ignoresOf, readerEntries, requiredHooks, thresholds } from "../config.mjs";
import { checkRegistryReaders } from "../gates/registry-readers.mjs";
import { checkMigrationNumbers } from "../gates/migration-numbers.mjs";
import { checkRegistryLiteral } from "../gates/registry-literal.mjs";
import { literalRegistries } from "../registries.mjs";
import { checkThresholdRatchet } from "../gates/threshold-ratchet.mjs";
import { checkIntegrationImports } from "../gates/integration-imports.mjs";
import { checkFeatureSwitches } from "../gates/feature-switches.mjs";
import { ratchetInputs } from "./registry-history.mjs";
import { hookDrift } from "./git-hooks.mjs";
import { repoFiles } from "./repo-files.mjs";
import { SKIP, TEST_FILE, SOURCE_EXTENSION, read, nodeMajor, testSuite, cleanHead, recordCleanLeg, relativeTo, posix, join, treeOf, readEach, scopeOf, collect, citableFiles, languageFiles, sourceFiles, parsedJson, registered, agreements, sqlAgreement, triggers, claimAgreement, publicRouteAgreement, internalRouteAgreement, platformFiles, infraFiles, parityAgreement, integrationSubjects, closedSets, docClaims, contractKeys, contractIdempotency, contractRouteAgreement, uiAgreement } from "./check/check-helpers.mjs";

// Each skip is tested on "/" + the relative path, so it reads a path the way it read a full one.
// A file with none of these cannot import an exempt helper, alias it, or re-export it.
// Windows caps a command line at 32,767 characters. A longer file list is filtered here instead.

async function checkGates(config, options, write) {
  const { problems, lines } = await (options.gates ?? runCheck)(config);
  for (const line of lines) write(line);
  for (const problem of problems) write(`FAIL  ${problem.feature ?? problem.path}  ${problem.rule}: ${problem.detail}`);
  return problems.length === 0;
}

export async function runFullCheck(config, args = [], options = {}) {
  const write = options.write ?? console.log;
  const git = options.git ?? ((...words) => gitText(config.root, ...words));
  const spawn = options.spawn ?? spawnSync;
  const record = options.record ?? appendLeg;
  const host = hostOS(options.platform);
  const target = args.length === 0 ? host : args.length === 2 && args[0] === "--os" ? args[1] : null;
  if (!["linux", "windows"].includes(target) || (target !== host && !(host === "windows" && target === "linux"))) {
    write("check --full accepts --os linux or --os windows; cross-platform runs need Windows and target Linux");
    return 1;
  }
  try {
    const head = git("rev-parse", "HEAD");
    const clean = cleanHead(git);
    let code;
    if (target !== host) {
      const major = (options.nodeMajor ?? nodeMajor)(config.root);
      const opts = { cwd: config.root, stdio: "inherit", windowsHide: true };
      const docker = spawn("docker", ["info"], { ...opts, stdio: "ignore" });
      const cli = path.relative(config.root, fileURLToPath(new URL("./qc.mjs", import.meta.url))).split(path.sep).join("/");
      const quotedCli = `'${cli.replace(/'/g, "'\\''")}'`;
      const command = `if [ -f pnpm-lock.yaml ]; then pnpm install --frozen-lockfile; else npm ci; fi && node ${quotedCli} check --full`;
      // A temporary view gives Linux its own dependencies without exporting Git variables into test fixtures.
      const linuxView = `qc_tree=$(mktemp -d /tmp/qc-platform.XXXXXX) && trap 'rm -rf "$qc_tree"' EXIT && git -c core.autocrlf=false -c core.eol=lf --git-dir="$QC_PLATFORM_GIT_DIR" archive --format=tar --output="$qc_tree/source.tar" '${head.replace(/'/g, "'\\''")}' && tar -xf "$qc_tree/source.tar" -C "$qc_tree" && rm "$qc_tree/source.tar" && printf 'gitdir: %s\\n' "$QC_PLATFORM_GIT_DIR" > "$qc_tree/.git" && cd "$qc_tree" && export QC_PLATFORM_LEG_PARENT="$qc_tree" && `;
      const common = path.resolve(config.root, git("rev-parse", "--git-common-dir"));
      const gitDir = path.resolve(config.root, git("rev-parse", "--absolute-git-dir"));
      if (docker.status === 0) {
        const containerGitDir = path.posix.join("/qc-git", path.relative(common, gitDir).split(path.sep).join("/"));
        code = spawn("docker", ["run", "--rm", "--mount", `type=bind,source=${config.root},target=/workspace`, "--mount", `type=bind,source=${common},target=/qc-git`, "-e", `QC_PLATFORM_GIT_DIR=${containerGitDir}`, "-w", "/workspace", `node:${major}`, "sh", "-lc", `${linuxView}corepack enable && ${command}`], opts).status ?? 1;
      } else {
        const convert = (value) => {
          const converted = spawn("wsl", ["--exec", "wslpath", "-u", value], { ...opts, stdio: "pipe", encoding: "utf8" });
          if (converted.status !== 0 || !converted.stdout?.trim()) throw new Error("Linux check needs Docker or WSL");
          return converted.stdout.trim();
        };
        const wslRoot = convert(config.root);
        const wslGit = convert(gitDir);
        const wslCommand = `test "$(node -p 'process.versions.node.split(String.fromCharCode(46))[0]')" = ${major} && ${command}`;
        code = spawn("wsl", ["--cd", wslRoot, "--exec", "env", `QC_PLATFORM_GIT_DIR=${wslGit}`, "sh", "-lc", `${linuxView}${wslCommand}`], opts).status ?? 1;
      }
    } else {
      if (!await checkGates(config, options, write)) return 1;
      code = await (options.commands ?? runCheckCommands)(config);
      if (code === 0) code = await (options.suite ?? testSuite)(config.root);
    }
    if (code !== 0) return code;
    recordCleanLeg(config, git, head, clean, target, record);
    return 0;
  } catch (error) { write(`check --full: ${error.message}`); return 1; }
}

export async function runAffectedCheck(config, selection = {}, options = {}) {
  const write = options.write ?? console.log;
  const git = options.git ?? ((...words) => gitText(config.root, ...words));
  const os = hostOS(options.platform);
  try {
    if (!["linux", "windows", "darwin"].includes(os)) throw new Error("unsupported platform");
    const head = git("rev-parse", "HEAD"), clean = cleanHead(git);
    if (!await checkGates(config, options, write)) return 1;
    const code = await (options.commands ?? runCheckCommands)(config, { ...selection, affected: true });
    if (code !== 0) return code;
    recordCleanLeg(config, git, head, clean, os, options.record);
    return 0;
  } catch (error) { write(`qc check: ${error.message}`); return 1; }
}

/**
 * @param {object} config
 * @param {string | string[]} [only] files to check on the fast path a hook takes; none is the full check
 * @param {{lister?: typeof repoFiles}} [io] the file lister, which a test replaces to count its calls
 * @returns {Promise<{problems: object[], lines: string[]}>}
 */
export async function runCheck(config, only = [], { lister = repoFiles } = {}) {
  const requested = [only].flat().filter(Boolean);
  const perFile = requested.length > 0;
  // A file outside the repository is in no listing and in no feature.
  const given = requested
    .map((file) => relativeTo(config.root)(path.resolve(config.root, file)))
    .filter((rel) => !rel.startsWith("../") && !path.isAbsolute(rel));
  const pathspecs = perFile ? scopeOf(config, given) : undefined;
  const tree = treeOf(await lister(config.root, { ignores: ignoresOf(config), pathspecs }));

  const roots = config.featureRoots.map((root) => path.join(config.root, root));
  const { features, contents } = await collect(config, tree, perFile ? given : undefined);

  const problems = [];
  const lines = [];
  const taken = [];

  // A config whose roots all point at nothing sweeps nothing and still ends green. This is the
  // silence `unfound-constant` already refuses for an agreement, applied to the roots themselves.
  // One root missing is ordinary — a repository with no frontend is not misconfigured — so only
  // the case where not a single configured root exists is reported.
  const rootExists = await Promise.all(roots.map((root) => stat(root).then(() => true, () => false)));
  const rootless = roots.length > 0 && !rootExists.includes(true);
  if (rootless) {
    problems.push({
      path: "qc.config.json",
      rule: "unfound-root",
      detail: `no configured feature root exists (${config.featureRoots.join(", ")}) — scaffold a feature, or point featureRoots at this repository's layout; \`qc config\` prints what is in force`,
    });
  }

  if (enabled(config.gates, "eight-blocks")) {
    const relative = features.map((feature) => ({
      ...feature,
      feature: path.relative(config.root, feature.feature),
    }));
    problems.push(...checkFeatureAnatomy(relative, config.anatomy), ...checkNoEmptyBlock(contents, config.anatomy));
  }
  if (enabled(config.gates, "headless-sagas")) {
    problems.push(...checkHeadlessPipelines(contents, { block: config.saga.headlessBlock, viewModules: config.saga.viewModules }));
  }
  if (enabled(config.gates, "saga-key")) {
    const rel = relativeTo(config.root);
    const sources = contents.filter((file) => !TEST_FILE.test(file.path)).map((file) => ({ ...file, path: rel(file.path) }));
    const { volatile, ledgerKey, throwawayLedgers } = config.idempotency;
    problems.push(...checkSagaKey(sources, { runners: config.sagaKey.runners, key: config.sagaKey.key, volatile, ledgerKey, throwawayLedgers }));
  }
  if (enabled(config.gates, "feature-cli") && !perFile) {
    const rel = relativeTo(config.root);
    const relativeFeatures = features.map((feature) => ({ ...feature, feature: rel(feature.feature) }));
    const relativeContents = contents.map((file) => ({ ...file, path: rel(file.path) }));
    problems.push(
      ...checkFeatureCommands(relativeFeatures, relativeContents, {
        block: config.cli.block,
        roots: config.cli.roots,
        viewModules: config.cli.viewModules,
        serverModules: config.cli.serverModules,
        factory: config.cli.factory,
        publisher: config.cli.publisher,
        drives: config.cli.drives,
        sagaFactories: config.cli.sagaFactories,
        tests: relativeContents.filter((file) => TEST_FILE.test(file.path)),
      }),
    );
    lines.push(`OK  commands     ${governedFeatures(relativeFeatures, { roots: config.cli.roots })} feature(s) drivable headless through \`qc run\``);
  }
  if (!rootless) lines.push(`OK  structure    ${features.length} feature folder(s)`);

  if (perFile) {
    // The English rules that judge one file alone, on exactly the files given. The ledger-wide
    // rules need every file, so only the full check runs them.
    if (enabled(config.gates, "english-source")) {
      const judged = languageFiles(config, tree.files.filter((file) => given.some((g) => file === g || file.startsWith(`${g}/`))));
      problems.push(...checkEnglishFiles(await readEach(config.root, judged), config.language));
      lines.push(`OK  english      ${judged.length} given file(s): comments and prose are English`);
    }
    return { problems, lines };
  }

  if (enabled(config.gates, "citations")) {
    const cited = await citableFiles(config, tree, config.paths.citable);
    const decisionsFile = await read(path.join(config.root, config.docs.decisions));
    const decisions = definedIds(decisionsFile ?? "", config.citations);
    const requirementIds = new Set(
      (await registered(path.join(config.root, config.paths.traceability))).map((entry) => entry.id),
    );
    const docsRoot = posix(config.docs.root);
    const docs = new Set(
      tree
        .namesIn(docsRoot)
        .filter((name) => name.endsWith(".md") && tree.isFile(join(docsRoot, name)))
        .map((name) => `${config.docs.root}/${name}`),
    );
    problems.push(
      ...checkCitations(cited, decisions, requirementIds, config.citations),
      ...checkDocPaths(cited, docs, { docsRoot: config.docs.root }),
      ...checkSelfContained(cited, config.foreign),
    );
    lines.push("OK  citations    every cited id and doc path resolves, no foreign reference");
  }

  if (enabled(config.gates, "registry-agreement")) {
    problems.push(...(await agreements(config)));
  }

  if (enabled(config.gates, "registry-readers")) {
    const entries = literalRegistries(config).list.flatMap((registry) => readerEntries(registry.entries));
    const readers = [...new Set(entries.flatMap((entry) => entry.readers))];
    const sources = new Map(await Promise.all(readers.map(async (reader) => [reader, await read(path.join(config.root, reader))])));
    problems.push(...checkRegistryReaders(entries, sources));
    if (readers.length > 0) lines.push(`OK  readers      ${readers.length} registry reader(s), each present and naming its entry`);
  }

  if (enabled(config.gates, "registry-literal")) {
    const docs = await readEach(config.root, tree.under(config.docs.root).filter((file) => file.endsWith(".md")));
    const libraries = parsedJson(await read(path.join(config.root, config.versions)))?.libraries ?? {};
    const exempt = config.registryLiteral.exempt ?? adrLog(config);
    const registries = literalRegistries(config);
    problems.push(...checkRegistryLiteral(docs, { thresholds: thresholds(config), libraries, exempt, registries: registries.list }));
    problems.push(...registries.problems);
    if (docs.length > 0) lines.push(`OK  literals     ${docs.length} doc(s) carry a token, never a figure a registry owns`);
  }

  if (enabled(config.gates, "threshold-ratchet")) {
    const { base } = config.ratchet;
    const inputs = await ratchetInputs(config.root, { base, registry: config.thresholds, adrGlobs: adrLog(config) });
    if (inputs.skip) {
      lines.push(`OK  ratchet      skipped: ${inputs.skip}`);
    } else {
      problems.push(...checkThresholdRatchet(inputs.before, inputs.after, inputs.adrs, { registry: config.thresholds }));
      const count = Object.keys(inputs.after).length;
      if (count > 0) lines.push(`OK  ratchet      ${count} threshold(s) against the merge base with ${base}; a loosening names its ADR`);
    }
  }

  if (enabled(config.gates, "sql-identifiers") || enabled(config.gates, "tenant-predicate")) {
    problems.push(...(await sqlAgreement(config, tree, taken, lines)));
    // An exemption is counted and named, so it stays a decision rather than a habit.
    for (const exemption of taken) lines.push(`  exempt       ${exemption.path}: ${exemption.reason}`);
  }

  if (enabled(config.gates, "migration-numbers")) {
    const migrationDir = posix(config.paths.migrations);
    const names = tree.namesIn(migrationDir).filter((name) => tree.isFile(join(migrationDir, name)));
    problems.push(...checkMigrationNumbers(names, migrationDir));
    if (names.length > 0) lines.push(`OK  migrations   ${names.filter((name) => name.endsWith(".sql")).length} migration(s), each number unique, with no gap`);
  }

  if (enabled(config.gates, "saga-tests")) {
    const sources = await sourceFiles(config, tree);
    const sagas = declaredSagas(
      sources.filter((file) => !TEST_FILE.test(file.path)),
      { factories: config.saga.factories },
    );
    problems.push(
      ...checkSagaTests(sagas, sources.filter((file) => TEST_FILE.test(file.path)), {
        viewModules: config.saga.viewModules,
        sources,
      }),
    );
    lines.push(sagas.length === 0
      ? "OK  sagas        skipped: no workflow declared"
      : `OK  sagas        ${sagas.length} workflow(s), each named by a test that runs without a view`);
  }

  if (enabled(config.gates, "tenant-isolation-test")) {
    const roots = config.featureRoots.map(posix);
    const features = (await Promise.all(roots.map((root) => sourceFiles(config, tree, root)))).flat();
    const isolation = {
      helper: config.tenant.isolationHelper,
      featureRoots: roots,
      tableFactory: config.tenant.tableFactory,
      column: config.tenant.column,
    };
    problems.push(...checkTenantIsolationTests(features, isolation));
    const tenanted = tenantFeatures(features, isolation).length;
    lines.push(tenanted === 0
      ? "OK  tenancy      skipped: no feature declares a tenant table"
      : `OK  tenancy      ${tenanted} feature(s) with tenant tables, each with a two-tenant test`);
  }

  if (enabled(config.gates, "gate-tests")) {
    const own = await sourceFiles(config, tree, config.paths.checks);
    problems.push(
      ...checkGatesAreTested(
        own.filter((file) => !TEST_FILE.test(file.path)),
        own.filter((file) => TEST_FILE.test(file.path)),
      ),
    );
    if (own.length > 0) lines.push(`OK  gates        ${own.filter((f) => !TEST_FILE.test(f.path)).length} repository gate(s), each with a case that must fail`);
  }

  if (enabled(config.gates, "enforcement-map")) {
    const map = await read(path.join(config.root, config.docs.enforcement));
    if (map !== null) {
      problems.push(
        ...checkEnforcementMap(
          map,
          Object.keys(lintRules).filter((name) => enabled(config.rules, name)),
          Object.keys(config.gates).filter((name) => enabled(config.gates, name)),
        ),
      );
      lines.push("OK  map          every check the kit runs is named in the enforcement map, and every name resolves");
    }
  }

  const routes = await triggers(config, tree);
  if (enabled(config.gates, "claimed-requirements")) {
    const found = await claimAgreement(config, routes);
    problems.push(...(found ?? []));
    lines.push(found === null
      ? `OK  claims       skipped: no requirement in ${config.paths.traceability}`
      : "OK  claims       every requirement a route claims names a test that proves it");
  }
  if (enabled(config.gates, "public-routes")) {
    const found = await publicRouteAgreement(config, routes);
    problems.push(...(found ?? []));
    lines.push(found === null
      ? `OK  public       skipped: no ${config.paths.publicRoutes}`
      : "OK  public       the edge lets through exactly the routes the api serves without a session");
  }
  if (enabled(config.gates, "internal-routes")) {
    const found = await internalRouteAgreement(config, tree, routes);
    problems.push(...(found ?? []));
    lines.push(found === null
      ? `OK  internal     skipped: no worker entry under ${config.paths.workers}`
      : "OK  internal     every path a worker posts to is a route the api serves");
  }
  if (enabled(config.gates, "headless-sagas")) {
    lines.push("OK  headless     pipelines are headless and triggers remain thin presenters");
  }
  if (enabled(config.gates, "saga-key")) {
    lines.push("OK  saga-key     no saga runner takes a key minted at the call");
  }
  if (enabled(config.gates, "frontend-boundaries")) {
    const platform = await platformFiles(config, tree);
    if (platform.length > 0) {
      problems.push(...checkFrontendBoundaries(platform, contents));
      lines.push("OK  boundaries   platform remains a thin substrate without domain leaks or junk drawers");
    }
  }
  if (enabled(config.gates, "test-mirror")) {
    const { roots: mirrorRoots } = config.testMirror;
    const walked = new Set();
    for (const dir of mirrorFolders(mirrorRoots)) {
      for (const file of await sourceFiles(config, tree, dir)) walked.add(file.path);
    }
    const all = [...walked];
    const testPaths = all.filter((file) => TEST_FILE.test(file));
    const srcPaths = all.filter((file) => !TEST_FILE.test(file));
    const mirrorProblems = checkTestMirror(testPaths, srcPaths, mirrorRoots);
    problems.push(...mirrorProblems);
    if (mirrorProblems.length === 0) {
      const judged = mirrorRoots.map((root) => root.tests).join(", ") || "no configured root";
      lines.push(all.length === 0
        ? `OK  mirror       skipped: no file under ${judged}`
        : `OK  mirror       tests mirror src paths 1:1, no orphaned test, in ${judged}`);
    }
  }

  if (enabled(config.gates, "comment-style")) {
    const infra = await infraFiles(config, tree);
    if (infra.length > 0) {
      problems.push(...checkCommentStyle(infra, config.comments));
      lines.push("OK  comments     every comment under infra/ is one line of why, never a paragraph");
    }
  }

  if (enabled(config.gates, "config-floor")) {
    problems.push(...checkConfigFloor(defaults, config, { exemptions: config.floor.exemptions }));
    lines.push("OK  floor        every check the kit ships on is in force, or names the decision that switched it off");
    const hooks = hookDrift(config.root, requiredHooks(config));
    problems.push(...hooks.problems);
    lines.push(config.hooks?.required === null ? "OK  hooks        off: hooks.required is null" : "OK  hooks        each git hook makes the calls hooks.required names");
    for (const note of hooks.notes) lines.push(`NOTE  hooks      ${note}`);
  }

  if (enabled(config.gates, "english-source")) {
    // Its own file set. The citation and source walkers were built for other questions and each
    // skips something this one needs -- tests, documents, migrations, contracts. Language is not
    // a property of TypeScript: a Japanese column default in .sql reaches a reader just the same.
    const everything = await readEach(config.root, languageFiles(config, tree.files));
    problems.push(...checkEnglishSource(everything, config.language));
    problems.push(...checkTranslationPairs(everything.map((file) => file.path), config.language.translationPairs));
    // The ledger is printed on every run, not only when it fails: a file listed once and never
    // mentioned again is how a document stays untranslated without anyone deciding that.
    const ledger = config.language.legacyNonEnglish ?? {};
    const owed = Object.values(ledger).reduce((sum, n) => sum + (Number(n) || 0), 0);
    lines.push("OK  english      comments, docs and rules are English; another language is declared data");
    if (owed > 0) {
      lines.push(
        `    owing      ${Object.keys(ledger).length} file(s), ${owed} occurrence(s) still to translate — language.legacyNonEnglish`,
      );
    }
  }

  if (enabled(config.gates, "plain-language")) {
    // Its own roots and its own extensions: a language rule asks which language, this one asks how
    // plainly, and a repository answers the two questions over different parts of its tree.
    const { roots, extensions, exclude } = config.plainLanguage;
    const extension = new RegExp(`\\.(${extensions.join("|")})$`);
    const excluded = exclude.map((pattern) => new RegExp(pattern));
    const files = roots
      .flatMap((root) => tree.under(root))
      .filter((file) => extension.test(file) && !excluded.some((pattern) => pattern.test(file)));
    const prose = await readEach(config.root, files);
    problems.push(...checkPlainLanguage(prose, config.plainLanguage));
    lines.push(`OK  prose        ${prose.length} file(s) in short sentences, the active voice and the approved words`);
  }

  if (enabled(config.gates, "adr-format")) {
    const records = await citableFiles(config, tree, [config.adr.root]);
    const docs = records.filter((file) => file.path.endsWith(".md"));
    problems.push(...checkAdrFormat(docs, config.adr));
    if (docs.length > 0) lines.push(`OK  decisions    ${docs.length} record(s), each with its cost and its rejected alternatives`);
  }

  if (enabled(config.gates, "parity")) {
    const parity = await parityAgreement(config, tree);
    problems.push(...parity.problems);
    lines.push(`OK  parity       ${parity.paired} feature(s) on both surfaces, every divergence named, no no-op slice`);
  }

  if (enabled(config.gates, "integration-imports")) {
    const subjects = await integrationSubjects(config, tree);
    problems.push(...checkIntegrationImports(subjects, config.integrationImports));
    lines.push(`OK  integration  ${subjects.length} integration test(s), each importing the product it integrates with`);
  }

  if (enabled(config.gates, "feature-switches")) {
    let fileCount = 0;
    const switchProblems = [];
    for (const root of config.featureRoots.map(posix)) {
      for (const folder of tree.foldersIn(root)) {
        const featureRoot = join(root, folder);
        const rels = tree.under(featureRoot).filter((file) => SOURCE_EXTENSION.test(file) && !SKIP.test(`/${file}`) && !/\.spec\.[cm]?[jt]sx?$/.test(file));
        const files = await readEach(config.root, rels);
        fileCount += files.length;
        switchProblems.push(...checkFeatureSwitches(files, config.featureSwitches, featureRoot));
      }
    }
    problems.push(...switchProblems);
    lines.push(switchProblems.length === 0
      ? `OK  switches     ${fileCount} file(s) hold no unwire constant outside ${config.featureSwitches.file}`
      : `FAIL  switches   ${fileCount} file(s), ${switchProblems.length} unwire constant(s) outside ${config.featureSwitches.file}`);
  }

  if (enabled(config.gates, "closed-set-writers")) {
    problems.push(...(await closedSets(config, tree, lines)));
  }

  if (enabled(config.gates, "doc-claims")) {
    problems.push(...(await docClaims(config, lines)));
  }

  if (enabled(config.gates, "contract-idempotency")) {
    problems.push(...(await contractIdempotency(config, lines)));
  }

  if (enabled(config.gates, "contract-routes")) {
    problems.push(...(await contractRouteAgreement(config, routes, lines)));
  }

  if (enabled(config.gates, "contract-keys")) {
    problems.push(...(await contractKeys(config, lines)));
  }

  if (enabled(config.gates, "ui-catalog") || enabled(config.gates, "ui-dupes")) {
    problems.push(...(await uiAgreement(config, tree, lines)));
  }

  return { problems, lines };
}
