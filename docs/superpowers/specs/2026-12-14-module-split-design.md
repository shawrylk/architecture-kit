# Module mode for the split pack: design

Status: draft, `2026-12-14`.

## Why, goals, and non-goals

`size-baseline.json` lists 11 files over the 800-line `limit` in `architecture-kit`. Three are source modules, and eight are `node:test` files.

| File | Lines | Kind |
|---|---|---|
| `packages/qc-harness/src/cli/check.mjs` | 1096 | Source module |
| `packages/qc-harness/src/gates/tenant-predicate.mjs` | 918 | Source module |
| `packages/qc-harness/src/config.mjs` | 855 | Source module |
| `packages/qc-harness/src/cli/codex-implement.test.mjs` | 2401 | Test file |
| `packages/qc-harness/src/vendor/split.test.mjs` | 1648 | Test file |
| `packages/qc-harness/src/cli/fleet-node.test.mjs` | 1555 | Test file |
| `packages/qc-harness/src/cli/merge-guard.test.mjs` | 1283 | Test file |
| `packages/qc-harness/src/eslint/rules.test.mjs` | 1135 | Test file |
| `packages/qc-harness/src/cli/comment-watch.test.mjs` | 972 | Test file |
| `packages/qc-harness/src/gates/tenant-predicate.test.mjs` | 899 | Test file |
| `packages/qc-harness/src/cli/commit-guard.test.mjs` | 809 | Test file |

The split pack in `packages/qc-harness/templates/vendor/split/` splits one TypeScript class into method objects. It cannot split a plain module with top-level functions, constants, and classes.

### Goals

1. Add `module` mode to the split pack for `.mjs`, `.js`, and `.ts` files.
2. Keep existing `class` mode working with no breaking change.
3. Prove each module split step with static checks `C0` to `C9`.
4. Prove the verifier with new planted defects and a second fixture.
5. Split `check.mjs`, `tenant-predicate.mjs`, and `config.mjs` below 800 lines.

### Non-goals

- Splitting `*.test.mjs` files in version one of `module` mode.
- CommonJS modules that use `require` or `module.exports`.
- Rewriting callers across the repository during a split step.
- Refactoring function bodies or changing runtime behaviour.

### How test files differ

Test files over 800 lines stay in scope for a later phase. They differ from source modules in three ways.

- `node:test` cases are top-level `test(...)` expression calls, not named declarations. `topLevel` in `lib.mjs` collects only named declarations, so it skips every `test(...)` call.
- Files like `codex-implement.test.mjs` wrap `test(...)` calls inside `for` loops, and run module-level `after(...)` hooks and `process.env` writes.
- `node --test` runs every `*.test.mjs` file as a separate suite. A moved helper file must not end in `.test.mjs`, or `node --test` runs it as a test file.

### Class-tied versus generic code in the split pack

Reading `lib.mjs`, `census.mjs`, `plan.mjs`, `step.mjs`, and `verify.mjs` shows a clear boundary between class logic and generic move logic.

| File | Class-tied parts | Generic parts |
|---|---|---|
| `lib.mjs` | `className`, `defineHelper`, `routeGlob`, `instanceName`, `commitMessages.rewrite` | `scanTokens`, `firstDiff`, `declName`, `topLevel`, `identifiersOf`, `closureOf`, `importTable`, `kebab`, `camel`, `git`, `headText`, `sourceSha256` |
| `census.mjs` | `openSource` class lookup, `routeFiles`, `countCalls`, `refusalOf`, `usesOf`, `schemaModules` | `identifierCounts`, `lineSpan`, `matchGlob` |
| `plan.mjs` | Option `T` and `R` buckets, object and type naming | `readLimit`, `partSuffix`, `sharedAmong`, `linesOf` structure |
| `step.mjs` | `rewrite` (step `R`), `defineStorageMethods` import, `ESLINT_LINE`, `spec.objects`, `spec.methods` | `moveToFile` (step `P`), `readPlan`, `nextSpecNumber`, `underTargetDir`, rollback, `sizeScript` call |
| `verify.mjs` | `DEFINE_CALL`, `glueOf`, `cutMembers`, `methodsObjectsIn`, `C1` object checks, `C5` class type check | `withBaseTree`, `runChecks`, `checkScope` (`C0`), `declarationHash`, `bindingKey` (`C4`), `C2` tokens, `C3` rest and imports |
| `define-methods.ts` | Entire file | None |

Three details in the current generic code also assume `.ts` files.

- `plan.mjs` hardcodes `.ts` on every new target path and shared helper path. `module` mode preserves the source file extension.
- `moveToFile` in `step.mjs` strips `.ts` from generated import specifiers. Node ESM requires keeping `.mjs` and `.js` extensions on relative imports.
- `declName` in `lib.mjs` reads only the first declarator of a `VariableStatement`. `module` mode must refuse multi-declarator statements or index every declarator name.

## Config (`split.config.json`)

A repository selects `module` mode with `"mode": "module"` in `split.config.json`. Omitting `mode` keeps `"class"` as the default.

### Decision: one `split.config.json` per repository

The kit uses one `split.config.json` at the repository root with a `targets` map, rather than one config file per target file.

- `manifest.json` marks `split.config.json` as `"repoOwned": true`, so `qc vendor split` tracks one path.
- Repository settings (`stepsDir`, `sizeScript`, `alsoAllowed`, `commitMessages`, `tsconfig`) appear in one place instead of repeating across three or more files.
- `verify.mjs` runs in CI with only `--base <ref>`. It reads `spec.file` from the added step spec and finds that target in `targets`.

Single-target repositories keep the flat top-level `file` object for backward compatibility. Multi-target repositories use `targets`, and `census`, `plan`, and `step` accept `--target <name>`.

```json
{
  "stepsDir": "split-steps",
  "sizeScript": "script/size-ratchet.mjs",
  "alsoAllowed": [],
  "tsconfig": null,
  "commitMessages": {
    "move": "split({target}): move {group} to {targetDir} ({spec})"
  },
  "targets": {
    "check": {
      "mode": "module",
      "file": "packages/qc-harness/src/cli/check.mjs",
      "targetDir": "packages/qc-harness/src/cli/check",
      "stop": []
    },
    "config": {
      "mode": "module",
      "file": "packages/qc-harness/src/config.mjs",
      "targetDir": "packages/qc-harness/src/config",
      "stop": []
    },
    "tenant-predicate": {
      "mode": "module",
      "file": "packages/qc-harness/src/gates/tenant-predicate.mjs",
      "targetDir": "packages/qc-harness/src/gates/tenant-predicate",
      "stop": []
    }
  }
}
```

`module` mode forbids `className`, `defineHelper`, `schemaModules`, `routeGlob`, and `commitMessages.rewrite`. The `tsconfig` key is `null` when the repository has no `tsconfig.json`, as in `architecture-kit`.

## Grouping for a module (decision point 1)

`split:census` scans every top-level declaration and records its name, line span, export status, top-level references, and refusal reason.

`module` mode refuses anonymous `export default` declarations, multi-declarator statements, and declarations whose closure hits a `stop` name.

`split:plan` offers two deterministic grouping options, `E` and `H`. Both options preserve the source file extension (`.mjs`, `.js`, or `.ts`).

### Option `E`: by exported name

Option `E` uses each exported top-level declaration as a seed.

1. For each export seed, compute `closureOf([seed], tops, [...stop, ...otherExports])`. Stopping at sibling exports keeps `load` separate from `defaults` in `config.mjs`.
2. Helpers reached by only one export move into `<targetDir>/<kebabGroup>.<ext>`.
3. Helpers reached by two or more export groups form connected components under `<targetDir>/shared/<kebabFirstDecl>.<ext>`.
4. If an export group exceeds `limit` and holds multiple exports, split it into parts `-a`, `-b` in source order.
5. If a single export closure exceeds `limit`, Option `E` refuses that group and points the human to Option `H`.

### Option `H`: by helper root

Option `H` keeps the exported functions in the original file and extracts non-exported top-level helpers.

1. Find every non-exported top-level declaration that no other non-exported declaration references. Call these declarations helper roots.
2. For each helper root, compute `closureOf([root], tops, [...stop, ...exportedNames])`.
3. Refuse any helper root whose closure hits an exported declaration or a `stop` name, because moving it causes an import cycle.
4. Helpers reached by two or more safe roots form connected components under `<targetDir>/shared/<kebabFirstDecl>.<ext>`.
5. Pack remaining root groups in source order up to `limit` into `<targetDir>/<sourceStem>-helpers.<ext>` (or `-a`, `-b` parts).

### Measured groups for `check.mjs`

`packages/qc-harness/src/cli/check.mjs` has 1096 lines, 55 `import` declarations (lines 4 to 73), and 52 top-level declarations (lines 75 to 1096).

| Part of `check.mjs` | Count | Line span | Notes |
|---|---|---|---|
| `import` statements | 55 | 70 lines (4 to 73) | Shrink as helpers move out |
| `runFullCheck` (export) | 1 | 50 lines (117 to 166) | Calls `nodeMajor`, `testSuite`, `checkGates`, `recordCleanLeg` |
| `runAffectedCheck` (export) | 1 | 14 lines (168 to 181) | Calls `checkGates`, `recordCleanLeg` |
| `runCheck` (export) | 1 | 379 lines (718 to 1096) | Calls 32 helpers directly and 44 transitively |
| Non-exported declarations | 49 | 537 lines total | 12 constants and arrows, 37 `function` declarations |

Fifteen files import `check.mjs` (`qc.mjs`, `index.mjs`, and 13 test files). Also, `packages/qc-harness/src/config.test.mjs` line 348 reads `cli/check.mjs` text for every key of `defaults.gates`.

Option `E` gives these groups for `check.mjs`.

| Option `E` group | Declarations | Lines | Shared or refused |
|---|---|---|---|
| `run-full-check` | `nodeMajor`, `testSuite`, `runFullCheck` | 60 | Shares `cleanHead`, `checkGates`, `recordCleanLeg` (12 lines) |
| `run-affected-check` | `runAffectedCheck` | 14 | Shares `cleanHead`, `checkGates`, `recordCleanLeg` (12 lines) |
| `shared/clean-head.mjs` | `cleanHead`, `checkGates`, `recordCleanLeg` | 12 | Refused if `runCheck` stays, because `checkGates` calls `runCheck` |
| `run-check` | `runCheck` and 44 exclusive helpers | 894 | Refused because 894 lines plus imports exceeds `limit` (800) |

Option `E` fails to shrink `check.mjs` below 800 lines. Moving only `runFullCheck` and `runAffectedCheck` saves 86 lines and leaves `check.mjs` at about 1010 lines.

Option `H` gives these groups for `check.mjs`.

| Option `H` group | Declarations | Lines | Notes |
|---|---|---|---|
| `check-helpers` | 25 safe helper roots and 14 exclusive dependencies | 491 | Includes `sqlAgreement` cluster (111 lines), `parityAgreement` (34), `agreements` (32), `contractIdempotency` (31), `treeOf` (29), `uiAgreement` (29), `collect` (25) |
| `shared/posix.mjs` | 10 shared primitives | 40 | `posix`, `join`, `read`, `SKIP`, `readEach`, `prunedBy`, `BUILD_OUTPUT`, `TEST_FILE`, `SOURCE_EXTENSION`, `parsedJson` |
| `(refused)` | `checkGates` | 6 | Calls `runCheck`, which stays in `check.mjs` |

Option `H` moves 49 declarations (531 lines) into `packages/qc-harness/src/cli/check/` and drops `check.mjs` to about 580 lines. `runCheck`, `runFullCheck`, and `runAffectedCheck` stay in `check.mjs`, so `config.test.mjs` line 348 and all 15 callers keep passing.

### Measured groups for `config.mjs` and `tenant-predicate.mjs`

Option `E` handles both remaining source files without needing Option `H`.

- `packages/qc-harness/src/config.mjs` (855 lines, 21 declarations, 19 exports): Option `E` produces 19 export groups and one 3-line shared helper `isPlainObject` (shared by `merge` and `load`). Moving `defaults` (572 lines) or the other 18 exports (209 lines) puts `config.mjs` well below 800 lines.
- `packages/qc-harness/src/gates/tenant-predicate.mjs` has 918 lines, 68 declarations, and 7 exports.
- Option `E` assigns all 44 graph helpers to `resolveHelpers` (498 lines), 13 helpers to `checkTenantPredicate` (181 lines), and `DEFAULT_TENANT_COLUMN` to `shared/`.

## Exports

When a step moves an exported declaration, the old source file keeps a named re-export pointing to the new file under `targetDir`.

```js
export { defaults } from "./config/defaults.mjs";
```

The step never rewrites callers across the repository. This choice gives three advantages.

1. Every step satisfies `C0` scope because only `config.file`, new `targetDir` files, `stepsDir`, and `size-baseline.json` change.
2. Package entrypoints (`packages/qc-harness/package.json` `exports`) and all 40+ callers keep working with zero edits.
3. Parallel split pull requests do not conflict on caller files.

Three checks prove that re-exports preserve the API.

- `C3` rest checks that each removed export has a matching `export { ... } from "..."` statement pointing into `targetDir`.
- `C5` shape uses `ts-morph` to check that the old module exports the same names and declaration kinds.
- `C7` cycles and `C8` tests check runtime resolution with no import cycle.

## Checks for module mode (`C0` to `C9`)

Step `P` in `module` mode skips Step `R` and makes one commit holding `config.file`, new `targetDir` files, the step spec, and `size-baseline.json`. The step spec drops `objects` and `methods` and records `movedTop` and `reexports`.

```json
{
  "mode": "module",
  "target": "config",
  "file": "packages/qc-harness/src/config.mjs",
  "option": "E",
  "group": "defaults",
  "movedTop": {
    "defaults": "packages/qc-harness/src/config/defaults.mjs"
  },
  "reexports": {
    "defaults": "packages/qc-harness/src/config/defaults.mjs"
  }
}
```

### How `C0` to `C9` map to `module` mode

| Check | Status in `module` mode | Rule and engine |
|---|---|---|
| `C0` scope | Unchanged | Only `config.file`, new files in `targetDir` named by the spec, the new spec in `stepsDir`, `size-baseline.json`, and `alsoAllowed` change. |
| `C1` member | Changed | Every name in `movedTop` existed at top level in the base file, sits once in its `targetDir` file, and is absent as a declaration in `config.file`. Target files hold only imports and `movedTop` units. |
| `C2` tokens | Unchanged | `ts` scanner tokens of each moved unit match before and after, allowing one added `export` keyword on a helper that was private. |
| `C3` rest | Changed | Drops `glueOf`, `cutMembers`, and `defineHelper`. Checks `config.file` tokens outside imports, `movedTop`, and `reexports`. Checks new imports and `reexports` point to `movedTop` homes. Checks dropped imports are unused. |
| `C4` binding | Unchanged (with `allowJs`) | Every identifier in each moved unit binds to the same declaration across the base and new trees. |
| `C5` shape | Changed | Compares `checker.getExportsOfModule` on `config.file`: same exported names, same resolved declaration kinds, and same type text when `tsconfig` enables types. |
| `C6` syntax and types | Mapped for `.mjs` | Runs `node --check` on every changed `.mjs` or `.js` file, plus `qc typecheck` when `tsconfig` is non-null. |
| `C7` cycles | Mapped for kit | Runs an import-graph cycle detector over changed local `.mjs`, `.js`, and `.ts` modules inside `verify.mjs` (or `dependency-cruiser` when configured). |
| `C8` tests | Mapped for kit | Runs `pnpm test` (`node src/eslint/rules.test.mjs && node --test "src/**/*.test.mjs" ../../evals/agents/run.test.mjs`) and `node packages/qc-harness/src/cli/qc.mjs check`. |
| `C9` size | Unchanged | Runs `node script/size-ratchet.mjs check --base origin/main` in CI. |

### `ts-morph` with `allowJs` for `C4` on `.mjs`

Testing `ts-morph` 28.0.0 on `check.mjs` with `{ allowJs: true, checkJs: false, moduleResolution: NodeNext }` proves that `allowJs` is enough for `C4` on `.mjs` files.

- Local variables, parameters, top-level declarations, and cross-file `.mjs` imports (`appendLeg` in `legs.mjs`, `runCheckCommands` in `check-commands.mjs`) resolve to exact file and line declarations.
- Untyped property accesses (`options.write`, `config.root`, and Node built-ins without `@types/node`) have no symbol (`none`) in both trees, so they compare equal.
- `C2` token matching catches any edit inside an untyped property name. `C4` catches any cross-file import rebinding, as defect `D19` proves.

## New planted defects and second fixture

Existing defects `D1` to `D15` in `packages/qc-harness/src/vendor/planted-defects.json` cover class mode. Module mode adds `D16` to `D24`, so the defect ratchet (`scripts/planted-defects-ratchet.mjs`) keeps all 24 ids.

| Id | Planted defect | Expected check |
|---|---|---|
| `D16` | Edit one operator token inside a moved private helper in `targetDir` | `C2` tokens |
| `D17` | Delete the `export { ... } from "..."` re-export line in the old source file | `C5` shape |
| `D18` | Add an unused or mismatched import in a new `targetDir` file | `C1` member |
| `D19` | Change a cross-file `.mjs` import in a moved file to a decoy file exporting the same name | `C4` binding |
| `D20` | Append a top-level side-effect statement to a new `targetDir` file | `C1` member |
| `D21` | Edit a remaining unmoved statement or drop a still-used import in the old source file | `C3` rest |
| `D22` | Re-export a moved name under an alias or wrong declaration kind in the old source file | `C5` shape |
| `D23` | Modify an unrelated caller file outside `C0` scope | `C0` scope |
| `D24` | Import a remaining export from the old source file inside a moved `targetDir` file | `C7` cycles |

### Second fixture (`module-app`)

Add `packages/qc-harness/src/vendor/fixtures/module-app/` as a plain ESM `.mjs` project with no `tsconfig.json`.

- `size-baseline.json` sets `limit` to 60 lines so plan splitting triggers on small groups.
- `split.config.json` sets `"mode": "module"`, `"tsconfig": null`, and `"targets"` for `src/worker.mjs` and `src/helpers.mjs`.
- `src/lib/math.mjs` and `src/lib/alt-math.mjs` both export `scale`, giving `D19` a real cross-file `.mjs` rebinding target.
- `src/worker.mjs` (about 120 lines) exports three functions, calls exclusive and shared private helpers, and leaves one `stop` helper.
- `src/caller.mjs` imports all three exports from `./worker.mjs` to test re-export preservation at runtime.

## Phases and go/no-go conditions

All phases run inside `architecture-kit`.

| Phase | Content | Go if |
|---|---|---|
| P1 | Add `module` mode to `packages/qc-harness/templates/vendor/split/`, add `fixtures/module-app/`, add `D16` to `D24`, add `module-split.test.mjs`, and release the next kit version. | `pnpm test`, `qc check`, and `planted-defects-ratchet.mjs` pass, `D1` to `D24` fail as expected, and `module-app` passes `C0` to `C7`. |
| P2 | Vendor `split` at root in `architecture-kit`, create `split.config.json`, update `kit:drift` to check `size` and `split`, ignore `.split/`, and wire `split:verify` in `.github/workflows/ci.yml`. | CI `gates` job passes with `no new step spec` and `kit:drift` passes. |
| P3 | Split `packages/qc-harness/src/cli/check.mjs` (1096 lines) using Option `H` as the first real step. | `split:verify`, `node --check`, `C7` cycles, `qc check`, `size:check`, and `pnpm test` pass, and `check.mjs` drops below 800 lines. |
| P4 | Split `packages/qc-harness/src/gates/tenant-predicate.mjs` (918 lines) and `packages/qc-harness/src/config.mjs` (855 lines) using Option `E`, one pull request per step. | All checks pass, and all three source `.mjs` files drop out of `size-baseline.json`. |
| P5 | Design and implement test-block splitting for the eight baselined `*.test.mjs` files, then split them below 800 lines. | A follow-up spec defines `test(...)` call checks, and each test file passes `size:check` and `pnpm test`. |

## Risks and open questions

### Risks

| Risk | Effect | Response |
|---|---|---|
| `config.test.mjs` reads `cli/check.mjs` raw text for gate names | Moving `runCheck` breaks that test | Option `H` keeps `runCheck` in `check.mjs` and moves its private helpers |
| Re-exports or helper moves create import cycles | Runtime initialization error in ESM | Stop closures at exports, refuse `checkGates`-style edges, and enforce `C7` cycles |
| Untyped `.mjs` property accesses return no symbol in `C4` | `C4` misses a renamed property key | `C2` token comparison catches any changed token inside moved units |
| Adding module-mode tests to `split.test.mjs` grows a 1648-line file | Fails `size:check` | Put new module-mode tests in a new file `packages/qc-harness/src/vendor/module-split.test.mjs` |
| `kit:drift` in CI pins a released npm version | P2 waits for P1 release | Release the P1 kit version to npm before running P2 |

### Decisions on the open questions

These answers close the open questions of the draft (2026-12-14).

1. Option `H` packs the safe helper roots into parts. Each part stays at or under `limit`, and `plan.mjs` names the parts with its `partSuffix` rule.
2. Version one refuses every `export default` form. The refusal names the declaration and the reason.
3. `verify.mjs` runs `C6` (`node --check` on each new and changed file) and `C7` (an ESM import-cycle check) itself. It does not need `dependency-cruiser`.
