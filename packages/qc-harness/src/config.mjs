// One config, read by every gate and by the lint preset. A constant that named this
// repository's shape is a config key here. Defaults reproduce the reference layout, so a
// repo that adopts the reference layout writes no config at all.

import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export const CONFIG_FILE = "qc.config.json";

export const defaults = {
  commentWatch: true,
  github: { configDirs: {} },
  // The PR guard (draft on create, platform legs before ready) runs only when a repository sets enforce.
  ready: { enforce: false, platforms: ["linux"] },
  checkpoint: { maxAgeMinutes: 30 },
  post: { aiLabel: true },
  ci: { requiredChecks: [] },
  lessons: { file: "docs/ci-lessons.md", rerun: "node --test" },
  guard: { protectedPaths: [".github/workflows/**", ".husky/**", ".githooks/**", "qc.config.json", ".claude/settings*.json"] },
  // Where features live. Every structural gate walks these.
  featureRoots: ["backend/src/features", "frontend/src/features"],
  // The path segment that marks a feature, and the one file that crosses its boundary.
  featureDir: "features",
  publicFile: "index",

  // `qc codex-implement`. `compactTokens` is the backstop that compacts a runaway session; one item
  // runs in a fresh session and should finish under 200K.
  codex: {
    model: null,
    reviewModel: "gpt-6.1-sol",
    reviewEffort: "high",
    pathsTests: "warn",
    compactTokens: 300000,
    disablePlugins: ["superpowers@claude-plugins-official"],
    envAllow: [],
    preamble: "",
    briefMaxLines: 40,
    briefMaxSteps: 6,
    maxRuns: 2,
    requireApproval: false,
    requirePlan: false,
    maxDiffLines: 0,
  },

  plan: { dir: "docs/plans", fileLines: 500 },

  // Token limits keep each role within its context: compactAt compacts, remindAt warns, and handoffAt hands off.
  // toolOutputTokens caps one Codex tool output; null compactAt preserves codex.compactTokens.
  budgets: {
    orchestrator: { compactAt: 200000 },
    implementer: { remindAt: 110000, handoffAt: 150000 },
    reviewer: { remindAt: 80000, handoffAt: 120000 },
    codex: { compactAt: null, toolOutputTokens: 4000 },
  },

  docs: {
    root: "docs",
    decisions: "docs/decisions.md",
    enforcement: "docs/enforcement.md",
  },

  // Citation ids the repository defines and the gates resolve.
  citations: {
    prefixes: ["ADR", "QC"],
    // Ids recognised inside comments but owned elsewhere: standards, requirement ids.
    external: ["REQ-[A-Z]{3}-\\d+", "T\\d+-\\d+", "D\\d+"],
  },

  decisions: {
    // Content-addressed files: a ledger hashes them, so renumbering a citation inside one reads as tampering.
    immutable: ["(^|/)(drizzle|migrations?)/[^/]*\\.sql$"],
    // Vendored tooling: its citations resolve against its own upstream register, not this repository's.
    exclude: [],
  },

  thresholds: "quality-thresholds.json",
  // Pinned library versions. Docs carry a {{ver:id}} or {{v:id}} token for each.
  versions: "versions.json",

  // Globs of docs that may state a registry figure. Null is the ADR log, from adrLog(): a decision
  // states the number as of its date. `registries` adds `{ path, key, prefix, valueKey?, unitKey? }` to the
  // thresholds and the versions, which always apply; an item with the path of one of them replaces it.
  registryLiteral: { exempt: null, registries: [] },

  // A threshold loosens only with an ADR. `base` is the ref whose merge base the registry is compared with.
  ratchet: { base: "origin/main" },

  // A key that makes a retry a resume rather than a second write. docs/guards.md.
  idempotency: {
    keys: ["mutationId", "clientMutationId", "idempotencyKey"],
    volatile: ["Date.now", "Math.random", "crypto.randomUUID", "uuid", "uuidv4", "nanoid", "randomUUID"],
    // A store that outlives nothing has nothing to dedupe, so a disposable key is right.
    ledgerKey: "ledger",
    throwawayLedgers: ["InMemoryPipelineLedger"],
    // "uuid" refuses a key built as a string, for a column typed uuid.
    format: null,
  },

  // A saga runner takes its key from stored state. `runners` are the function names to read, and `key` is
  // the property of the object argument that carries the key. The volatile names are `idempotency.volatile`.
  sagaKey: { runners: [], key: "mutationId" },

  // The composed API description. Every gate that judges the contract reads this one path.
  contract: "contracts/openapi.yaml",

  // Every write of the contract carries one of `idempotency.keys`, as a body property or a
  // parameter. `legacy` lists the operation ids that predate the gate; an entry that no longer owes
  // the key fails, and so does one added since the merge base with `ratchet.base`.
  // A DELETE whose last path segment is a parameter names one row, so it is exempt unless this is off.
  contractIdempotency: {
    legacy: "contracts/idempotency-legacy.json",
    exemptDeleteById: true,
  },

  // Every route a feature trigger declares is an operation of `contract`, and the reverse. An
  // exemption is { method, path, why } and fails once it no longer excuses a disagreement.
  contractRoutes: { exempt: [] },

  // The log that is evidence only while nothing can edit it.
  audit: { table: "audit_log" },

  // Everything the I/O layer reads. A gate is pure; these say where its input lives.
  // A path that does not exist disables the check that reads it, rather than failing:
  // a repository without workers has no worker routes to disagree about.
  paths: {
    // The feature root the server-side gates read: schema, routes, SQL.
    serverFeatures: "backend/src/features",
    migrations: "backend/src/drizzle",
    // Requirement id to the tests that prove it.
    traceability: "traceability/requirements.json",
    // The edge that forwards to the api, holding the set it forwards without a session.
    publicRoutes: "bff/src/public-routes.ts",
    // Each worker's entrypoint, relative to its own folder.
    workers: "workers",
    workerEntry: "src/entry.ts",
    // Query shapes shared across features: statements that own no table and answer
    // to no migration, so they join the tenant scan only.
    sharedSql: "backend/src/application/sql/crud.ts",
    // Roots walked for citations, doc paths and foreign references.
    citable: ["backend/src", "frontend/src", "bff/src", "packages", "workers", "docs", "migration"],
    // Files inside a feature that carry SQL.
    resourceFiles: ["resource.ts", "schema.ts"],
    resourceDirs: ["shared", "slices"],
    // The file in each server feature whose tables and columns every migration set must name.
    schemaFile: "schema.ts",
    triggerFile: "trigger.ts",
    // Platform and frontend features paths for boundary checks.
    platform: "frontend/src/platform",
    frontendFeatures: "frontend/src/features",
    // A repository's own gates. The kit's are proven by its suite; these are not.
    checks: "scripts/gate",
    // Terraform/shell roots the comment-style gate scans. Absence is ordinary — not every
    // repository provisions its own infrastructure.
    infra: ["infra"],
  },

  // Where a tool demands a literal the registry already owns, assert agreement rather
  // than forbid the number. QC-007. Each entry names both sides.
  agreements: [],

  // Names that may appear in a comment but are owned elsewhere.
  foreign: [],

  // What a scaffolded feature imports its runtime from. A new repository points this
  // at its own kernel; the kit emits the shape, never a dependency on the kit.
  kernelModule: "@qc/kernel",

  tenant: {
    column: "tenantId",
    sqlColumn: "tenant_id",
    tableFactory: "pgTable",
    indexFactory: "index",
    // The function a two-tenant test calls. Null until a repository writes one; the
    // tenant-isolation-test gate reports a null helper when it is switched on.
    isolationHelper: null,
  },

  storage: {
    modules: ["drizzle-orm", "pg", "postgres"],
    // The blocks permitted to import a storage module.
    resourceFiles: ["resource.ts", "schema.ts"],
    // Something must bind the driver for a resource to have a pool. That path is exempt.
    driverBinding: "backend/src/infrastructure/db/",
  },

  // Any third-party service's SDK, same reasoning as storage: one seam, so a second
  // provider or a test double only ever needs one place to differ. Cloud, payment,
  // messaging, search — a repository overriding scopes or modules replaces this list
  // wholesale (merge() does not union an array), so it repeats what it still wants.
  externalServices: {
    scopes: ["@aws-sdk", "@azure", "@google-cloud", "@sendgrid", "@elastic", "@algolia", "@stripe", "@twilio"],
    modules: ["aws-sdk", "stripe", "braintree", "twilio", "nodemailer", "algoliasearch", "amqplib", "kafkajs"],
    // A composition root wires the concrete client; nothing past it may know the provider.
    allowedFiles: ["main.ts", "entry.ts"],
    // A category subfolder, not a bare "adapters/": a feature-local folder named adapters/
    // must not become exempt by accident.
    allowedPaths: ["adapters/cloud/", "adapters/payments/", "adapters/messaging/", "adapters/search/"],
  },

  // The one module permitted to call fetch or build a URL.
  apiClient: "platform/api-client.ts",

  // Files that may only present, never orchestrate.
  presenters: "frontend/src/features/*/trigger",

  // Where the test-mirror gate looks. A test in `src` is misplaced; a test in `tests` mirrors a source
  // file there, unless its root is `testOnly`: a package whose code is test support.
  testMirror: {
    roots: [{ src: "frontend/src", tests: "frontend/tests" }],
  },

  // A workflow is headless-first: declared by one of these, and proven by a test that
  // imports none of the view modules. docs/architecture.md.
  saga: {
    factories: ["definePipeline", "defineSaga"],
    viewModules: ["react", "react-dom"],
    // The block that must stay callable without a view layer. One name, or a list when a
    // repository carries more than one anatomy.
    headlessBlock: "pipeline",
  },

  // A feature is reachable over its routes and from a command line. `cli` names the second
  // entrypoint: the block that drives the same pipeline with no server, which is what makes a
  // feature runnable by a test, a script or a person. `qc run <feature>.<command>` dispatches it
  // through the registry a repository's codegen writes to `registry`.
  cli: {
    block: "cli",
    // Which feature roots must carry one. Empty means every root the structure gate walks.
    roots: [],
    viewModules: ["react", "react-dom"],
    serverModules: ["fastify", "express", "koa", "@nestjs/core"],
    factory: ["defineCommands"],
    // The key a command entry names its workflow with. The gate's real check is that this table
    // and the feature's declared sagas agree both ways, so the name has to be readable statically.
    drives: "saga",
    // Read with saga-tests' own factories by default: both gates must see the same declarations.
    sagaFactories: ["definePipeline", "defineSaga"],
    // Only the publishing block crosses a feature boundary, so the registry reaches commands through it.
    publisher: "index",
    // The composed registry `qc run` imports. A repository writes it; the harness only dispatches.
    registry: "backend/src/features/commands.generated.ts",
    // `node --import` specifiers the registry needs. A TypeScript registry is run under the
    // repository's own loader, so the harness never depends on one.
    loader: ["tsx"],
  },

  // English is the one language in every set. Another language is data, not prose: it lives in a
  // declared path beside its English variant. `scripts` names the ranges a gate looks for.
  language: {
    scripts: ["cjk"],
    // Language is not a property of TypeScript. A migration's column default and a contract's
    // description reach a reader exactly like a comment does.
    extensions: ["tsx?", "[cm]?js", "mjs", "md", "sql", "ya?ml", "json"],
    // The whole repository. A language rule is not scoped to where decisions are cited.
    roots: ["."],
    exclude: ["(^|/)node_modules(/|$)", "(^|/)dist(/|$)", "(^|/)\\.git(/|$)", "(^|/)coverage(/|$)", "pnpm-lock\\.yaml$"],
    allowNonEnglish: [],
    translationPairs: [],
    // What the ledger may still carry. It may be met or lowered, never raised without saying so.
    legacyNonEnglish: {},
    legacyBudget: undefined,
  },

  // Prose a person reads is Simplified Technical English (ASD-STE100), in the Google developer
  // documentation style. `replace` adds this repository's own vocabulary to the words the gate
  // ships; a value of null drops one of those. `allow` names a path the rule does not reach.
  plainLanguage: {
    // An instruction is held shorter than a description: a reader acts on it while they read it.
    maxInstructionWords: 20,
    maxDescriptiveWords: 25,
    maxParagraphSentences: 6,
    passive: true,
    headings: true,
    links: true,
    replace: {},
    properNouns: [],
    // Markdown is the document. A comment is prose that happens to sit inside code, and reaches a
    // reader the same way, so it is read by the same rule.
    extensions: ["md", "tsx?", "[cm]?js", "mjs"],
    roots: ["docs"],
    exclude: ["(^|/)node_modules(/|$)", "(^|/)dist(/|$)", "(^|/)\\.git(/|$)", "(^|/)coverage(/|$)"],
    allow: [],
  },

  // A decision record carries its cost and its rejected alternatives, or it is advocacy.
  adr: {
    root: "docs/decisions",
    sections: [
      "Prerequisite",
      "Context",
      "Decision",
      "Why this, specifically",
      "What this buys",
      "What this costs",
      "Alternatives considered and not chosen",
      "Related decisions",
    ],
    minWords: 12,
  },

  // One agent per branch per worktree. Off until a repository opts in: a solo agent is never
  // restricted. `require`: off | branch (refuse the trunk) | worktree (also refuse the primary).
  swarm: {
    isolation: { require: "off", protectedBranches: ["main", "master"], leaseHours: 8, allow: [] },
    // Tool calls per subagent: off by default. A whole number turns the budget on: the hook reminds at seventy
    // percent and denies all but the hand-off at the budget.
    toolCallBudget: null,
    // Off until a repository writes the section. `{}` turns it on, and `dispatchDefaults` fills each key it omits.
    dispatch: null,
    // Read only while `dispatch` is on. `reviewDefaults` fills each key it omits.
    review: null,
    // Read only while `dispatch` is on, and on by default then. `false` turns it off; `directDefaults` fills each key it omits, except `reviewPaths`, which `direct-lane.mjs` defaults.
    direct: null,
  },

  // Files a generator writes. The generated-file hook refuses a hand edit of one and names `command`, when set.
  generated: { globs: ["**/*.generated.*"], command: null },

  merge: { holdLabel: "hold" },

  // `qc worktree`. `install` runs in each new worktree; null picks it from the lockfile. `base` is the default `--from`: the ref a
  // branch starts at, and the ref `remove` checks a merge against.
  // `dir` holds each worktree, inside the main checkout. `enforce: false` turns off the QC-015 hooks.
  worktree: { install: null, base: "origin/main", dir: ".worktree", enforce: true },

  // Names that must be registered scoped, never singleton.
  scopedSuffixes: ["Repository", "Saga", "UnitOfWork", "UnitOfWorkFactory"],

  // A comment is one line of why; reasoning that wants a paragraph is a decision with an id.
  // It is also timeless: `timeless` names the phrases that date one, and a list stated here
  // replaces the rule's own rather than adding to it.
  comments: { maxLines: 2, timeless: { promises: [], moments: [] } },

  // Switching a shipped check off names the decision that says why, or "off-by-design".
  floor: { exemptions: {} },

  // The calls each git hook must make. `qc doctor` and the config-floor gate read the hooks git runs.
  // A branch names its issue, as in feat/340-roles. `allow` holds globs for the branches with none.
  // A null `pattern` switches the rule off.
  branches: { pattern: "^[a-z]+/[0-9]+-", allow: ["main", "master", "release/**"] },

  // A null `required` switches the git hook rule off. An empty object keeps the defaults, because merge combines objects.
  hooks: {
    required: { "pre-commit": ["qc work-order-check"], "commit-msg": ["qc commit-msg"], "pre-push": ["qc check"] },
  },

  // Push settled output in merge batches so each push triggers CI.
  milestones: { times: ["11:00", "16:00", "21:00"] },
  integrate: { ciEvery: 3, push: true, branchPattern: "^[a-z]+/[0-9]+-integration$", review: true },

  tests: { maxNewCases: 8, maxExtraCases: 4, command: ["node", "--test"] },

  check: {
    // The kit appends changed paths; for example, "pnpm exec vitest related --run". Null keeps this off.
    related: null,
    // --since-push appends paths changed after the push; null uses related.
    sincePush: null,
    e2e: null,
    // Commands receive no extra arguments; for example, ["node script/check-comments.mjs --base origin/dev"].
    commands: [],
    // The merge base with this ref selects committed and staged changes.
    base: "origin/main",
  },

  // `conventional` runs commitlint's conventional rules, an optional peer dependency the repository
  // installs. `attribution` requires a Co-Authored-By trailer. The English rule always runs.
  commitMessage: { conventional: true, attribution: false },

  // `qc prose` runs Vale on the lines a diff adds to `paths`, a markdown file each, and on a PR body.
  // `exempt` adds to the ADR log, which is always exempt. `base` is the ref whose merge base the diff
  // starts at. `valeConfig` is the repository's Vale config; the kit's template stands in while it is absent.
  prose: {
    paths: ["docs/**", "README.md"],
    exempt: ["**/CHANGELOG*", "**/reports/**"],
    base: "origin/main",
    valeConfig: ".vale/.vale.ini",
  },

  // A named pattern is a pointer. `patterns` adds a repository's own vocabulary to the defaults.
  patterns: { maxWords: 20, extra: [] },

  // A promise is awaited. `allow` names the modules holding the two shapes await cannot express:
  // racing against a cancellation, and observing a rejection nobody is waiting for any more.
  promise: { allow: [] },

  // Enter and Escape in text entry wait for the IME. `components` are a repository's own text
  // inputs. `guards` name the one guard function; empty accepts an inline isComposing or keyCode check.
  ime: { components: [], guards: [] },

  // A control whose handler calls mutate or mutateAsync shows it is pending: `prop` on `button`, or
  // disabled with aria-busy. `handlers` are the props that run the handler.
  mutationControl: { button: "Button", prop: "loading", handlers: ["onClick", "onSelect", "onConfirm"] },

  // Files a person reviewed that may call sql.raw. Each one is a decision, so the list stays short.
  sqlRaw: { allow: [] },

  // The registry names each divergence of the two surfaces with its reason: `backendOnlyFeatures`,
  // `frontendOnlyFeatures`, and `slices` by feature. The surfaces are `paths.serverFeatures` and
  // `paths.frontendFeatures`.
  parity: { registry: "contracts/parity.json" },

  // A test that `subject` matches imports a module under a product root or a product package.
  // `productPackages` are patterns; the kernel every test may hold is not one of them.
  integrationImports: {
    roots: ["packages", "backend", "bff", "frontend", "workers"],
    subject: "\\.(interop|live)\\.test\\.ts$",
    productRoots: ["backend", "bff", "frontend", "workers"],
    productPackages: [],
  },

  // Keep unwired controls in JSX while their feature switch controls their visibility.
  featureSwitches: { file: "feature-switches.ts", patterns: ["UNWIRED", "^SHOW_", "_WIRED$"] },

  // Each set: `source` declares the keys, `key` and `writer` are patterns whose first group is a key,
  // `roots` hold the writers, and `declaredAhead` maps a key with no writer yet to its reason.
  closedSetWriters: { sets: [] },

  // Documents that hold fenced `state-claim` blocks, each a file and its line count.
  docClaims: { files: ["STATE.md"] },

  // A helper exempt from the statement scan because its caller supplies the table or the columns.
  // Each call names the tenant in the argument at index `argument`, so its callers are checked instead.
  tenantPredicate: {
    // The tsconfig whose `paths` and `baseUrl` resolve an aliased import of an exempt helper. Only
    // that file is read; `extends` is not followed. A missing file means there are no aliases.
    tsconfig: "tsconfig.json",
    exemptHelpers: [
      { module: "backend/src/application/sql/crud.ts", name: "insertReturning", argument: 2 },
      { module: "backend/src/application/sql/crud.ts", name: "updateVersionedRow", argument: 3 },
    ],
    // A repository appends its own helpers here. They join `exemptHelpers`; they never replace it.
    extraExemptHelpers: [],
  },

  anatomy: {
    // Bounded vertical slices.
    slice: {
      required: ["index.ts", "schema.ts", "trigger.ts"],
      // Allowed at the root without being owed: `cli` is the headless entrypoint feature-cli reads.
      optional: ["cli.ts"],
      sliceDir: "slices",
      sharedDir: "shared",
      sharedFiles: ["types.ts", "queries.ts", "guards.ts", "runner.ts", "components.ts"],
    },
    // The flat pipeline anatomy.
    block: {
      required: ["index.ts", "trigger.ts", "pipeline.ts", "resource.ts"],
      optional: ["branch.ts", "fragment.ts", "ledger.ts", "record.ts"],
    },
  },

  // Every gate and lint rule is switchable. Ship all; a repo turns off what it lacks.
  // These are the gates `qc check` runs, and a switch here really does turn one off.
  gates: {
    "eight-blocks": true,
    citations: true,
    "registry-agreement": true,
    "registry-readers": true,
    "sql-identifiers": true,
    "migration-numbers": true,
    "registry-literal": true,
    "threshold-ratchet": true,
    "tenant-predicate": true,
    "claimed-requirements": true,
    "public-routes": true,
    "internal-routes": true,
    "headless-sagas": true,
    "saga-tests": true,
    "gate-tests": true,
    "audit-append-only": true,
    "frontend-boundaries": true,
    "test-mirror": true,
    "enforcement-map": true,
    "comment-style": true,
    // Policy gates: each needs a repository to say what its policy *is* -- which language, which
    // paths, which ADR sections, which opt-outs are legitimate. Shipping them on would red every
    // repository the moment it upgrades the harness, which is how a gate bends the work it judges.
    "config-floor": false,
    "english-source": false,
    "adr-format": false,
    "plain-language": false,
    "feature-cli": false,
    // Each reads inputs only a repository can name: its registry, its product roots, its closed
    // sets, its claims. Shipped on, each would also red a consumer's enforcement map on upgrade.
    parity: false,
    "integration-imports": false,
    "feature-switches": false,
    "closed-set-writers": false,
    "doc-claims": false,
    "tenant-isolation-test": false,
    // Needs the composed contract, and the `yaml` peer to read it.
    "contract-idempotency": false,
    "contract-routes": false,
    "contract-keys": false,
    // Needs `sagaKey.runners`, the names of a repository's saga runners.
    "saga-key": false,
    // Each needs a repository to opt in: the UI it judges lives where only that repository knows.
    "ui-catalog": false,
    "ui-dupes": false,
  },

  rules: {
    "no-comment-paragraph": true,
    "name-the-pattern": false,
    // Opt-in: a style or a domain policy of the reference stack, not a defect in any repository.
    "no-promise-then": false,
    "no-number-in-comment": true,
    "no-cross-feature-internals": true,
    "no-offset-pagination": false,
    "no-orchestration-in-trigger": true,
    "no-status-literal": false,
    "scoped-repository": true,
    "storage-only-in-resource": true,
    "external-service-only-in-adapter": true,
    "tenant-scoped-table": true,
    "signal-last-param": false,
    "no-raw-fetch": true,
    "no-sql-raw": true,
    "ime-safe-key": false,
    "one-component-per-file": false,
    "raw-element-in-primitive": false,
    "no-arbitrary-class-value": false,
    "no-literal-color": false,
    "no-static-inline-style": false,
    // A policy rule: a repository turns it on once its controls carry the pending prop.
    "mutation-control-pending": false,
    "registry-literal": true,
    "durable-idempotency-key": true,
    "no-supersession-trail": true,
    "timeless-comment": true,
  },

  // Layer names and their legal import direction. The kit ships the reference set;
  // a repo with different layers replaces the whole block.
  layers: {
    include: ["backend/src/**/*.ts", "packages/domain/src/**/*.ts"],
    elements: [
      { type: "domain", pattern: "packages/domain/src/**" },
      { type: "application", pattern: "backend/src/application/**" },
      { type: "adapters", pattern: "backend/src/adapters/**" },
      { type: "infrastructure", pattern: "backend/src/infrastructure/**" },
      { type: "feature", pattern: "backend/src/features/*/**" },
    ],
    allow: {
      domain: ["domain"],
      application: ["domain", "application"],
      adapters: ["domain", "application", "adapters"],
      infrastructure: ["domain", "application", "adapters", "infrastructure"],
      feature: ["domain", "application", "adapters", "feature"],
    },
    external: [
      { from: ["domain"], disallow: ["*"] },
      { from: ["application"], disallow: ["*"], allow: ["zod"] },
    ],
  },

  // Extra pipeline steps a repo composes in. The CLI never hardcodes a project's chain.
  pipeline: [],

  // The UI tools: `qc ui`, and the `ui-catalog` and `ui-dupes` gates. A component is an exported React component
  // under `componentRoots`, where `*` stands for one folder. `layers` names a layer by the folder that holds it.
  // `catalog` is the generated catalog, and `catalogBaseline` lists the components that predate its gate.
  // `classCallees` are the calls whose string arguments are class strings. `dupes` sets the shortest class
  // string, the fewest files, and the baseline.
  ui: {
    componentRoots: ["frontend/src/platform/ui", "frontend/src/features/*/components"],
    layers: { primitive: "frontend/src/platform/ui/primitives", pattern: "frontend/src/platform/ui/patterns" },
    catalog: "docs/ui-catalog.md",
    catalogBaseline: "ui-catalog.baseline.json",
    classCallees: ["cn", "clsx", "cva", "twMerge"],
    dupes: { minClassLength: 60, minFiles: 3, baseline: "ui-dupes.baseline.json" },
  },

  // Files the browser rules apply to.
  clientFiles: ["frontend/src/**/*.{ts,tsx}"],

  // Tooling names the vocabulary it bans, so it trips its own checks.
  toolingFiles: ["scripts/**/*.mjs", "**/*.test.{ts,tsx,mjs}"],

  ignores: ["**/dist/**", "**/node_modules/**", "**/*.tsbuildinfo"],
};

// What each key of `swarm.dispatch` means when a repository omits it. A list replaces its default.
export const dispatchDefaults = {
  // Types that may omit `model`: the plugin's four, and the bare names of a user-level copy.
  allowedTypes: [
    "sdd-implementer",
    "sdd-planner",
    "sdd-reviewer",
    "sdd-branch-reviewer",
    "architecture-extras:sdd-implementer",
    "architecture-extras:sdd-planner",
    "architecture:sdd-reviewer",
    "architecture:sdd-branch-reviewer",
  ],
  // Types that share the slots of a session.
  implementerTypes: ["sdd-implementer", "architecture-extras:sdd-implementer"],
  // The longest prompt, in characters. A brief belongs in a file.
  maxPromptChars: 12000,
  // A slot with no stop expires after this many minutes.
  slotMinutes: 60,
  // How many implementers run at once in a session. Each needs paths of its own, and a worktree.
  implementerSlots: 3,
  // The model families each type's named `model` may carry, over the runtime's own in `runtimeModels`.
  models: {},
};

// `watching` is the codex watcher, which only waits on a job. It defaults to `other`.
const roleModels = (planning, working, other, watching = other) => ({
  codex: watching,
  "architecture:codex": watching,
  "sdd-planner": planning,
  "architecture-extras:sdd-planner": planning,
  "sdd-branch-reviewer": planning,
  "architecture:sdd-branch-reviewer": planning,
  "sdd-implementer": working,
  "architecture-extras:sdd-implementer": working,
  "sdd-reviewer": working,
  "architecture:sdd-reviewer": working,
  "*": other,
});

// The default `swarm.dispatch.models` of each runtime that can run a session. A runtime calls only its own models.
export const runtimeModels = {
  claude: roleModels(["opus"], ["sonnet"], ["sonnet", "haiku"], ["haiku", "sonnet"]),
  codex: roleModels(["gpt-6.1-sol"], ["gpt-6.1-sol"], ["gpt-6.1-sol"]),
};

// GPT uses an exact model id; a Claude family matches any model id that contains it.
export const MODEL_FAMILIES = ["gpt-6.1-sol", "opus", "sonnet", "haiku", "fable"];

// What each key of `swarm.explore` means when a repository omits it. The kit names no tool; a
// repository lists its own index, call graph or summarizer in `tools` and `summarizer`.
export const exploreDefaults = {
  tools: [],
  summarizer: null,
  maxReadLines: 300,
  maxGrepLines: 80,
  maxOutputChars: 10000,
  exempt: [],
  // "excerpt" saves a long successful command output to a file and shows its head and tail; "hint" only names the summarizer.
  longOutput: "excerpt",
  excerptChars: 4000,
};

// What each key of `swarm.context` means when a repository omits it. The signal is on wherever the config
// is, and `"context": false` turns it off. Each ratio compares an agent's latest request with its first.
export const contextDefaults = {
  every: 5,
  summarizeRatio: 3,
  handoffRatio: 5,
  minCallsLeft: 15,
  repeatEvery: 20,
  handoffTypes: ["sdd-implementer", "architecture-extras:sdd-implementer", "general-purpose"],
};

export const PROMOTION_SCOPE = "promotion";
export const promotionDefaults = { surfaces: ["infra/**", "**/migrations/**", ".github/workflows/**"] };

// What each key of `swarm.review` means when a repository omits it. The workflow checks run only while
// `swarm.dispatch` is on, so this section alone turns nothing on.
export const reviewDefaults = {
  runtime: "claude",
  // Require a promotion review only when the repository chooses its branch pair.
  promotion: null,
  // The review kind whose APPROVED verdict lets `gh pr merge` run: "branch" or "task".
  merge: "branch",
  // The largest tool-call estimate one plan task may carry.
  maxTaskCalls: 35,
  riskPaths: ["**/migrations/**", "schemas/**"],
  cases: {},
  // Globs, relative to a checkout of this repository, that the main session may edit.
  controllerPaths: ["docs/**", "*.md", "qc.config.json", "**/.claude/**"],
  // The agent types whose stop records a verdict of each kind.
  reviewerTypes: {
    task: ["sdd-reviewer", "architecture:sdd-reviewer"],
    branch: ["sdd-branch-reviewer", "architecture:sdd-branch-reviewer"],
  },
  // The agent types whose stop runs the plan check.
  plannerTypes: ["sdd-planner", "architecture-extras:sdd-planner"],
  // Refuse a branch-reviewer dispatch with no `Reviewed: <sha>` line once the ledger holds a branch verdict on the branch.
  oneBranchReview: true,
  // Skill names, bare or after a `plugin:` prefix, that the model may not call. `[]` turns the check off.
  codeReviewSkills: ["code-review"],
  // Refuse a reviewer dispatch while CI on the head is red or running.
  requireGreen: true,
  // Refuse a reviewer dispatch when the head lacks the tip of `worktree.base`.
  requireBase: true,
  // Refuse an implementer dispatch whose brief has no `## Product decisions` heading.
  productDecisions: true,
  // Warn on an implementer brief with more numbered findings, or more named files. `0` turns a warning off.
  roundFindings: 8,
  roundFiles: 10,
};

// What each key of `swarm.direct` means when a repository omits it. A fix inside these limits skips the
// subagent workflow: the main session edits it and merges it with no review. A list replaces its default.
export const directDefaults = {
  // The most changed lines, added plus deleted, of the branch against its merge base.
  maxLines: 20,
  // The most changed files of the branch against its merge base.
  maxFiles: 2,
  // Globs a direct fix may not touch. A change to one of these runs the subagent workflow.
  excludes: ["schemas/**", "**/migrations/**"],
};

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Later wins. An array replaces; an object merges key by key. */
export function merge(base, override) {
  if (!isPlainObject(base) || !isPlainObject(override)) return override ?? base;
  const out = { ...base };
  for (const [key, value] of Object.entries(override)) {
    out[key] = isPlainObject(value) && isPlainObject(base[key]) ? merge(base[key], value) : value;
  }
  return out;
}

// Keep project-field provenance separate from the merged defaults.
const explicitOrchestratorCompactAt = new WeakMap();

export function hasExplicitOrchestratorCompactAt(config) {
  return explicitOrchestratorCompactAt.get(config) === true;
}

/** Read `qc.config.json` from `root`, merged over the defaults. Absent is legal. */
export function load(root = process.cwd()) {
  const file = path.join(root, CONFIG_FILE);
  const user = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const config = merge(defaults, user);
  if (!isPlainObject(config.lessons)) throw new TypeError("lessons must be an object");
  for (const key of ["file", "rerun"]) {
    if (typeof config.lessons[key] !== "string" || !config.lessons[key].trim()) throw new TypeError(`lessons.${key} must be a non-empty string`);
  }
  if (Object.hasOwn(user, "checkpoint") && !isPlainObject(user.checkpoint)) throw new TypeError("checkpoint must be an object");
  if (!Number.isFinite(config.checkpoint.maxAgeMinutes) || config.checkpoint.maxAgeMinutes < 0) {
    throw new TypeError("checkpoint.maxAgeMinutes must be a non-negative number");
  }
  if (!isPlainObject(config.merge)) throw new TypeError("merge must be an object");
  if (typeof config.merge.holdLabel !== "string" || !config.merge.holdLabel.trim() || config.merge.holdLabel !== config.merge.holdLabel.trim()) {
    throw new TypeError("merge.holdLabel must be a non-empty string without surrounding whitespace");
  }
  if (isPlainObject(config.codex)) {
    for (const key of ["model", "reviewModel"]) {
      const value = config.codex[key];
      if (key === "model" && value === null) continue;
      if (typeof value !== "string" || !value.trim()) throw new TypeError(`codex.${key} must be a non-empty string${key === "model" ? " or null" : ""}`);
    }
    if (!["low", "medium", "high"].includes(config.codex.reviewEffort)) throw new TypeError("codex.reviewEffort must be low, medium, or high");
    if (!["warn", "add"].includes(config.codex.pathsTests)) throw new TypeError("codex.pathsTests must be warn or add");
  }
  if (isPlainObject(config.codex) && (!Array.isArray(config.codex.envAllow)
    || !config.codex.envAllow.every((name) => typeof name === "string" && name.length > 0 && name === name.trim()))) {
    throw new TypeError("codex.envAllow must be an array of non-empty strings without surrounding whitespace");
  }
  if (Object.hasOwn(user, "post") && !isPlainObject(user.post)) throw new TypeError("post must be an object");
  if (typeof config.post.aiLabel !== "boolean") throw new TypeError("post.aiLabel must be a boolean");
  if (Object.hasOwn(user, "guard") && !isPlainObject(user.guard)) throw new TypeError("guard must be an object");
  if (!Array.isArray(config.guard.protectedPaths) || !config.guard.protectedPaths.every((glob) => typeof glob === "string" && glob.trim())) {
    throw new TypeError("guard.protectedPaths must be an array of non-empty strings");
  }
  if (!isPlainObject(config.ci)) throw new TypeError("ci must be an object");
  if (!Array.isArray(config.ci.requiredChecks) || !config.ci.requiredChecks.every((name) => typeof name === "string" && name.trim())) {
    throw new TypeError("ci.requiredChecks must be an array of non-empty strings");
  }
  if (!isPlainObject(config.featureSwitches)) throw new TypeError("featureSwitches must be an object");
  const switches = config.featureSwitches;
  if (typeof switches.file !== "string" || !switches.file.trim() || /[\\/]/.test(switches.file) || [".", ".."].includes(switches.file)) {
    throw new TypeError("featureSwitches.file must be a non-empty filename at the feature root");
  }
  if (!Array.isArray(switches.patterns) || !switches.patterns.every((pattern) => typeof pattern === "string")) {
    throw new TypeError("featureSwitches.patterns must be an array of strings");
  }
  for (const pattern of switches.patterns) {
    try {
      new RegExp(pattern);
    } catch {
      throw new TypeError(`featureSwitches.patterns contains an invalid regular expression: ${JSON.stringify(pattern)}`);
    }
  }
  if (!isPlainObject(config.milestones)) throw new TypeError("milestones must be an object");
  if (!Array.isArray(config.milestones.times) || !config.milestones.times.every((time) => typeof time === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))) {
    throw new TypeError("milestones.times must be an array of local HH:MM times");
  }
  if (!isPlainObject(config.integrate)) throw new TypeError("integrate must be an object");
  if (config.integrate.base !== undefined && (typeof config.integrate.base !== "string" || !config.integrate.base.trim())) {
    throw new TypeError("integrate.base must be a non-empty string");
  }
  const { ciEvery, push, branchPattern, review } = config.integrate;
  if (!Number.isInteger(ciEvery) || ciEvery < 1) throw new TypeError("integrate.ciEvery must be a positive integer");
  if (typeof push !== "boolean") throw new TypeError("integrate.push must be a boolean");
  if (typeof branchPattern !== "string") throw new TypeError("integrate.branchPattern must be a regular expression string");
  try {
    new RegExp(branchPattern);
  } catch {
    throw new TypeError("integrate.branchPattern must be a valid regular expression");
  }
  if (typeof review !== "boolean") throw new TypeError("integrate.review must be a boolean");
  if (!isPlainObject(config.ready) || !Array.isArray(config.ready.platforms) || config.ready.platforms.length === 0 ||
      config.ready.platforms.some((os) => !["linux", "windows", "darwin"].includes(os)) || new Set(config.ready.platforms).size !== config.ready.platforms.length) {
    throw new TypeError("ready.platforms must be a non-empty array of distinct linux, windows and darwin platforms");
  }
  if (typeof config.ready.enforce !== "boolean") throw new TypeError("ready.enforce must be a boolean");
  if (!isPlainObject(config.check)) throw new TypeError("check must be an object");
  const { related, sincePush, e2e, commands, base } = config.check;
  const command = (value) => typeof value === "string" && value.trim().length > 0;
  if (related !== null && !command(related)) throw new TypeError("check.related must be a non-empty string or null");
  if (sincePush !== null && !command(sincePush)) throw new TypeError("check.sincePush must be a non-empty string or null");
  if (e2e !== null && !command(e2e)) throw new TypeError("check.e2e must be a non-empty string or null");
  if (!Array.isArray(commands) || !commands.every(command)) throw new TypeError("check.commands must be an array of non-empty strings");
  if (!command(base)) throw new TypeError("check.base must be a non-empty string");
  if (!isPlainObject(config.tests)) throw new TypeError("tests must be an object");
  for (const key of ["maxNewCases", "maxExtraCases"]) {
    if (!Number.isInteger(config.tests[key]) || config.tests[key] < 0) throw new TypeError(`tests.${key} must be a nonnegative whole number`);
  }
  if (!Array.isArray(config.tests.command) || !config.tests.command.length || !config.tests.command.every(command)) {
    throw new TypeError("tests.command must be a non-empty array of non-empty strings");
  }
  config.root = root;
  explicitOrchestratorCompactAt.set(config,
    isPlainObject(user.budgets?.orchestrator) && Object.hasOwn(user.budgets.orchestrator, "compactAt"));
  return config;
}

/** The calls each git hook must make. With `conventional` off the hook has no required call, so `commit-msg` needs none. */
export function requiredHooks(config) {
  const required = config.hooks?.required ?? {};
  return config.commitMessage?.conventional === false ? { ...required, "commit-msg": [] } : required;
}

/** Thresholds live in their own registry so lint and docs cite one number. */
export function thresholds(config) {
  const file = path.join(config.root ?? process.cwd(), config.thresholds);
  if (!existsSync(file)) return {};
  return createRequire(import.meta.url)(file).gates ?? {};
}

/** The files that hold decision records: each ADR under `adr.root`, and the decision register. */
export function adrLog(config) {
  return [`${config.adr.root.replace(/\/+$/, "")}/**`, config.docs.decisions];
}

/**
 * Registry entries that say who may hold their number. `names` are identifier patterns, each a
 * regular expression matched against the whole identifier, case-insensitive. `readers` are paths.
 */
export function readerEntries(registry) {
  return Object.entries(registry)
    .filter(([, entry]) => entry.names?.length > 0 || entry.readers?.length > 0)
    .map(([key, entry]) => ({ key, names: entry.names ?? [], readers: entry.readers ?? [] }));
}

/** `ignores` and the worktree folder, so a repository's own list of ignores still skips each worktree. */
export function ignoresOf(config) {
  const dir = config.worktree?.dir;
  return dir ? [...config.ignores, `${dir.replace(/\/+$/, "")}/**`] : config.ignores;
}

export function enabled(map, id) {
  return map[id] !== false;
}
