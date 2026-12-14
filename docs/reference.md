# Reference

Every command, hook, gate, and key of the kit. The [README](../README.md) covers the core that every
repository gets.

The reference architecture: vertical slices over a thin shared kernel. Tenant isolation at three independent levels. Guards for
create, update and offline replay that are deliberately three different mechanisms. Every rule ships
beside the check that enforces it — and every check ships a case that must fail.

## Package and plugins

| | Install | Holds |
|---|---|---|
| Plugin `architecture` | `claude plugin install` | core Codex work, fleet control, reviews and four hooks |
| Plugin `architecture-extras` | optional `claude plugin install` | all other skills, agents, commands and hooks |
| Package `architecture-harness` | `pnpm add -D` | gates, lint rules, the `qc` CLI, doc templates |

Core hooks use the code shipped with core. Extras hooks use the installed npm package.
Each hook keeps its own scope and opt-in settings. Kit skills apply in repositories with a `qc.config.json`.
The core skill `grilling-requirements` applies in every repository. Its question checklist and pattern catalog are in `skills/grilling-requirements/reference.md`.
The six global skills in extras apply in every repository when extras is enabled: `applying-engineering-standards`, `navigating-source-code`,
`registering-work`, `reviewing-before-merge`, `writing-decision-final-specs`, and `writing-plain-english`.
The extras plugin holds these global rules in `plugins/architecture-extras/CLAUDE.md`.

## Install

This repository is public, so both halves install from it directly — no token, no fork.

**The Claude Code plugin** (agent hooks, skills, slash commands):

```bash
claude plugin marketplace add shawrylk/architecture-kit
claude plugin install architecture@architecture-kit
```

The core plugin has no plugin dependency. The marketplace still offers `ai-chat-assistant` as a separate install.

Core includes agents `codex`, `sdd-reviewer` and `sdd-branch-reviewer`, skills `codex`, `grilling-requirements` and `lane-lead`, and command `fleet`.
Its hooks are `comment-watch` on UserPromptSubmit and PostToolUse, `merge-guard` on PreToolUse, PostToolUse and PostToolUseFailure,
`context-watch` on UserPromptSubmit and PostToolUse, and `bash-command-guard` on PreToolUse. Core has no Stop hook.
On a Codex usage limit (exit 2), stop new starts and tell the owner.

Extras is off by default. It holds agents `sdd-implementer` and `sdd-planner`; commands `adopt`, `check` and `feature`;
and skills `architecture`, `enforcement`, `applying-engineering-standards`, `navigating-source-code`, `registering-work`,
`reviewing-before-merge`, `security`, `swarm`, `writing-decision-final-specs` and `writing-plain-english`.
It also holds all other hooks. Install the npm package in each project before you enable extras:

```bash
pnpm add -D architecture-harness --save-exact
claude plugin install architecture-extras@architecture-kit
```

Extras hooks use that installed package. Their launcher and shell scripts are inside the extras install tree.
The npm package keeps every CLI verb. The file `packages/qc-harness/src/gates/plain-language.mjs` keeps its path.

The `sdd-*` subagent types and the `codex` skill follow the `subagent-driven-development` skill of the
`superpowers` plugin. Install it if you use them:

```bash
claude plugin install superpowers@claude-plugins-official
```

**The npm package** (gates, lint rules, and the `qc` CLI):

```bash
pnpm add -D architecture-harness --save-exact
```

`npx architecture-harness <command>` runs the kit in a folder that does not install it.

The exact version and the lockfile keep the installed package fixed until you update it.
Continue with [Tutorial](#tutorial) to set up your repository.

### Tools from GitHub

`qc stack`, `qc screens` and `qc throwaway-db` run from pinned GitHub commits on first use.
The CLI installs them through npm; the first run needs access to GitHub. The pins live in
`packages/qc-harness/src/cli/tools.mjs`. Commands and flags stay the same, including
`npx qc throwaway-db -- <command>`.

| Command | Tool repository |
|---|---|
| `qc stack` | [qc-stack](https://github.com/shawrylk/qc-stack) |
| `qc screens` | [qc-screens](https://github.com/shawrylk/qc-screens) |
| `qc throwaway-db` | [qc-throwaway-db](https://github.com/shawrylk/qc-throwaway-db) |

`qc stack` installs the pinned `qc-screens` package alongside `qc-stack` for stack authentication.

### Vendor a check into a repository

Vendoring copies a check from the kit into a repository that does not install the kit.
An edit to a vendored file fails `kit:drift`, because `--check` proves the copy is byte-equal to the kit. A change to the `kit:drift` script itself shows in the diff.

```bash
qc vendor <pack...> [--check]
```

Without `--check`, the command writes each file of the pack to its target path in the current folder.
Each written file starts with a stamp line, then a line feed, then the template bytes:

```text
// Vendored from architecture-harness <version> (<template path>). Do not edit. Check with: pnpm kit:drift
```

The command refuses to overwrite a file at a target path that has no stamp. It exits 1 and names the path.

With `--check`, the command compares each file of the named packs and of each pack that the repository already has with the template of this kit version. It exits 1 when a file differs or is missing.
It also exits 1 when two stamps carry different versions, and prints `qc vendor: version mismatch` with each path and its version.

One kit version holds for all packs. `qc vendor <pack>` also vendors again each pack that the repository already has, at the same version.

A manifest entry that sets `"repoOwned": true` is not written and not checked. The repository owns that file, for example `split.config.json`. An entry whose target ends in `.json` must set it, because a `//` stamp makes JSON invalid.

On Windows checkouts with `core.autocrlf`, vendored files need `script/*.mjs -text` in `.gitattributes`. Without it, Git changes the line endings and `--check` reports drift.

Exit codes: 0 pass, 1 drift or refusal, 2 bad input (no pack, unknown pack, manifest error).

A repository pins the version in one script. For example:

```json
"kit:drift": "pnpm dlx --package=architecture-harness@0.35.0 qc vendor --check size"
```

#### The `split` pack

The `split` pack gives a repository four commands and one helper that split one large file in safe steps. Each step moves code and nothing else. Each tool is a vendored script, so the repository needs no kit install. The scripts import `ts-morph` from the repository. Pin `ts-morph` to `28.0.0` in the repository.

```bash
qc vendor split
```

The command writes these files:

- `script/split/lib.mjs`, `census.mjs`, `plan.mjs`, `step.mjs`, `verify.mjs` and `verify-module.mjs`.

Class mode also needs the `split-class` pack. It writes `server/storage/define-methods.ts`, the helper that class mode calls. Module mode does not need it.

```bash
qc vendor split split-class
```

It does not write `split.config.json`. The repository owns that file.

The pack supports two modes: `class` (the default) and `module`. Class mode splits one TypeScript class into method objects. Module mode splits a `.mjs`, `.js` or `.ts` module by top-level declaration and keeps named re-exports in the old file.

The four commands and the helper:

| Command or helper | What it does |
|---|---|
| `node script/split/census.mjs [--target <name>]` | Reads the configured file. In class mode, records each method, its tables, its `this` members, its helpers and any refusal. In module mode, records each top-level declaration, its export status, its helpers and any refusal. Refuses every `export default` form and multi-declarator statements. Writes `.split/split-census.json`. |
| `node script/split/plan.mjs [--target <name>]` | Reads the census. Class mode offers option T (by table) and option R (by route). Module mode offers option E (by exported name) and option H (by helper root). Shows the size of each group and each refusal. Writes `.split/split-plan.json`. Changes no source file. |
| `node script/split/step.mjs <option> <group> [--target <name>] [--issue <n>] --base <ref>` | Moves one group. Class mode makes two commits (R then P). Module mode makes one commit (P only), keeps named re-exports in the old file, and preserves `.mjs` and `.js` extensions on imports and re-exports. Updates `size-baseline.json`. |
| `node script/split/verify.mjs --base <ref>` | Checks the branch against the merge base. Class mode runs checks C0 to C5, C8 and the lockfile check. Module mode runs checks C0 to C8 (including C6 `node --check` and C7 import cycles) and the lockfile check. Exit 0 means pass. Exit 1 means a check failed, and each failure names its witness. |
| `define-methods.ts` | Not a command. Exports `defineStorageMethods(target, methods)`. Class mode uses it to attach each function to the class prototype. |

`verify.mjs` also reads the folder `stepsDir`:

- No new step spec: it prints that no step is new, and exits 0.
- One new step spec: it runs the checks. It needs `SPLIT_FULL_TESTS=1`, and it needs the same `pnpm-lock.yaml` at the merge base and at `HEAD`.
- Two or more new step specs, or a changed or deleted spec: it fails and names each path.

The file `split.config.json` sits at the root of the repository. The repository writes it by hand. `qc vendor` does not write it, and `--check` does not compare it. Single-target repositories put target fields at the top level. Multi-target repositories put a `targets` map at the top level, and pass `--target <name>` to `census.mjs`, `plan.mjs` and `step.mjs`.

| Key | Meaning |
|---|---|
| `mode` | `"class"` (default) or `"module"`. |
| `targets` | Optional map from target name to `{ mode, file, targetDir, stop }`. |
| `file` | The file to split (top level when `targets` is absent, or per target). |
| `className` | Class mode only. The class in that file. |
| `stop` | Names that a moved closure must not reach. A closure that reaches one is not offered. |
| `targetDir` | The folder for the new files. |
| `defineHelper` | Class mode only. The path of the vendored `define-methods.ts`. |
| `schemaModules` | Class mode only. The import paths of the schema. |
| `routeGlob` | Class mode only. The route files that the census reads. |
| `tsconfig` | Path to `tsconfig.json`, or `null` when the repository has no `tsconfig.json`. |
| `stepsDir` | The folder for the step specs. |
| `sizeScript` | The vendored size ratchet. Step P runs its `baseline` command. |
| `alsoAllowed` | More files that check C0 allows in a step. |
| `commitMessages` | Class mode needs `rewrite` and `move`. Module mode needs `move` only, and supports `{target}`, `{targetDir}`, `{group}`, `{spec}` and `{issue}`. |

A step pull request needs the label `full-ci`. The label makes CI run the full test suite, and not only the tests that relate to the change. The CI step sets `SPLIT_FULL_TESTS` to `1` when the pull request has the label, and to `0` when it does not. Without the label, `verify.mjs` fails with the witness `a step needs the full test suite`.

The kit has its own rule for the planted defects that prove these checks. The list `packages/qc-harness/src/vendor/planted-defects.json` can only grow. The CI step `node scripts/planted-defects-ratchet.mjs --base <ref>` fails when an id of the merge base is missing at `HEAD`.

## Tutorial

### 1. Set up a repository

```bash
pnpm add -D architecture-harness --save-exact
npx qc init            # config, an empty decision register, git hooks, CI
npx qc init --full     # also the reference architecture docs, their decisions, and the PR policy
npx qc install-hooks   # binds .githooks/pre-commit, commit-msg and pre-push
```

`qc init` writes `qc.config.json`, `docs/decisions.md` with an empty table, `.githooks/pre-commit`,
`.githooks/commit-msg`, `.githooks/pre-push`, and `.github/workflows/ci.yml`. It skips a file that
exists. `featureRoots` lists each `features` folder that init finds, and an empty list turns the
feature gates off. It adds `spec:check` and `prepare` to `package.json`, and `.worktree/` to `.gitignore`.

`qc init --full` also writes the reference architecture: `quality-thresholds.json`, `.jscpd.json`, the
docs (architecture, enforcement, guards, performance, pagination, glossary, ui) with their decisions,
`.github/workflows/pr-policy.yml`, and the Vale style.

`qc init` skips a workflow you already have. If you copied `ci.yml` before the kit set
`fetch-depth: 0` on its checkout step, add it: the threshold ratchet needs the merge base, and a
depth-1 clone has none, so the ratchet skips in CI.

### 2. Make it yours

- **`docs/decisions.md`** — delete what does not apply, add what you have already decided. Ids are
  stable: never renumber, because every citation points at a number.
- After `--full`, **`docs/glossary.md`** and the per-surface table in **`docs/performance.md`** — replace entirely.
- **`qc.config.json`** — point it at your layout where it differs. `npx qc config` prints what is in
  force after defaults merge.

Turn off, under `gates` and `rules`, whatever this repository genuinely lacks — workers, an edge
service, a contract directory. Do not weaken a gate that applies.

### 3. Scaffold a feature

```bash
npx qc feature orders          # bounded vertical slices
npx qc feature orders --flat   # the flat pipeline anatomy, for a single-operation feature
```

Never hand-build the folder. The generator is what makes a wrong anatomy impossible. An empty block
or slice is a review finding, so fill each file or delete the ones the feature does not need.

The files cite `docs/architecture.md`, so `qc feature` needs `qc init --full` first. It adds its root
to `featureRoots` when the root is missing there.

### 4. Check

```bash
npx qc check                 # every structural gate
npx qc check <file>...       # the fast per-file path a post-edit hook takes
npx qc check --files-from -  # the same path, with NUL-separated files on stdin; no length limit
npx qc check --since-push
```

`--since-push` runs `check.sincePush` (else `check.related`) with the files changed since the last push plus the staged files.
It falls back to the merge base with `check.base` and prints a warning when the branch has no upstream.

With files given, the check reads only the features that hold them, once each, and reports every
problem before it exits 1. It also runs the per-file English rules on exactly those files.

```bash
npx qc typecheck             # the typecheck script of package.json, else tsc --noEmit
```

`qc typecheck` runs the `typecheck` script when `package.json` has one. Else it runs the installed
`tsc`: `--noEmit`, or `-b` for a tsconfig with project references. It prints a note and exits 0 when
the repository has neither.

The `pre-commit` hook sends the staged files to `qc check --files-from -` on stdin, so a commit of any size
stays under the command-line limit of `npx.cmd` on Windows (8191 characters). `--files-from <path>` reads a file.
An empty list checks nothing.

Every gate reads one file list: `git ls-files --cached --others --exclude-standard`, minus
`ignores`. A path git ignores, such as `.gitnexus/`, is invisible to every gate and to
`qc decisions`. Outside a git work tree, the check walks the tree instead.

`qc check --affected --base origin/main` runs the gates and the configured `check.related` command.
Without `check.related`, it selects sibling tests and tests that import each changed harness module, including transitive imports.
The graph reads `.js`, `.mjs`, `.cjs`, `.jsx`, `.ts`, `.mts`, `.cts`, and `.tsx` sources and tests.
It scans text for static imports, re-exports, bare imports, literal `import()` calls, and literal `require()` calls using only built-ins.
It scans both the original text and a version with block and line comments replaced by spaces, using the union of their import matches.
The comment strip attempts to preserve literals and allows whitespace between tokens; the original scan retains imports when regexes or nested templates confuse the strip.
Non-literal loader arguments and bare package specifiers in either scan make dependency coverage uncertain; matches inside comments or strings can add tests.
It also selects every test whose text contains a changed file's base name (for example, `gate.mjs`), covering process and URL loads.
Every affected selection includes all `packages/qc-harness/src/gates/*.test.mjs` files because they can scan the whole tree without importing changed modules.
Runtime paths built without that literal base name can escape selection; spawning a process alone does not force the full suite.
Imports missed by both text scans are also an accepted selection limit; this scan is not a JavaScript lexer.
Full nightly runs provide the safety net for those cases.
Uncertain dependency coverage, a deletion, missing base, shared config change, or uncovered file falls back to the repository test script.
The base defaults to `check.base`. This mode accepts no file list, `--full`, `--os`, or `--since-push`.
A passing affected run records the same host leg as a full run, only for a clean, unchanged head.
Readiness still requires exact-head evidence and every configured platform when the diff has platform risk.

CI runs affected checks on Ubuntu for pull requests and main pushes; Windows also runs when the platform-risk scan finds a hit.
Main pushes compare with the event's previous commit; a missing or all-zero commit runs the full suite.
Nightly runs at 02:00 UTC, preview dispatches and merge queues keep the full suite and their platform legs.
Main or nightly failures open one `ci-red` and `priority` issue per failing SHA with its run URL;
only that trusted reporting job receives issue-write permission.

| Command | Result |
|---|---|
| `qc platform-risk [--base <ref>]` | Scan added code and file metadata against `origin/main` by default; print up to ten `file:line reason` hits, then `risky=true` or `risky=false`; append the boolean to `GITHUB_OUTPUT` when set; exit 0 for either result and 1 on error |

### Record platform legs

`qc check --full` runs the gates, the configured check commands, and the whole test suite from the repository's test script.
A passing run records `{ type: "leg", os, head, source: "local" }` in the shared workflow ledger.
The worktree must stay clean, and the head must stay the same throughout the run.

On Windows, `qc check --full --os linux` runs the same check in Docker with the worktree mounted.
The image uses the Node major from `package.json` under `engines.node`.
The runner tests a temporary copy with Linux dependencies, so nested test fixtures receive their own Git context.
When Docker is unavailable, the command uses WSL, which must supply that Node major and the package manager.
A failed command records no passing leg.

### Preview CI for the head

`qc ci-preview --os both` dispatches `ci.yml` on the head's branch with the workflow input `os=both`.
You can select `linux` or `windows` instead.
The command waits for the dispatched run and records each successful platform with `source: "preview"`.
Platform job names must contain `linux`, `ubuntu`, or `windows`.
Every job for a platform must pass before that platform earns a leg.
A reservation prevents a second preview for the same head and platform, including after a failed dispatch.
The workflow must accept `workflow_dispatch` with the `os` input.

### Check platform readiness

The pull request guard is off by default. Set `ready.enforce` to `true` to turn it on.
When it is on, `gh pr create` needs `--draft`, and `gh pr ready` needs passing platform legs for the head.
`ready.platforms` defaults to `["linux"]`; this repository sets `["linux", "windows"]`.
`qc ready-check` checks passing legs for the current head against the added lines of `git diff <check.base>...HEAD`.
One passing leg suffices when the diff has no platform risk.
A risk requires every platform in `ready.platforms` to pass.
The scanner flags fixed ports, hard-coded path separators, path case changes, CRLF, symlinks, renames, `EPERM`, and `process.platform`.
The command exits 1 and prints missing platforms plus at most three `file:line` hits in at most four lines.
A pass prints nothing.
`readyProblems(root, head)` exports the same decision for callers.

### pr-guard

The Bash `PreToolUse` trigger applies in checkouts with `qc.config.json` and guards only the `origin` repository.
Keep one draft pull request for each issue.
Subagents push sub-branches; the controller runs `qc integrate`.
The trigger refuses `gh pr create` from a subagent or without `--draft`.
It reads issue numbers from `<type>/<n>-` branches and `Refs #<n>` or `Fixes #<n>` in the body.
It refuses creation when an open pull request names the same issue or `gh` cannot list open pull requests.

Run `qc ready-check` before `gh pr ready`.
The trigger checks the pull request head with `readyProblems(root, head)`.
A refusal names missing legs, commands for each leg, and at most three risk hits within two lines.
Use `qc ci-preview --os linux` or `qc ci-preview --os windows` for the required legs.
`gh pr ready --undo` passes.

Both workflows skip draft pull requests and start checks on `ready_for_review`.
Push checks run only on `main`; superseded runs cancel except in a merge queue.
`workflow_dispatch` accepts `os` as `linux`, `windows`, or `both` to select the matrix legs.
The template runs Linux on pull requests.

### Run the affected e2e specs before a push

Set `check.e2e` in `qc.config.json` to your repository's command for the affected end-to-end (e2e) specs:

```json
{
  "check": {
    "e2e": "node script/e2e-affected.mjs --project=chromium --project=firefox"
  }
}
```

`qc e2e` appends the committed and staged files changed against the merge base with `check.base` as arguments.
Your repository's command picks the specs and names the browsers, for example both `--project=chromium` and `--project=firefox`.
The kit ships no Playwright logic.

Run the command on a throwaway database before a push:

```bash
npx qc gate-slot -- npx qc throwaway-db -- npx qc e2e
```

The wrapper creates a database on a free port and removes it when the command exits.
`qc e2e` runs only when asked; `qc check` and the pre-push hook never run it.
The default `check.e2e: null` skips the command, and an empty file list also skips it.
When the merge base is unavailable, the command runs without file arguments.

### Shared user configuration

The root `user-config/` folder holds the shared Claude status line, Claude settings, and Codex settings.
The plugin includes this folder. The npm package stages the same files during `prepack`.

```bash
npx qc user-config check
npx qc user-config apply --dry-run
npx qc user-config apply
npx qc user-config capture --dry-run
npx qc user-config capture
```

Run `apply` yourself after installing the release. It merges shared keys and copies the status line.
Each changed file gets a `<file>.bak-<yyyymmdd-hhmmss>` backup before the write.
The command prints each changed key. Matching files keep their contents and modification times.
`--dry-run` prints changes without writing files or backups.

`check` exits with `0` when settings match, `1` for drift, and `2` for a configuration or usage error.
`apply` and `capture` exit with `0` on success and `2` on error.
`capture` updates the kit files from your machine and backs up changed kit files.
Review the captured diff before committing it.

Claude shares `cleanupPeriodDays`, `syncClaudeAiPlugins`, `env`, `permissions`, `autoMode`, `model`, `skillOverrides`, `statusLine`, `enabledPlugins`, `extraKnownMarketplaces`, `effortLevel`, and `modelSettings`.
It also shares `awaySummaryEnabled`, `autoUpdatesChannel`, `tui`, `skipWorkflowUsageWarning`, `theme`, `autoCompactEnabled`, `autoContinueAtUsageLimit`, `agentPushNotifEnabled`, and `skipAutoPermissionPrompt`.
Only `CLAUDE_CODE_DISABLE_MOUSE` and `CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP` are shared under `env`.
`defaultMode`, `allow`, and `deny` are shared under `permissions`; shared allow and deny rules extend your local lists.
`autoMode` shares `environment`, `allow`, `soft_deny`, and `hard_deny`. Its rule lists keep machine order, then append new kit entries.
Environment lines with matching bold labels replace machine lines in place. New labels append; other machine labels stay.
Unlabeled lines appear once. Organization lines stay on each machine when the kit lacks their labels.
Capture copies every environment line. Remove private lines before you commit captured settings.
The shared rules deny `Read` of `.env`, `.env.local`, `.env.*.local`, `.env.production`, `*.pem`, `*.key`, `id_rsa*`, and `id_ed25519*` beneath the working directory.
They also deny `Read` of every file in `~/.ssh`.
`.env.example` stays readable. Shell reads still need the operating system sandbox.
The `statusLine.command` stays `node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/statusline.js"`.
The status line needs a Nerd Font for its powerline glyphs.
The first segment names the machine: its hostname in capitals, up to the first dot, in a color picked from the hostname. `QC_STATUSLINE_HOST=0` turns the segment off.
The context segment reads `autoCompactWindow` from the user, project and local settings, and turns red at 80% of that window.
The CI segment follows the git segment. For a named branch with a remote, it shows the checks of the open pull request: `CI 12/14 ok, 1 run, 1 fail`, `CI green` or `CI red, 2 fail`.
When the repository has online self-hosted runners and `gh` can list them, the segment adds `runners <n> busy, <n> idle`. That list needs admin access to the repository.
A render reads only the cache file `qc/statusline-ci.json` in the git common directory. A detached child asks `gh` at most once per 60 seconds, so a render never waits for the network.
The segment shows nothing without an open pull request, when `gh` fails, or when the cache is older than ten minutes. The cache holds counts only. `QC_STATUSLINE_CI=0` turns the segment off.
A machine with the `agy` quota cache gets an `agy` segment on the third line. A checkout with fleet peers gets a fourth line with one segment per node and its job counts.
The fleet segment shows the configured fleet name after git, with `leader` for a live leader or `off` when no live node runs in the checkout.
From the same fleet state directory, `pairing.json` adds `join? <id> <code>` for the newest pending request when the fleet has a secret (plus `+<n>` for other pending requests), or `joining <leaderId> <code>` for the newest pending offer without a secret; entries older than ten minutes and bad or missing files add nothing.
With valid fleet settings, one `git rev-parse` call decides whether the directory is inside a work tree and resolves the common directory with a 500 ms timeout, honoring symlinks, `GIT_DIR`, and `GIT_WORK_TREE`. The common directory retains embedded newlines in checkout paths. The mark is independent of `git status`; a lookup error or a directory outside a work tree, including inside `.git`, leaves the name without a mark.

Codex shares `approval_policy`, `default_permissions`, `model`, `model_reasoning_effort`, `model_auto_compact_token_limit`, `model_post_turn_compact_threshold_percent`, and `service_tier`.
It also shares `enabled` in each listed `[plugins."<name>"]` table.
Register remote Codex marketplaces separately before enabling their plugins.
Codex leaves `notify`, `[desktop]`, marketplace definitions, and other local tables alone.
Capture excludes plugins from local marketplaces.

An omitted shared key keeps its machine value.
Claude plugin and marketplace maps merge by entry. Codex plugin tables merge by field.
Other Claude values replace their listed key. The TOML editor preserves unrelated lines and comments.
Claude capture includes remote Git and GitHub marketplaces and excludes directory marketplaces and their plugins.

The defaults use `os.homedir()`, `CLAUDE_CONFIG_DIR`, and `CODEX_HOME` on Windows and POSIX systems.
Use `--kit-dir`, `--claude-dir`, or `--codex-dir` to select another folder.
The command reads only the settings files and the status line.
It refuses `.claude.json`, `.credentials.json`, and `auth.json`, including symbolic links to those filenames.

### Set up a new machine

Run `npx qc setup` to prepare your user files.
The command writes only user files and preserves unrelated settings.
Run `qc user-config apply` separately to merge the shared settings and copy the status line.

| Step | Change |
| --- | --- |
| Claude settings | Set `autoCompactEnabled` to `true` in `~/.claude/settings.json`. |
| Claude budget | Set `modelSettings.<id>.autoCompactWindow` from `budgets.orchestrator.compactAt` for each selected model. |
| Codex budget | Set `model_auto_compact_token_limit` in `~/.codex/config.toml` from `budgets.codex.compactAt`. |
| Personal skills | Check only the six `GLOBAL_SKILLS`. Remove a folder only when its enabled plugin supplies identical text and the folder holds only `SKILL.md`. |

The command preserves `~/.claude/CLAUDE.md`.
It uses `CLAUDE_CONFIG_DIR` and `CODEX_HOME` when you set them.
Each changed existing file gets a `<file>.bak-<yyyymmdd-hhmmss>` backup.
The command sets mode `0600` after each write, including existing files, where the operating system supports file permissions.
A rerun preserves matching files, keeps their modification times, and creates no backups.

| Flag | Behavior |
| --- | --- |
| `--dry-run` | Print `Would change` lines and leave every file and skill folder untouched. |
| `--config <file>` | Read budgets from this file. Warn on stderr and skip budgets when the file is absent. |
| `--model <id>` | Select a Claude model for its compaction window. Repeat the flag to select more models. |

```bash
npx qc setup --dry-run
npx qc setup --config ./qc.config.json --model claude-opus-5-5
```

The command validates budgets, settings, and core markers before it writes files.
An absent default `./qc.config.json` skips budgets without a warning.
Other personal skill folders stay outside the setup checks.
Changed personal copies stay in place and appear as steps for you.
Each `Change <file>: <key>` line names a change.
The command prints `Setup matches.` when every file and skill folder matches.

The log ends with `Steps for a person:` and one `  - <step>` line for each required action.
These actions cover missing tools, GitHub authentication, Codex login, AWS SSO configuration, and personal skills that need attention.
An orchestrator budget without `--model` adds a step to select the Claude model.
The command checks Node, pnpm, the GitHub CLI, and Codex.
It leaves authentication and tool installation to you.

The command exits with `0` on success, including a dry run or pending steps for a person.
It exits with `2` on a configuration or usage error.

### 5. Lint

Replace your eslint config with the preset, so rules and thresholds are imported, never restated:

```js
import { preset } from "architecture-harness/preset";
import tseslint from "@typescript-eslint/eslint-plugin";
import tsparser from "@typescript-eslint/parser";
import boundaries from "eslint-plugin-boundaries";
import sonarjs from "eslint-plugin-sonarjs";

export default preset({
  plugins: { tseslint, boundaries, sonarjs },
  languageOptions: { parser: tsparser, ecmaVersion: 2023, sourceType: "module" },
});
```

```bash
npx qc lint                  # the lines changed since the merge base with check.base, untracked files included
npx qc lint --staged         # the lines the index changes
npx qc lint --base <ref>     # the lines changed since the merge base with <ref>
npx qc lint <file>...        # the changed lines of these files only
```

`qc lint` runs the ESLint of the repository and reports only a problem on a changed line. A problem
that the repository already had never blocks a change, so a repository adopts the preset without a
cleanup first. Without a merge base, the diff starts at `HEAD`. Without ESLint, `qc lint` prints a
note and exits 0.

### 6. Hold an agent to the same rules

Install `architecture-extras` per [Install](#install) above to use the edit and Stop hooks. Core does not run these checks.

A fast per-file pass runs after every edit: `qc lint` and `qc check` on the edited file. At the end
of a turn, the stop gate runs `qc typecheck`, `qc lint` on the changed lines, and `qc check`. A red
result blocks the stop. A stop on a checkout unchanged since the last green pass skips the gate. If the
next stop shows the same failure, the gate ends the turn with a note that names it. A changed failure
blocks again. A drift of the kit setup, from `qc doctor` or `hook-drift`, is a note and never blocks. Add
your own step to that full pass with `QC_STOP_EXTRA` in `.claude/settings.json`:

```json
{ "env": { "QC_STOP_EXTRA": "node scripts/headless-e2e.mjs" } }
```

A consuming repository keeps no hook scripts of its own.

### 7. Two git hooks, not one

`pre-commit` is the fast tier: `qc lint --staged`, `qc typecheck`, and each touched feature's own
structure. `pre-push` is the full pass — every repository-wide gate (citations, the tenant
predicate, route agreement, sagas) — once per push instead of once per commit. A human and an agent
both go through the same two hooks; neither can commit past the fast tier or push past the full one.

A repository that keeps its own git hooks sets `hooks.required` to `null`. `qc doctor` and `qc check`
then print `OK  hooks        off: hooks.required is null`. An empty object does not switch the rule
off, because the config merge keeps the default calls. The config floor still needs a `hooks.<name>`
exemption for each shipped hook.

While `commitMessage.conventional` is on, the default `hooks.required` also requires a `commit-msg`
hook that calls `qc commit-msg`. Setting `conventional` to `false` drops that requirement. The
conventional rules are commitlint's. Without commitlint in the repository, they skip, and the hook
prints the install command. A
repository upgrading from an earlier kit copies `templates/githooks/commit-msg` into its hooks
folder, or sets `conventional` to `false`.

### Commit guard

`qc commit-guard` checks the staged diff before the pre-commit hook filters source files.
It refuses added secret-shaped lines and added lines that start with `<<<<<<< ` or `>>>>>>> `.
Removed lines and unchanged context pass. A line containing `qc-allow-secret` exempts that line from secret detection.
The exemption leaves the conflict marker rule in force.
The guard catches secrets that a cooperating child commits by mistake.
A hostile child with full access can bypass it through global Git configuration or a new branch push with `--no-verify`.

The secret patterns derive from pr-autopilot's `commitguard.py` at commit `d937f83`.
They cover AWS keys, GitHub tokens and personal access tokens, private key headers, Anthropic keys, Slack tokens, and npm tokens.
The AWS secret rule requires a literal value of 40 base64 characters; workflow secret references pass.
It accepts prefixed names such as `TF_VAR_aws_secret_access_key` and `PROD_AWS_SECRET_ACCESS_KEY`.
Whitespace can separate the name and value, including the `aws configure set` form.
An operator separator contains one to three characters from `:`, `=`, `?`, `+`, `!`, `<`, `>`, and `-`, with optional whitespace.
This covers `:=`, `?=`, `+=`, `<-`, and compact assignments such as `aws_secret_access_key:=<value>`.
Quotes around names and values also match.
The separator pattern stays linear in time.
Findings name the file, added line number, and rule without printing the secret.
Every guard diff uses fixed `a/` and `b/` prefixes and disables external diff drivers.

With `QC_ROLE=implementer`, the guard also refuses changes to `guard.protectedPaths`.
The defaults are `.github/workflows/**`, `.husky/**`, `.githooks/**`, `qc.config.json`, and `.claude/settings*.json`.
This path rule covers additions, edits, deletions, renames, and binary files. Other roles still receive secret and conflict checks.
Set `guard.protectedPaths` in `qc.config.json` to replace the default globs.

A brief can permit specific protected paths:

```text
Protected: .github/workflows/**, .husky/pre-commit
```

`qc codex-implement` passes these comma-separated globs to the hook through `QC_PROTECTED_ALLOW`.
These exceptions permit path changes; added secrets and conflict markers still fail.
After each child run, the runner checks every new commit against the policy captured before the child starts.
Before each run, it records the run branch, every ref tip, and the effective origin URL from `git ls-remote --get-url origin`.
After the run, it scans only `HEAD`, `refs/heads/<run branch>`, and `refs/remotes/origin/<run branch>`.
Other worktrees and fetched branches outside the run stay outside this scan.
The recorded tips exclude existing history, and `git ls-remote <recorded URL> refs/heads/<base>` supplies the remote base tip.
Each base read runs without `-C` in a fresh folder under the system temp folder and removes that folder afterwards.
The worktree's repository config stays outside the base read.
Relative local origin paths resolve against the worktree root; absolute paths, URLs, and scp-style addresses stay unchanged.
The guard accepts only the line whose refname equals `refs/heads/<base>` exactly.
After the run, it compares the effective origin URL with the recorded URL, including any `insteadOf` rewrite.
If the URL changes or no URL was recorded, the base exclusion uses only the `origin/<base>` tip recorded before the run.
Every `ls-remote` call has a 30-second timeout and sets `GIT_TERMINAL_PROMPT=0` and `GCM_INTERACTIVE=never`.
A timeout or failure also uses the recorded tip; the deadline ends the Git transport process tree.
The scan deduplicates revisions and exclusions, then passes them to `git rev-list --stdin`.
The configured base is `worktree.base`, which defaults to `origin/main`.
Merge commits use `--diff-merges=remerge` with Git 2.36 or later, and `--cc` with older Git.
The process reads the Git version once; ordinary commits use neither merge option.
During a staged merge, the hook checks only paths and added lines that differ from every parent.
The pre-push hook guards every pushed ref through `qc commit-guard --push <local oid> <remote oid>` with the same role rules.
A new remote ref checks its history outside the base; a deleted ref has no commits to check.
Push mode reads the current origin URL and the remote base tip; a failed read uses the local `origin/<base>` tip.
An intermediate commit fails even if a later commit removes the finding.
The hook and runner return exit `4`, "guard refused", and name each finding.
The runner checks commits before accepting a completion marker or handling a usage limit.
Drop or rewrite refused commits before another run; rotate any secret that reached a remote.

### 8. Hold a swarm to its own scope

When one work order runs several agents against the same working directory, declare its exclusive
paths once, in a gitignored manifest:

```json
// .claude/work-order.local.json
{ "paths": ["frontend/src/platform/**", ".github/workflows/**"], "branch": "platform/rewrite" }
```

A `PreToolUse` hook then refuses any Write or Edit outside those globs, for every agent sharing that
directory — not just the one told to stay in scope. The optional `branch` field covers a different
failure: the shared directory's checked-out branch changing between one command and the next. The
edit-time hook only warns about it; the installed `pre-commit` hook is what actually refuses the
commit, since a branch violation is a fact about the commit, not about any one edit. Delete the
file, or narrow it, as the next work order starts. Absent the file, or absent `branch` within it,
nothing is restricted — the same opt-in rule every hook here follows.

This covers one working directory shared by several agents. An agent given its own git worktree
needs nothing further — it already cannot reach another work order's files.

A shell write does not reach the edit guard, so a `PostToolUse` hook on Bash and PowerShell runs
`git status` in each checkout the command named (its directory, `cd <dir>`, `Set-Location <dir>`,
`git -C <dir>`, or a `--work-tree` or `GIT_WORK_TREE` directory, which `checkout` and `restore` write to). It names a `--git-dir` or `GIT_DIR` with no work tree as unresolved. It reports each changed path outside the declared paths, and each change on a
protected branch that git does not ignore. It warns and never reverts. A command that only reads
skips the check. For PowerShell, only known read verbs (`Get-*`, `Test-Path`, `Select-String`,
`Format-*`, and so on) and git reads skip it. An unknown command or a script block never does.

A generated file changes only through its generator. A `PreToolUse` hook denies a Write, Edit, or
MultiEdit of a path that matches `generated.globs` in `qc.config.json`, and names
`generated.command` when it is set. The default glob is `["**/*.generated.*"]`. The glob `**/`
needs a folder, so a generated file at the top level needs its own glob. The hook also denies an
Edit whose `old_string` touches a `<!-- generated: ... -->` … `<!-- /generated -->` region of a
Markdown file, such as the rule-to-check table in `enforcement.md`.

A `PreToolUse` hook on Bash refuses a command that skips the gates: `git commit`, `git push`,
`git merge`, `git rebase` or `git am` with `--no-verify`, and `git commit -n`. It also refuses a change
of `core.hooksPath` through `git -c`, `git --config-env`, `git config`, `GIT_CONFIG_PARAMETERS` or
`GIT_CONFIG_KEY_<n>`. It also refuses a hand run of a hook script, such as
`node .../work-order-guard.mjs`, because a hand run writes a lease that blocks later edits. A command
that runs `node --test` or vitest can run a hook script.

The guard reads the command and never runs it, so it cannot see through a variable, a decoded string, a
config file that `GIT_CONFIG_GLOBAL` names, or a deleted hook file. For example,
`f=--no-verify; git commit $f` passes it. Two checks catch what it
misses: `qc doctor` in the stop gate reports a changed or missing git hook, and CI runs the gates again.

A subagent does not count its own tool calls, so a `PreToolUse` hook can count them for it.
`swarm.toolCallBudget` in `qc.config.json` sets the budget, and the budget is off by default. At 70% of the
budget, the agent gets a reminder to commit, push, and plan the hand-off, and again every 10 calls.
At the budget, only the hand-off runs: Read, read-only and `git add`, `commit`, and `push` commands,
and a Write to a path under `/handoffs/`. The hand-off note goes in a `handoffs/` folder beside the
report file, outside every checkout, with lines `Brief:`, `Worktree:`, `Branch:`, and `Head:`, and
sections `## Done`, `## Left`, and `## Next step`. The report names it on a line
`HANDOFF: <note path>`. The main session is never counted.

The same hook reads each subagent's context from its transcript: the tokens its latest request sent,
against its first. It never refuses a call. It checks once every `every` calls, and each level of note
fires once. At `summarizeRatio` times the first call, the note says that new output adds to every
later call. At `handoffRatio` times, an agent of a `handoffTypes` type with `minCallsLeft` calls of
work left gets the hand-off steps, and again after every `repeatEvery` calls. The work left runs to an
`Estimate: <n>` line of the dispatch prompt, or to the budget. When an agent hands back at `summarizeRatio` times or more, its report gains a `CONTEXT:`
line, so the controller can weigh a resume against a fresh agent. `"context": false` in the `swarm`
section turns the signal off. When the hook finds no transcript for an agent, it adds one note that the context signal is off for that agent.

| Key | Default | Meaning |
|---|---|---|
| `every` | `5` | check once every this many calls |
| `summarizeRatio` | `3` | the ratio for the note that keeps new output small |
| `handoffRatio` | `5` | the ratio for the hand-off note |
| `minCallsLeft` | `15` | the calls of work the hand-off note needs left |
| `repeatEvery` | `20` | the hand-off note repeats after this many calls |
| `handoffTypes` | `["sdd-implementer", "architecture-extras:sdd-implementer", "general-purpose"]` | the types that get the hand-off note |

Give each agent its own worktree under `.worktree/` in the main checkout (QC-015):

```bash
npx qc worktree add fix-login fix/login          # fetch, add .worktree/fix-login from origin/main, install, print the path
npx qc worktree remove fix-login                 # refuse a dirty tree; delete it, then the branch once safe
```

`add` makes git ignore the folder. When no rule ignores it, `add` writes `.worktree/` to
`info/exclude` in the git common dir, so `git status` in the main checkout stays clean. `qc init`
adds `.worktree/` to `.gitignore`. The file list of `qc check`, the eslint preset, and the jscpd
template skip the folder too.

`remove` deletes the branch when one of these holds:

- `--from` holds the branch.
- Its upstream holds every commit.
- A merged pull request has the branch as its head at its local tip, from `gh pr list --head`. A squash merge counts.

When such a pull request exists, `remove` also deletes the branch on `origin` while it is still at that tip. A
missing or failing `gh` proves nothing. `remove` looks in `.worktree/<name>` first, then at
`../<name>` beside the main checkout. It deletes the folder through Node, so a path past 260
characters on Windows does not stop it. Run it from the main checkout, because Windows cannot
delete the current folder of a shell. Both commands are idempotent.

`remove` exits `5` when the operator pause exists or cannot be read.
The pause blocks the whole removal, including the local worktree and branch cleanup.

Two hooks hold an agent to the folder. Each is on wherever `qc.config.json` is:

| Hook | What it refuses |
|---|---|
| `PreToolUse` on `Bash` and `PowerShell` | a `git worktree add` whose path is not one folder directly under `.worktree/` of the main checkout. It resolves the path from the working directory, each `cd`, `Set-Location`, and `git -C`, and skips the options before the path. The reason names `npx qc worktree add <name> <branch>` |
| `PreToolUse` on `Bash` and `PowerShell` | a `git worktree add` whose command text holds `GIT_DIR`, `GIT_COMMON_DIR`, `GIT_WORK_TREE`, `core.worktree`, or `core.bare` anywhere, in any segment and any order: `export`, `env`, `set`, `$env:`, or `git -c`. Git then reads the repository from a path the guard cannot resolve. Run `git worktree add` from inside the target repository, with `-C`, `cd`, or `Set-Location` |
| `PreToolUse` on `Bash` and `PowerShell` | a `git worktree add` after a `-C`, `cd`, or `Set-Location` path that holds an unexpanded variable (`$K`, `${K}`, `$env:K`, `%K%`, a command substitution, or a PowerShell subexpression such as `Set-Location (Join-Path ...)`). The guard cannot know the repository, so write the path literally. A repository with no `qc.config.json` stays unguarded |
| `Stop` | nothing. It adds a note at the end of a turn while a pull request this session merged leaves a worktree on its head branch, a local branch with that name, or that branch on `origin`. The note names `npx qc worktree remove <name>`, `git branch -D <branch>`, or `git push origin --delete <branch>`. A head that `protectedBranches` or `branches.allow` names is skipped. The note names one set of leftovers once |

The stop check reads the merge record that the merge guard of section 11 writes. With
`swarm.dispatch` off, the merge guard still writes the record and judges nothing.

| Key | Default | Meaning |
|---|---|---|
| `install` | `null` | the command `add` runs in each new worktree. `null` picks it from the lockfile: `pnpm install --frozen-lockfile`, `yarn install --frozen-lockfile`, `npm ci`, or `npm install` |
| `base` | `"origin/main"` | the default `--from`: the ref a branch starts at, and the ref `remove` checks a merge against |
| `dir` | `".worktree"` | the folder in the main checkout that holds each worktree |
| `enforce` | `true` | `false` turns off both hooks and the merge record of a repository with `swarm.dispatch` off |

The keys go under `worktree`.

Known limits:

- A test run inside `.worktree/<name>/` can resolve a missing dependency from the `node_modules` of the main checkout. The run then hides the gap, and CI in a clean checkout finds it.
- An `--auto` merge that has not merged when the command returns gets no settled record while `swarm.dispatch` is off, so the stop check does not see it.
- The command guard reads the command text, with the same wrappers and the same blind spots as the merge guard.
- The command guard sees only `Bash` and `PowerShell` calls. A worktree that another tool makes, such as `EnterWorktree` or an `Agent` call with `isolation: "worktree"`, passes it. When such a worktree holds the head of a merged pull request, the stop check names it with `git worktree remove <path>`.

### 9. Hold an orchestrator to the subagent workflow

The plugin ships four subagent types for `superpowers:subagent-driven-development`, and one watcher for a Codex job:

| Type | Model | Effort | Tools | Role |
|---|---|---|---|---|
| `architecture-extras:sdd-planner` | `inherit` | `high` | `Read`, `Grep`, `Glob`, `Bash`, `PowerShell`, `Skill`, `Edit`, `Write` | writes one plan and edits nothing else |
| `architecture-extras:sdd-implementer` | `inherit` | `high` | `Read`, `Grep`, `Glob`, `Bash`, `PowerShell`, `Skill`, `Edit`, `Write` | implements one task from a brief file, and writes a report file |
| `architecture:sdd-reviewer` | `inherit` | `high` | `Read`, `Grep`, `Glob`, `Bash`, `PowerShell` | reviews one task, read-only |
| `architecture:sdd-branch-reviewer` | `inherit` | `high` | `Read`, `Grep`, `Glob`, `Bash`, `PowerShell` | reviews the whole branch before merge, read-only |
| `architecture:codex` | `haiku` | none | `Bash` | requires the description prefix `Codex <model> · `; starts one `qc codex-implement` job and waits in bounded steps |

The watcher is not a role: it writes no code and reads no source. Dispatch it with `model: haiku` (or `sonnet`); the guard accepts both for `architecture:codex`. Its description starts with `Codex <model> · `, where `<model>` names the Codex model. Its wait step polls the wrapper file with `until grep -q`, because `tail -f | grep -m1` holds the pipe open and makes every step last the full timeout.

Every role says `model: inherit` and `effort: high`, so a subagent runs on the model family of
the session that dispatches it. The dispatch guard picks each role's models from the runtime:

| Runtime | Signal | Planner and branch reviewer | Implementer and task reviewer | Other types |
|---|---|---|---|---|
| `claude` | `CLAUDECODE=1` or `CLAUDE_PROJECT_DIR` | `opus` | `sonnet` | `sonnet`, `haiku` |
| `codex` | any `CODEX_` variable | `gpt-6.1-sol` | `gpt-6.1-sol` | `gpt-6.1-sol` |

Claude Code sets `CLAUDECODE` in its shells, and a hook process gets `CLAUDE_PROJECT_DIR`.
`QC_RUNTIME=claude` or `QC_RUNTIME=codex` overrides the signal. Under Claude Code, the guard
refuses a role dispatch with no model, so a role never inherits the orchestrator's Opus by
accident. Under Codex, a role dispatch with no model inherits the session's GPT model. With no
signal, the runtime is unknown: a dispatch that names a model is refused unless the repository lists
that type, or `*`, in `models`. The branch reviewer judges cross-task interactions, security, and data migrations against
the plan and the spec, over the whole branch's diff.

Each type lists its tools in a `tools:` allow-list. A subagent then starts without the tool schemas
that no type uses: `Artifact`, the web tools, `Monitor`, `SendMessage`, the worktree tools, and every
MCP tool of every connector. A repository's explore tools reach the agents through the shell, as
section 10 says. None of the four has the `Agent` tool. The two reviewers have no edit tools but keep
the shell for `git`, so their prompts hold them read-only. The planner writes and edits only its plan.
The reviewer types carry no `Skill` tool, because it brings the whole skill listing, so a review
brief states the criteria it needs.

Claude Code drops a listed tool that the session lacks, such as `PowerShell` on Linux, and launches
the agent with the rest. In auto mode it adds `SubagentHandback` to each type, listed or not. Each
type loads the CLAUDE.md files and the project rules, so a repository's own rules reach every
implementer and reviewer.

A prose rule is lost in a long session or a compaction, so hooks hold the orchestrator to the
workflow. A `swarm.dispatch` section in `qc.config.json` turns them on. An empty section takes every
default:

```json
{ "swarm": { "dispatch": {} } }
```

A repository without the section keeps the checkpoint check described below; the other dispatch checks stay off.

Every repository with `qc.config.json` requires a main-session checkpoint before an `Agent` dispatch, regardless of `swarm.dispatch`.
The file lives at `<git common dir>/qc/checkpoints/<session_id>.md`, so linked worktrees share the path for one session.
`SessionStart` prints its absolute path.
Use `## Goal` for the user's words and `## Rules` for the user's standing constraints.
Use `## Tasks` for each open item's state and `## Next` for the next action.
The file permits at most 60 non-blank lines.
The dispatch guard refuses a missing, unreadable, malformed, or stale checkpoint before it claims an implementer slot.
The refusal names the path, the problem, and all four headings in at most four lines.
If the checkpoint path cannot resolve, the guard names "the session checkpoint" and still refuses dispatch.
`checkpoint.maxAgeMinutes` defaults to `30`; `0` disables only the age check.
The age comes from the file's modification time.
Agents in one assistant message use the first dispatch time for the age check when the transcript identifies the message.
Each dispatch still checks the file's presence and shape.

On `compact` or `resume`, the checkpoint hook loads the file as the source of truth for open work.
The checkpoint is keyed by the session id; `--fork-session` starts a new id with no checkpoint.
After the header line, it prints at most 60 lines, within 4,000 characters in total. On truncation, it prints at most 58 lines and a note that names both caps.
It drops blank lines before applying the line cap.
A missing file prints its path and the rule to write it; a read error prints a note.
The hook always allows the session to start.

A `PreToolUse` hook on the `Agent` tool refuses four kinds of dispatch, and each refusal names its
fix:

- A dispatch that names no `model` and no type in `allowedTypes`. An omitted type is
  `general-purpose`. A fork ignores `model`, so a fork passes only when `fork` is in `allowedTypes`.
  The hook cannot see `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`: when it is `1`, Claude Code ignores every
  `model`, in the call and in each definition.
- A dispatch that names a `model` outside its type's families in `models`, or `*`'s families for a
  type with no entry. The refusal names the type, the model, and the allowed families. A model
  string carrying none of `models`' known families is refused the same way. A fork keeps the rule
  above instead, since it ignores `model`.
- A prompt longer than `maxPromptChars`. The brief goes in a file, and the prompt names its path.
- A dispatch of a type in `implementerTypes` while `implementerSlots` of them run in the session. The default is three.

The hook judges the dispatches of the main session only. A subagent's dispatch follows that
subagent's own definition, which is often another plugin's. The hook keeps `implementerSlots` fixed slot files per session under the OS temp folder, `slot-0.claim`
and up. A claim tries each slot in order with an exclusive create and takes the first one it makes, so
no group of dispatches in one parallel block passes the limit. Each file holds its holder's id. The
`Agent` call does not know the new agent's id, so a dispatch holds its own `tool_use_id`. A
`SubagentStart` of an implementer type rewrites one waiting slot to the new agent's id, so a dispatch
and its start count once. A `SubagentStop` removes the slot that holds its own agent's id. A stop
that finds none removes one waiting slot, as the single slot did. A `SubagentStart` with no waiting
slot takes a free one, so an implementer resumed through `SendMessage` holds one too, and it never
takes a slot over the limit. A slot with no stop expires after `slotMinutes`. A dispatch that passes
the hook can still be denied later, and then no stop comes. So the refusal names a slot file to
delete. At a limit of 1 it names the claim's time and file. Above 1 it also names each holder and the
limit.

By default, up to three implementers run at once. Each needs disjoint paths and its own worktree;
each extra implementer needs more than 4 GB of free memory. Set `implementerSlots: 1` for one at a time.

A `SessionStart` hook adds one short note at each start, resume, clear, compaction, and fork. The note
names the workflow, the four types, each role's models for the session's runtime, and the configured implementer limit, and makes Codex the first choice through `qc codex-implement`. With `implementerSlots` above 1, the note states the parallel rule directly, including the worktree, disjoint-path, and memory requirements. With `implementerSlots: 1`, it keeps the one-at-a-time rule. With `QC_ROLE=implementer` in the environment, the note is the worker note instead, as the next section says.

Load `architecture:codex` before the first implementer dispatch; the skill covers the brief, the runner, the results, CI, the review, and the merge.

| Key | Default | Meaning |
|---|---|---|
| `allowedTypes` | the four types, bare and with their core or extras plugin prefix | the types that may omit `model` |
| `implementerTypes` | `["sdd-implementer", "architecture-extras:sdd-implementer"]` | the types that share the slots |
| `maxPromptChars` | `12000` | the longest prompt, in characters |
| `slotMinutes` | `60` | when a slot with no stop expires |
| `implementerSlots` | `3` | how many implementers run at once in a session; a positive whole number |
| `models` | the runtime's table above | the model families each type's named `model` may carry |

`gpt-6.1-sol` is an exact model id; other GPT model ids are refused.

The bare names cover a copy of the agents in `~/.claude/agents`. A list replaces its default and
does not extend it. To allow `Explore` with no model, list it beside the eight default names.

`models` merges key by key with the runtime's default, so a repository can override one type
without repeating the rest. An override applies under every runtime. GPT model ids match exactly, case-insensitive. A Claude family matches a bare
alias (`sonnet`) or a full model id (`claude-sonnet-...`), case-insensitive, so a new release under an
existing Claude family needs no kit change.

A dispatch of an allowed type that names a full Claude model id, such as `claude-sonnet-5`, gets a note:
requests to different models share no prompt cache, so it pays the type's shared first-call prefix
again. The note never refuses the dispatch. Naming a bare family, such as `sonnet` or `gpt-6.1-sol`, adds no cache note.

#### Measure a session's tokens

`qc tokens` reads the transcripts Claude Code keeps for one session and prints, per agent type, the
tokens read and written, the cache hit rate, the average and largest context per call, and the
median first call. It counts a request once, though Claude Code writes one line per content block.
It needs no hook and no config.

```bash
npx qc tokens                         # the newest session of this folder
npx qc tokens --session <id> --json   # one session, as JSON, for a before-and-after comparison
```

The `1h` column prices the same requests at the one-hour cache lifetime. A negative value means
`subagentPromptCacheTtl: "1h"` in your settings would have cost less. The plugin's agents set no
`experimental.cacheTtl`: in the measured sessions the one-hour lifetime cost more for all four types,
and a frontmatter value would outrank `ENABLE_PROMPT_CACHING_1H`. The rates are API list prices.

One `collapse:` summary line lists each agent's first request below 20% cache reads after three consecutive warm requests.
A warm request reads at least 20% of its prompt from cache.
The prompt includes fresh input, cache reads, and cache writes.
The line names the request id, call number, and `model change` when the model changes.
A gap beyond the observed cache lifetime adds `cache expiry`: five minutes by default, or one hour after a one-hour write.
Absent evidence gives `likely=unknown`.

One `hook:` summary line lists each hook's observed calls, total, average, and maximum duration in milliseconds.
The reader uses explicit `attachment.durationMs` with `hookName` and `hookEvent`, including cancelled hooks.
It ignores session durations and estimates no missing timings.
Each diagnostic prints only when data exists; JSON includes `collapses` and `hooks` only when their data exists.

#### Evaluate skill activation

The manual agent eval includes `skill-activation`, which asks for a cart guide with and without the kit.
Its grader requires an assistant `Skill` call naming `architecture-extras:writing-plain-english` in the run transcript.
Text that mentions the skill earns no activation credit.
The `noop` and `reference` controls prove failure and success with synthetic transcripts.
The package test script runs the offline grader tests in CI; the eval itself never runs in CI.
Fixture setup uses an empty local hook folder before its initial commit, then binds the agent hooks.
A failed fixture commit stops the run. Agent runs record refused commit exit codes; reference runs discard the commit exit code.
An agent refusal records `hookCommit.passed: false`.
See [Agent eval](../evals/agents/README.md) for the commands and result fields.

#### Split issues across PCs

Fleet uses a local file and a shared node list to assign free issues, with no server or GitHub writes.
See [Fleet setup and takeover](fleet.md) for three PCs, file paths, size limits and dead-PC recovery.

| Command | Result |
|---|---|
| `qc fleet init --self <id> --nodes <id:weight:size,...> [--force]` | Create local fleet settings; refuse replacement without `--force` |
| `qc fleet next [--repo <o/r>] [--all]` | Print this PC's oldest five free issue numbers, or all; exit 3 when empty |
| `qc fleet status [--repo <o/r>]` | Show each node's weight, maxSize, active state and free issues, then taken and unassigned counts; at most 15 lines |

`--repo` defaults to origin. `QC_FLEET_FILE` overrides the local settings path; a missing file turns fleet off.
Keep `nodes` identical on every PC and change only `self`. Set a dead node's `active` to false on all PCs to redistribute its work.

#### Share the machine between agents

Several agents on one machine can each start a heavy run at once and stall it. Wrap each heavy
command in `npx qc gate-slot -- <command>`: the local check, a test run of more than one file, a
browser test, a live database test, a commit, and a push. At most `QC_GATE_SLOTS` (3 by default)
such commands run at once. Each claim records its process id, so a claim whose process is gone is
freed on the next claim. `npx qc gate-slot --status` lists the holders.

`npx qc throwaway-db -- <command>` runs [qc-throwaway-db](https://github.com/shawrylk/qc-throwaway-db)
on a database of its own: a postgres container
on a free port, never 5432, removed with its data volume once the command exits. `throwawayDb.env` in `qc.config.json`
names each variable the command reads, such as `{ "DATABASE_URL": "{url}" }`. `--database <name>`
overrides `throwawayDb.database` for one run. The command gets each word after `--` unchanged. On
Windows, `cmd.exe` cannot pass a word with a line break, so put a multi-line script in a file and run the file.

`npx qc retry-failed --report <json> --rerun "<command>" -- <command>` reruns only the failed test
files once when a run fails under load. It reads the Jest or Vitest JSON report the run wrote, and
reruns nothing when the failure is no test failure or more than five files failed.

#### Sync a branch with its base

```bash
npx qc branch sync <worktree> [--base <ref>] [--no-push]
```

The command resolves the worktree path against the repository root and follows five steps:

1. It checks for a clean tree, an attached and unprotected branch, and a completed merge.
2. It fetches `origin` and merges the base, leaving source conflicts for you to resolve.
3. It renumbers the branch's migrations after the base's last migration and rewrites references.
4. It commits the merge, runs `generated.command`, and commits generated changes, with a gate slot for each heavy command.
5. It pushes the branch through a gate slot with a Git argument vector; the branch name never enters a shell.

`--base <ref>` overrides `worktree.base`, which defaults to `origin/main`.
`--no-push` completes the sync and skips the push.
The pause check reads from the repository root before changes and again before the push.
A missing worktree or a folder outside Git reports the normal input error with exit `1`.
A target whose Git common directory differs from the repository root's common directory reports an input error with exit `1`.
A branch with no local commits ahead of its upstream skips generation and the push when it already contains the base.
When the base is merged, a branch ahead of its upstream, or without one, runs the generator and pushes on a rerun.
A source conflict leaves the merge in progress and skips the push.
Resolve the conflict, renumber the migrations, commit, and rerun `qc branch sync` to finish generation and the push.
The command resolves generated conflicts only when `generated.command` exists; otherwise, it stops and lists the files for you.

| Exit code | Meaning |
| --- | --- |
| `0` | The sync succeeds, or the branch already contains the base. |
| `1` | The command refuses the sync, finds a source conflict, or encounters a failure. |
| `2` | The arguments are invalid; the command prints its usage. |
| `5` | The kit is paused, or the command cannot read the operator pause. |

The command returns the gate slot's exit code when the push fails.

#### Context budgets

Three limits apply together. Each measures a different part of an agent's work.

| Setting | Measure | Action |
|---|---|---|
| `swarm.toolCallBudget` | tool calls per subagent | reminds at 70%, then permits only the handoff at the limit; off by default |
| `swarm.context` | latest request context divided by first request context | gives ratio reminders and handoff advice when enough calls remain |
| `budgets` | context tokens per request, by role | reminds, compacts, or restricts work at the role's token limits |

`budgets` in `qc.config.json` sets token limits for each role.
`compactAt` triggers compaction, `remindAt` triggers a reminder, and `handoffAt` triggers a handoff.
`toolOutputTokens` caps one Codex tool output.

| Role | Default budget |
|---|---|
| `orchestrator` | `{ "compactAt": 200000 }` |
| `implementer` | `{ "remindAt": 110000, "handoffAt": 150000 }` |
| `reviewer` | `{ "remindAt": 80000, "handoffAt": 120000 }` |
| `codex` | `{ "compactAt": null, "toolOutputTokens": 4000 }` |

With `swarm.dispatch` on, the budget guard applies the orchestrator, implementer, and reviewer budgets.
`qc codex-implement` reads `budgets.codex` for its launch overrides.
Set a role to `null` to turn its budget off.
Each number must be a positive whole number, and `remindAt` must be smaller than `handoffAt`.
An unknown key inside a role is an error that names the key.
A null `budgets.codex.compactAt` uses `codex.compactTokens`, whose default is `300000`.

At `budgets.orchestrator.compactAt`, the orchestrator gets a note to run `/compact` at the next green step.
The note asks it to keep the plan path, open pull request numbers, branches, heads, and ledger path in the summary.

The implementer and both reviewer types get one reminder at their role's `remindAt`.
At `handoffAt`, only calls that finish the handoff can run.
The implementer writes a handoff note and reports its path on a `HANDOFF:` line.
The reviewer puts the full review in its final report.
If files remain, it opens with `VERDICT: CHANGES_REQUIRED <sha>` and adds an `UNREVIEWED:` line that lists them.
The report gate refuses `APPROVED` when `UNREVIEWED:` lists files.
The controller sends a fresh reviewer with `Scope:` for those files.
The partial reviewer's scope needs a new `APPROVED` review on the head before merge.

`qc budget report` reads the agent ledger and reports the median and 90th percentile of context at the end of each task.
It also reports the share of tasks whose `peakContext` reaches `handoffAt`.
Context counts input tokens, cache reads, and cache creation; it excludes output tokens.
The report lists the implementer before the reviewer and omits roles whose budgets are `null`.
The cost roles `reviewer` and `branch-reviewer` both count as `reviewer`.
The latest cost record replaces older records from a resumed agent.
The report skips and counts cost records without `endContext`.
Each cost record stores the task's `Estimate:` value, or `null` when the task has no estimate.
Estimate accuracy rows show the median ratio of actual tool calls to positive estimates, separately for each cost role.
They use the latest record per agent and include records without context figures.
After five measured tasks in one role, a median above `1.5` advises raising `maxTaskCalls`; a median below `0.5` advises lowering it.
Fewer tasks and ratios from `0.5` through `1.5` produce no estimate advice.
An invalid budget prints one error line and exits with code `1`.
The orchestrator and Codex leave no cost record, so the report says so in one line.

| Report result | Advice |
|---|---|
| More than 10% of tasks reach `handoffAt` | raise `handoffAt` |
| Otherwise, the 90th percentile ends under half of `handoffAt` | lower `handoffAt` |
| Neither condition holds | keep `handoffAt` |

#### Pause branch changes and merges

Run `qc pause --reason "inspect the batch"` to set an operator pause.
The reason defaults to `operator pause` when you omit `--reason`.
The command confirms: "The kit is paused. Run `qc resume` to lift the pause."
The command writes `qc/pause` in the Git common folder, so every linked worktree shares the pause.
Run `qc pause --status` to print the state and reason. Run `qc resume` to remove the pause.
A branch hold tells the agent to wait for the operator to run `qc resume --branch <branch>`.
Both commands work even when `qc.config.json` contains invalid configuration.

The pause blocks `qc codex-implement`, `qc integrate`, `qc branch sync`, `qc worktree remove`, and merges through the merge guard.
Every refusal tells the agent to wait for the operator to run `qc resume`.
When the pause can be read, the refusal also names its reason.
`qc integrate` returns exit `5` when the pause blocks integration.
`qc branch sync` exits `5` before changes or a push when the pause exists or cannot be read.
The Codex runner checks before each run and exits `5`, "paused", before another session starts.
An active session finishes its current run. The pause also leaves the existing GitHub auto-merge setting unchanged.

Set `merge.holdLabel` in `qc.config.json` to choose the PR label that holds a merge; the default is `hold`.
The merge guard reads the setting from the PR base and refuses a labeled PR, even with workflow dispatch off.
The refusal names the label and tells the agent to wait for the operator to remove it.
An agent never resumes the kit or removes the hold label itself.
`merge` must be an object. `merge.holdLabel` must be a non-empty string without surrounding whitespace.
Missing labels or another page of labels refuse the merge. A full CLI page also refuses because more labels might exist.
Keep the pull request body check for "no merge is authorized"; the label adds a separate hold.

A test that fails on three distinct heads in a row prompts a question on its linked issue, as described under CI failures below.
An existing branch hold lives at `<git common dir>/qc/holds/<branch with / as ->` and leaves other branches available.
Only the operator's `qc resume --branch <branch>` removes it. An agent never releases the hold.
`qc resume` without a branch clears the global pause and preserves branch holds.
The Codex runner and `qc watch --run` exit `5` for a held branch.

#### Run an implementer on Codex

`qc codex-implement` runs one brief through `codex exec` with a selected role (default `implement`). Claude remains the controller.

```bash
npx qc codex-implement --brief <file> --worktree <path> --progress <file> [--log <file>] [--max-runs <n>] [--role <scout|tests|implement|review>] [--review] [--report <file>] [--resume <id>] [--effort <low|medium|high>] [--wait-reset] [--max-hours <n>] [--poll-minutes <n>]
```

The runner passes the prompt on stdin. Implement uses `QC_ROLE=implementer`; the other roles use their role name:

```bash
codex exec -s danger-full-access -C <worktree> -c features.multi_agent=false -c features.multi_agent_v2=false <plugin and limit overrides> --json -
```

The runner keeps `danger-full-access` so Codex commits, pushes, and runs the git hooks.
The child receives this environment allowlist, plus names in `codex.envAllow`:

| Group | Names or prefixes |
|---|---|
| Paths and folders | `PATH`, `PATHEXT`, `HOME`, `HOMEDRIVE`, `HOMEPATH`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `PROGRAMDATA`, `ALLUSERSPROFILE`, `TEMP`, `TMP`, `TMPDIR`, `PUBLIC` |
| Locale | `LANG`, `LANGUAGE`, `LC_ALL`, `LC_CTYPE`, `LC_COLLATE`, `LC_MESSAGES`, `LC_MONETARY`, `LC_NUMERIC`, `LC_TIME` |
| Terminal | `TERM`, `COLORTERM`, `TERM_PROGRAM`, `TERM_PROGRAM_VERSION`, `TERMINFO`, `TERMINFO_DIRS`, `NO_COLOR`, `FORCE_COLOR` |
| User | `USER`, `LOGNAME`, `USERNAME`, `USERDOMAIN`, `USERDOMAIN_ROAMINGPROFILE`, `COMPUTERNAME` |
| Windows | `SYSTEMROOT`, `SYSTEMDRIVE`, `WINDIR`, `COMSPEC`, `OS`, `PROGRAMFILES`, `PROGRAMFILES(X86)`, `PROGRAMW6432`, `COMMONPROGRAMFILES`, `COMMONPROGRAMFILES(X86)`, `COMMONPROGRAMW6432`, `PROCESSOR_ARCHITECTURE` |
| SSH agent | `SSH_AUTH_SOCK`, `SSH_AGENT_PID` |
| Proxies and certificates | `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY`, `SSL_CERT_FILE`, `SSL_CERT_DIR`, `NODE_EXTRA_CA_CERTS` |
| Configuration and session | `GH_CONFIG_DIR`, `XDG_CONFIG_HOME`, `XDG_RUNTIME_DIR`, `XDG_DATA_HOME`, `XDG_CACHE_HOME`, `DBUS_SESSION_BUS_ADDRESS`, `SHELL` |
| Prefixes | `CODEX_`, `GIT_`, `QC_`, `DOCKER_`, `npm_config_` |
| OpenAI API | `OPENAI_API_KEY` |

The four proxy names and the `npm_config_` prefix match in any case on every platform.
Other names and prefixes require exact case except on Windows.
Names allowed only by `DOCKER_` or `npm_config_` stay out when they contain a hold-back word, in any case.
The hold-back words are `TOKEN`, `PASS`, `PWD`, `SECRET`, `AUTH`, `CRED`, and `KEY`.
An entry in `codex.envAllow` can pass such a name in full.
The `GIT_` prefix passes names such as `GIT_ASKPASS` and `GIT_CONFIG_KEY_<n>` for pushes.
Tokens such as `GH_TOKEN`, `GITHUB_TOKEN`, `NPM_TOKEN`, and `NODE_AUTH_TOKEN` pass only when `codex.envAllow` names them.
A brief that needs `gh` reads its own token through `gh auth token`.

The output appends to `--log`, which defaults to `<progress>.log`. The runner reads the brief again before each run.
The prompt starts with a fixed preamble, then `codex.preamble` (default empty), the brief, a continuation note, and the lean rules.
The note names `git log --oneline`, `git status --short`, and the progress file, and tells the session to continue its first unfinished task.
The lean rules cap the progress file at 40 lines and the report at 14 lines.
They require ranged reads, forbid helper agents and broad audits, and preserve every security, tenant, data, and correctness check in the brief.
They permit `npx qc e2e` when `check.e2e` is set.
The exit step runs `npx qc gate-slot -- npx qc throwaway-db -- npx qc e2e` beside the database tests.
The runner starts a fresh session after each unfinished run, within the run allowance. It never calls Claude.
Only explicit `--resume <id>` uses a saved session: global `-s`, `-C`, and config overrides precede
`exec resume <id> --json -`, with the spawn cwd set to the worktree. The prompt still goes on stdin.
Every run logs `session <id>` from its JSON `thread.started` event, independently of the 4,000-character output tail.
Malformed JSON and unrelated events never supply a session ID. The final stdout line remains `exit <code>`.
`--review` aliases `--role review`; conflicting role flags exit `1`. Review keeps its pinned model and effort.
`tests` is a code-writing role with the usual brief rules and no extra approval rule.

A scout (`--role scout`) must start clean and must not edit, stage, or commit any worktree file.
Keep its report, progress and log outside the worktree. Use `--report <file>` or the brief's `Report:` line.
Before accepting completion or a usage limit, the runner checks commits and tracked, staged and untracked dirt; a change exits `4`.
A completed scout needs a fresh readable report with non-empty `Gap:`, `Plan:`, `Check:`, `Risks:`, and `Questions:` lines,
and `Breaking: yes` or `Breaking: no`. A missing, stale, unreadable or malformed report exits `3`.

`codex.requireApproval` defaults to `false`, so existing briefs retain their approval behavior.
When the orchestrator enables it, implement briefs need the fixed `## Design` heading and an `Approved:` path to a readable, non-empty report.
Missing requirements exit `1` and name the requirement. Relative Approved/report paths resolve beside the brief.
Design names changed/new files, signatures, new package names and `file:line` copy evidence; see `docs/architecture.md`.
Design uses no task or task-step budget, but still counts toward the non-blank line limit.

Every implement/tests run checks its diff shape before accepting completion or a limit, even with approval off.
The start HEAD, Paths, Design and `codex.maxDiffLines` are frozen for the whole job, including retries.
Scope includes committed, staged, worktree and untracked files; both rename paths and deleted paths must be owned.
Windows backslashes normalize to slashes. Plain Paths entries own a file or folder; glob entries use repository matching rules.
Added `dependencies`/`devDependencies` keys, including aliases, need their exact package names in Design; existing-key version edits do not.
Invalid manifest JSON fails closed. Changed lines count additions plus deletions, including untracked text.
`codex.maxDiffLines` defaults to `0`, which sets no line limit. A positive value sets a limit; exceeding it exits `4` with “split the issue”. Other shape problems also exit `4` with the path or package name.
Completion means the last non-empty progress line equals `ALL TASKS DONE` after trimming whitespace.

The tests role counts added lines matching `^\s*(test|it)(\.only|\.skip)?\(` in test files, including untracked files.
It counts from `git merge-base HEAD <check.base>`, resolved once at job start. More than `tests.maxNewCases` exits `4` and names the cap.
Each file with new cases runs separately with `tests.command` in a detached temporary worktree at that base.
Any nonzero exit is red. A file that exits zero refuses the run with exit `4`, naming the file and its new test names.
The temporary worktree is removed even when verification fails.
A completed tests run atomically writes `{ path: sha256 }` to `<git common dir>/qc/locked-tests/<encodeURIComponent(branch)>.json`.

With a branch lock, implement freezes the lock hashes and run-start HEAD before launching Codex.
A changed, renamed, deleted or unsafe locked file, or a rewritten lock map, exits `4`.
Added test cases count from the run-start HEAD; more than `tests.maxExtraCases` also exits `4` and names the cap.
The runner executes `tests.command` with the locked file paths appended, then runs `qc check` in the worktree.
Either command failing exits `3`. Exit `0` requires both commands green and the progress marker, including when the marker already exists at startup.
Implement runs without a branch lock keep their existing exit behavior and do not run these additional checks or commands.

After both checks pass on a completed implement run, the runner checks mutants on changed JavaScript source lines
in `.js`, `.mjs` and `.cjs` files. TypeScript, JSX and test files are excluded.
It uses the frozen `tests.command` and merge base from #222, running the locked test files plus each changed source file's existing sibling test (`x.test.js`, `x.test.mjs` or `x.test.cjs`), each test file once.
The comparison complements, negated `if` conditions, boolean swaps and `return undefined` replacements skip comments and strings.
The check runs a baseline, then one mutant at a time in a detached temporary worktree containing the current files.
Each mutant must pass `node --check` before the selected tests run. A syntax-error mutant is skipped and never counted as killed.
Dependency links into the issue checkout resolve to the same paths in the temporary worktree, so workspace imports read the mutants.
A link to a folder outside the repository stays as it is. A package there that links back into the issue checkout reads the original files, so a survivor in that path can be false (#232).
It restores each file between changed lines and removes the temporary worktree in `finally`; the issue checkout is untouched.
At most ten lines run within one 180-second budget, including the baseline. A child exceeding the deadline is killed.
`runMutation` returns `{ survived: [{ file, line, mutant }], skippedLines }`; the skipped count includes lines
with a syntax-error mutant or left out by the budget or ten-line cap; each line counts at most once.
A failed baseline or missing test file prints one diagnostic and claims no mutation coverage.
Survivors never change the exit code. Without a branch lock this check does not run.

The runner appends `## Survivors` to the implement report named by the brief's `Report:` line, resolved beside the brief.
The section lists each surviving mutant as `file:line` plus its replacement, and the skipped-line count, or a diagnostic when coverage is unavailable.
The review prompt resolves the implementation brief's `Report:` path when that brief is reused for review.
A separate review brief should name this implementation report's `## Survivors` section so the reviewer can assess the uncovered behavior.
`--report`, the review verdict and the review ledger retain their existing behavior.

The runner checks every `Paths:` entry before Codex starts. Name each owned path in backticks,
separated by commas, spaces, or `and`; other text is refused with the unparsed text.
The read-only review form `Paths: none. ...` remains valid.
Naming `package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, or a `*.csproj` file requires
`## Design`, even with approval off; list each added dependency there.

For reviews, `Reviewed: <sha>` must match a reviewed head of the current branch in the shared ledger
(a `codex` or `branch` verdict). A mismatch exits `1` before launch and names the latest reviewed head.
When omitted, the runner adds the newest branch review's SHA to the prompt and requests `git diff <sha>..HEAD`.
Without a previous review, the prompt keeps its existing scope.

`Verify:` lists shell commands in backticks. After the progress marker appears, the runner executes them
in order in the worktree, through the platform shell, with a 15-minute timeout for each command.
`Live:` uses the same format and runs after all Verify commands pass. Each Live command gets a new empty
temporary folder and `QC_WORKTREE` set to the worktree path; the folder is removed afterward.
The first failure stops verification, exits `7` (`verify failed`), and leaves `exit 7` as the wrapper's final line.
A timeout is recorded as command exit `124`. Completion requires both the progress marker and successful commands,
including when the marker exists at startup. Briefs without either line keep their existing behavior.

The runner appends `## Runner proof` to the report named by `Report:` (relative to the brief),
or `<progress>.report.md` if omitted. Each command gets `<command>: exit <n> in <s> s`;
a failed command also gets its last ten output lines. A proof-write failure also prevents completion.
Review runs skip Verify and Live. A review brief's `Proof:` line names the last code report;
the runner adds its proof section to the prompt with “The runner ran these commands. Do not run them again.”

The runner validates the worktree's brief and Codex settings before launch:

| Setting or requirement | Default or rule |
|---|---|
| `--max-runs` | `1`; a positive whole number, capped by `codex.maxRuns` (default `2`) |
| `--review` | pins `codex.reviewModel` at `codex.reviewEffort` for every run and reset retry; conflicts with `--effort` |
| `--report` | optional with `--review` only; a resolved report path for recording a completed review |
| `codex.model` | `null` keeps the Codex model config; a non-empty string overrides it on implementation runs |
| `codex.reviewModel` | `"gpt-6.1-sol"`; a non-empty string overriding the implementation model for reviews |
| `codex.reviewEffort` | `"high"`; `low`, `medium`, or `high` |
| `--effort` | optional; `low`, `medium`, or `high`; omission keeps the Codex config value |
| `--poll-minutes` | `30`; a positive interval of at most 35791 minutes for `--wait-reset` |
| `codex.briefMaxLines` | `40` non-blank lines in the brief |
| `codex.briefMaxSteps` | `6` numbered steps under the task heading |
| `codex.envAllow` | `[]`; an array of non-empty strings naming extra environment variables, with no leading or trailing whitespace |
| Required brief fields | a `Paths:` line naming owned paths in backticks, and a `## Product decisions` heading; manifest paths also require `## Design` |
| `codex.requireApproval` | boolean, default `false`; implement requires Design and Approved when true |
| `codex.requirePlan` | boolean, default `false`; a first implement needs `Plan:` and `Task:` of an approved plan; see `docs/plans.md` |
| `plan.dir` | `"docs/plans"`; where `qc plan new` writes plans |
| `plan.fileLines` | positive whole number, default `500`; the soft line limit per file; a task `Split:` line allows more |
| `codex.maxDiffLines` | `0` (no limit, the default) or a positive whole number |
| `tests.maxNewCases` | nonnegative whole number, default `8`; added cases allowed in a tests job |
| `tests.maxExtraCases` | nonnegative whole number, default `4`; added cases allowed in an implement job with locked tests |
| `tests.command` | non-empty argv array of non-empty strings, default `["node", "--test"]`; the runner appends test file paths |
| Task headings | at most one besides `Product decisions`, `Design`, `Run shape`, `Commit`, `Exit criteria`, `CI failures`, and `Diagnosis` |

With `--review --report <file>`, the runner reads the report only after the progress file marks completion.
The report must have changed after the job started; an unchanged or older report is stale.
The first matching `VERDICT: APPROVED` or `VERDICT: CHANGES_REQUIRED` line records one verdict in the shared worktree ledger.
The record is `{ type: "verdict", kind: "codex", verdict, sha, branch }`, with the completed worktree's `HEAD` and branch.
Both verdicts exit `0`; this means the review was recorded, and `CHANGES_REQUIRED` still blocks a merge.
A missing or stale report, a missing verdict line, or any report read, git, or ledger write failure exits `3` with the cause and records nothing.
`--report` requires the scout or review role; other roles exit `1`. A review without `--report` retains the usual completion behavior and records nothing.
A dispatch to `architecture:codex` forwards `Role:` as `--role`, scout/review `Report:` as `--report`, and an explicit `Resume:` as `--resume`.

While the worktree's branch has open CI records, the brief needs `## CI failures` with every test and its `Cause:`.
The Codex runner and implementer dispatch share this check. The Codex runner exits `1` and names missing tests.
Two failing heads require `## Diagnosis` with `Root cause:` and `Evidence:` from the log and the code.
Green branches keep the usual brief requirements.
Each prompt includes at most 20 `Rule:` lines from `lessons.file`, default `docs/ci-lessons.md`, newest first, within 2,000 characters including separators.
Drop exact duplicates after trimming and rules whose text starts with `none:`.
Stop at either cap; leave an overflowing rule out whole.
CI lessons and checkpoint checks pass silently; each refusal uses at most four lines.

The overrides apply to the runner's `codex exec` call only, so your interactive Codex sessions keep their plugins and skills:

| Override | Source |
|---|---|
| `-c model="<value>"` | `codex.model` for implementations when non-null; `codex.reviewModel` for `--review`; serialized as a quoted config value on every run and reset retry |
| `-c model_reasoning_effort="<value>"` | `codex.reviewEffort` for `--review`; applies to every run, including a retry after a reset |
| `-c model_reasoning_effort=<value>` | `--effort`; applies to every run, including a retry after a reset; omitted without the flag |
| `-c plugins."<name>".enabled=false` | enabled plugins in `$CODEX_HOME/config.toml` (default `~/.codex/config.toml`), plus `codex.disablePlugins` (default `["superpowers@claude-plugins-official"]`) |
| `-c model_auto_compact_token_limit=<n>` | `budgets.codex.compactAt`; null uses `codex.compactTokens` (default `300000`) |
| `-c tool_output_token_limit=<n>` | `budgets.codex.toolOutputTokens` (default `4000`) |

The lean rules tell the run to load no skill. A null `budgets.codex` omits both limit overrides.
The runner validates only `budgets.codex`; a bad budget for another role leaves its launch unchanged.
`--review` together with `--effort` exits `1` with a usage line before Codex starts.
The `codex` agent accepts `Role: review`, which appends `--role review` and never `--effort`.
An invalid `--effort` value exits `1` with a usage line before Codex starts.
The `codex` agent accepts an optional `Effort:` dispatch line and passes it as `--effort`.
Choose `high` for a design or a change across many files, and `medium` for a small fix.

An unfinished run counts as limited only when its output contains a limit line that the prompt did not echo.
A bare status `2` counts as a failed run and consumes the run allowance. The restart loop continues while runs remain.
On a limit line, the runner writes `<os.tmpdir()>/architecture-kit/codex-<uid>/codex-limit.json`, including during `--wait-reset`.
On POSIX, `<uid>` is the user ID; Windows uses the login name. The private folder has mode `0o700` on POSIX.
Set a non-empty `QC_CODEX_LIMIT_FILE` to use another path.
The JSON stores `until`, `source`, and `recordedAt`, with both times as ISO strings.
The `codex` source parses relative days, hours, minutes, seconds, and milliseconds after the last `try again in`, regardless of case.
It accepts `1.898s`, `500ms`, `6m0s`, and `1h2m3s`, and excludes numbers within identifiers or decimal fragments.
It rounds a fractional duration up to the next whole second.
The `default` source uses 60 minutes after the limit when the line gives no valid reset time.
With `--wait-reset`, the runner refreshes the state at each poll.
It uses the later of the reset estimate and the next poll plus 60 seconds.
When the poll margin wins, the source is `wait`, and status prints `(reset wait bound)`.
The state means Codex is limited now. The runner deletes it after a reset and after every run without a limit line.
If deletion fails, the runner writes a note to stderr and keeps the run's exit code.
`qc codex status` prints `Codex: free` for missing, invalid, or expired state.
For an active limit, it prints the ISO expiry time and its source. The status command reads no configuration.

Without `--wait-reset`, a limit ends the runner with exit `2`.
With `--wait-reset`, it polls `https://codex-resets.com/api/v1/status` every 30 minutes without a model call.
`--poll-minutes <n>` accepts a positive finite number up to `35791` minutes. A value outside this range exits `1` before the job starts.
An announced reset after the limit clears the state before the same brief resumes. A limit retry keeps its run allowance.
`--max-hours` defaults to `6`, accepts positive finite hours, and bounds all reset waits in the job together.
At the bound, the runner keeps the later of the estimate and 60 minutes after that moment, then exits `2`.
It keeps the estimate's source when the estimate wins; otherwise, it uses `default`.

The standalone command waits for a reset without starting a model or changing the limit state:

```bash
npx qc codex-wait-reset --since <iso> [--max-hours <n>] [--poll-minutes <n>]
```

It uses the same 30-minute default interval, `--poll-minutes` override, and default bound.
It exits `0` after a reset, or `1` at the bound or on invalid input.

| Exit | Meaning |
|---|---|
| `0` | the progress marker is present and every Verify/Live command passed |
| `1` | invalid arguments, Codex settings, `budgets.codex`, or brief; a file error; or `codex` did not start |
| `2` | an output line reports `usage limit`, `spend cap`, `rate limit`, or `hit your limit`; the runner stops immediately or reaches its reset-wait bound |
| `3` | `--max-runs` (default `1`) runs ended and the progress file is unfinished |
| `4` | the guard refuses a finding in the run's changes |
| `5` | the operator paused the kit, or the runner cannot read the pause |
| `7` | a Verify/Live command failed or timed out, or runner proof could not be saved |

With `QC_ROLE=implementer`, the `SessionStart` hook gives the session a worker note in place of the controller note.
The runner's prompt requires tests first, the touched tests, one local check, and the brief's commit and push rules.
The session writes the done marker only after the exit criteria hold. A session that needs more context writes notes and ends its turn.

#### Local run metrics

| Resource | Meaning |
|---|---|
| `<git common dir>/qc/runs.jsonl` | Append-only local Codex and CI run lines, shared by every worktree; created on the first run |
| `qc metrics [--since <YYYY-MM-DD>]` | Summarize local runs in at most 15 lines; default since is seven days ago |
| `refusal` | Fixed id: `guard:<rule>` (guard rule matching `^[a-z0-9-]{1,40}$`), `diff-shape`, `brief:<rule>`, `reviewed`, or `other`; null when no refusal |
| `branch`, `pr`, `run` | Allowlist: `branch` matches `^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$` and is at most 100 characters; `run` is `<workflow>@<branch>[@<sha>]`, with workflow matching `^[A-Za-z0-9_-]+\.ya?ml$`, the same branch rules, and optional SHA matching `^[0-9a-f]{7,40}$`; both text values must pass secret redaction unchanged. `pr` must be a positive safe integer. Every other supplied value becomes `[REDACTED]`, including `release/1.2.3` and `fix/readme.md` |

The Codex runner appends one line on every exit, including launch errors and guard refusals.
It records the time, branch, issue number from `Issue:`, role, effort, exit, fixed `refusal` id,
input and output tokens, minutes, structured Verify and Live outcomes, first-line
report verdict, and count of findings starting with `- [P`. A brief title containing the word
`fix` records the role as `fix`. Tokens sum every `turn.completed` event across this invocation's
turns and retries, using zero when no usage is present. Unrun verification groups have null outcomes.
The allowlist above restricts stored branch, PR, and workflow fields. Briefs and prompts are not recorded.
A write failure prints one warning to stderr and leaves the exit code unchanged.

`qc watch --pr` and `--run` append a CI line when the item passes or fails, with its PR number or
workflow target, head, result, and minutes since the watch started. Bounds, queued events, and
`--codex` items add no CI line. A write failure warns and preserves the event's exit code.

Metrics shows each active role's run count, exit 0 rate, exit 4 rate, and mean input tokens, with
changes against the immediately preceding period of equal length. Rate changes use percentage
points; unavailable comparisons show `n/a`. Dates use UTC and the current period ends now.
It then lists the three most frequent refusal rules, the three issues with the most fix runs,
and the CI pass rate and mean minutes when present. With no runs it prints `no runs recorded`
and exits 0. Malformed lines are skipped and counted in one final `skipped N bad lines` line.
The command uses Node built-ins, reads no configuration, and sends nothing off the machine.

#### Wait on CI with bounds

`npx qc watch --pr <n>` waits on the checks of a pull request and prints one `EVENT` line on the
first thing worth acting on. It also waits on Codex jobs (`--codex`) and workflow runs (`--run`).
Its exit code says which:

| Exit | Meaning |
|---|---|
| 0 | The first item finishes: a pull request has green checks and meets its requirements, a workflow passes, or a Codex wrapper reports `exit 0` |
| 1 | A bad argument |
| 4 | `--max` minutes passed (55 by default) |
| 5 | A completed check or workflow has a conclusion outside the green allowlist, or a Codex wrapper reports a nonzero exit (including `exit 7`) |
| 6 | A check stayed queued for 15 minutes, as on a runner that is offline |

A new head starts the queued timers over. Run it as one background command for each head.
Only `success`, `neutral`, and `skipped` are green; the same allowlist applies to pull-request rollup states.
An unfinished workflow on the head keeps the pull-request watch pending, even before its first check appears.
Workflow reads use `gh api --paginate`, so runs on later pages also count.
`--run` filters workflow runs by `head_sha=<head>` and branch on each poll.
A short pinned SHA resolves through `commits/<sha>` before the workflow read; a full pinned SHA needs no commit read.
`--run` ignores `ci.requiredChecks`; it watches the named workflow on the armed head.
Set `ci.requiredChecks` in `qc.config.json` to the check-run names that must appear before the pull-request watch passes.
The default is an empty list. A missing required check stays pending.
The watch reads this configuration at the git top level of the current folder, only without `--repo`.
An unreadable configuration writes one warning to stderr and uses an empty list.
A commit status never counts as a required check, even when its context matches the configured name.

On a failed run, the watch fetches `gh run view <id> --log-failed` with a 20-second timeout and a 64 MB buffer.
It parses TAP and Node `spec` failures into the shared workflow ledger.
Each record carries the repository as `owner/name`, branch, head, OS, test file, test name, and first error line.
For fork runs, the repository comes from `head_repository.full_name`.
On the third distinct head with the same failing test, a run from the local `origin` repository asks once on the issue named by its PR's `Refs #n` or closing keyword.
It adds `needs-user` and posts a question; repeated observations of that head do not post duplicates.
With no linked issue, it prints one diagnostic line and asks nothing.
It writes no hold file. Existing holds remain until `qc resume --branch <branch>`.
Unknown output records the job name and first error line instead.
A failed log fetch records nothing, writes one line to stderr, and preserves exit `5`.
Use `qc ci-failures --run <id>` to record a run manually.
Use `qc ask --issue <n> "<question>"` to ask a question directly on an issue in the checkout's origin repository.
The command creates the `needs-user` label when missing, adds it to the issue, and posts the question as one comment.
A GitHub CLI failure exits `1` and prints its first error line.
The command reads the run's head repository from the Actions API for both failures and resolutions.
A green later head on the same branch and repository resolves its open records.
Open records also require lessons when their branch merges into `worktree.base`.
Before the merge, the merge guard requires lessons for every open record of the PR head branch in the same repository.
A watch with an explicit repository still applies the local hold when it cannot read `origin`.
The pre-push hook reruns open test files for the remote branch before `qc check`, with `lessons.rerun` (default `node --test`).
It strips runner checkout prefixes and skips unresolved or unsafe paths, with skips in one stderr line of at most 200 characters.
The summary names skipped paths and uses `1 test file` for one file.
The fallback failure names include only tests from files that ran.
A passing rerun prints only the skip summary, when present. A failure prints at most four lines, including skips, test names, and the command for full output.
Use `qc ci-failures --rerun --branch <branch>` to run the same check manually.

### Repository overview and debt reviews

`qc overview` prints `Modules`, `Largest`, `Churn`, `CI failures`, and `Debt`.
Each section has at most 10 items, each on one line cut to 100 characters; the whole output stays under 60 lines.
Modules come from `docs/architecture.md` headings, largest files use line counts, and churn counts file touches over 90 days.
Largest and Churn rank only source files: `.js`, `.mjs`, `.cjs`, `.jsx`, `.ts`, `.mts`, `.cts`, and `.tsx`.
Rankings skip lockfiles and binary files. CI failures are unresolved records for the current branch and repository.
Debt lists open issues with the `debt` label; a GitHub error appears as an unavailable item.

`qc debt file <report>` reads top-level `- ` bullets under `## Debt`, skipping a section starting with `None`.
The title ends at the first full stop and is cut to 80 characters; the full item becomes the issue body.
It reads up to 1000 open issue titles once, skips duplicates, and files each new item with the `debt` label.
After every item succeeds, it saves the current `origin/main` SHA to `<git common dir>/qc/debt-review.json`, shared by worktrees.
An error preserves the previous watermark. The workflow ledger is unchanged.
`qc debt due` counts first-parent merge commits on `origin/main` after that SHA whose subjects end with `from <owner>/milestone/<YYYY-MM-DD>-<n>` or exactly match `Merge branch 'milestone/<YYYY-MM-DD>-<n>'`, or from the first commit without a watermark.
It ranks source files using `git log origin/main`, keeps only paths in `git ls-tree -r --name-only origin/main`, and checks text content from that ref without reading checkout files.
At 10 merges it prints `due: <module>` (the top churn file's folder) and exits 0; otherwise it prints `not due: <n> of 10` and exits 1. Operational errors exit 3.
Review prompts, including retries, carry the spec's five checks: architecture and design, failing inputs, useful tests, simpler code, and out-of-scope items under `## Debt`.

With `swarm.dispatch` on, the session note tells the orchestrator to arm one watch for each pending item and create an hourly dead-man check.
The context watch speaks only to the main session, in every repository where `swarm.dispatch` is off.
It starts at `budgets.orchestrator.compactAt` (default `200000`) and notes each threshold once, in steps of 50K tokens.
Compaction below `compactAt` resets the thresholds.
A null orchestrator budget turns the context watch off.
The watch shows the user a line from 300K tokens when it reaches a threshold.
With `swarm.dispatch` on, the budget guard owns the compaction reminder, and the context watch stays silent.
Both reminders tell the main session to update its checkpoint now when the repository has checkpoint settings.
They name its absolute path, or "the session checkpoint" when the path cannot resolve.
The checkpoint keeps the goal, standing rules, open tasks, and next action across compaction.

A `TaskStop` frees the implementer slot of the agent it stopped, since that agent sends no
`SubagentStop`. A session `startup` or `resume` frees every slot of the session. A subagent may not
touch a slot folder: the slot guard refuses the command or the edit.

### 10. Choose optional tools for code exploration

GitNexus and CocoIndex are optional tools. You can use `Read`, `Grep`, or shell searches without either tool.
A `swarm.explore` section in `qc.config.json` adds advice about long reads and searches.
You can omit the section or leave `tools` empty. The kit requires no index, tool installation, or tool invocation.

```json
{
  "swarm": {
    "explore": {
      "tools": [
        { "name": "CocoIndex", "use": "find the files for a concept", "how": "ccc search \"<question>\"" },
        { "name": "GitNexus", "use": "callers, callees, and blast radius", "how": "gitnexus context <symbol> -r <repo>" }
      ],
      "summarizer": "<command> | lfm-ask \"<question>\"",
      "maxReadLines": 300,
      "maxGrepLines": 80,
      "maxOutputChars": 10000,
      "exempt": [],
      "longOutput": "excerpt",
      "excerptChars": 4000
    }
  }
}
```

A repository without the section sees no change. The kit names no tool; the repository lists its
own.

Write each `how` as a shell command. The plugin's four agent types carry no MCP tool, so a subagent
of those types runs an optional tool such as `gitnexus` or `ccc` through `Bash`.

- **Read hint**: a `PreToolUse` hook adds advice for a whole-file read over `maxReadLines` lines.
  The read proceeds on the first attempt. The hint names configured tools as optional choices and suggests `offset` and `limit`.
  Ranged reads, binary files, `exempt` globs, and files outside the session's checkout receive no hint.
- **Search hint**: a `PostToolUse` hook suggests optional tools when a `Grep` answer exceeds `maxGrepLines` lines.
  The search proceeds with its output unchanged. An empty tool list adds no search hint.
- **Output excerpt** — a `PostToolUse` hook on `Bash` and `PowerShell` acts on a successful output
  over `maxOutputChars` characters. With `longOutput` at `"excerpt"`, and an output over twice
  `excerptChars`, it saves the whole output to `<scratchpad>/outputs/<tool use id>.txt` and shows
  Claude the head, up to 20 lines between that name a failure or an error, the tail, and a line that
  names the file and the `summarizer`. The whole output never enters the context, so no later call
  re-sends it. A failed command reaches `PostToolUseFailure` instead, and Claude Code already cuts it
  to a head-and-tail excerpt. An image, or an output shape the hook does not know, gets the hint.
  With `"hint"`, the hook only adds context naming the `summarizer`, and a `summarizer` of `null`
  turns that hint off.
- **Session note** — the tool names reach the main session at start (section 9's note, even with
  `swarm.dispatch` off). Each subagent gets each tool's `use` and `how` at its own `SubagentStart`,
  past a compaction included. `swarm.explore` with no `tools` adds nothing.

The read hint and the search hint report a bad key in `swarm.explore` as context instead of
stopping the call they are judging; the session note skips the tool line instead.

| Key | Default | Meaning |
|---|---|---|
| `tools` | `[]` | optional `{ name, use, how }` entries for hints and session notes |
| `summarizer` | `null` | the command the output hint names; `null` turns that hint off |
| `maxReadLines` | `300` | the read hint threshold, in lines |
| `maxGrepLines` | `80` | the search hint's threshold, in lines |
| `maxOutputChars` | `10000` | the output excerpt's and the output hint's threshold, in characters |
| `exempt` | `[]` | globs that skip the read hint |
| `longOutput` | `"excerpt"` | `"excerpt"` saves a long output and shows an excerpt; `"hint"` only names the `summarizer` |
| `excerptChars` | `4000`, or half of `maxOutputChars` when that is under 8000 | the excerpt's size: a quarter head, three quarters tail. One you set must be smaller than `maxOutputChars`; a config that breaks this switches the explore hooks off and names the key |

### 11. Hold the workflow to its reviews

With `swarm.dispatch` on, more hooks hold the subagent workflow to its conventions. Each one reads or
writes one ledger: JSON lines in `<git common dir>/qc/ledger.jsonl`, shared by every worktree. The
record types are `dispatch`, `stop`, `verdict`, `merge`, `issue-update`, and `cost`. `qc ledger [--cost] [branch]`
prints them. Each check does nothing when `swarm.dispatch` is off in the repository it judges. That is the repository of the named worktree, and the repository of the working directory when no worktree is named. The exceptions are the denial for mixed GraphQL input and fields, and the merge record that the worktree check of section 8 reads.

| Check | Hook | What it refuses |
|---|---|---|
| Runtime tag | `PreToolUse` on `Agent`, inside `dispatch-guard.mjs` | a description without the expected `Codex <model> · ` or `Claude <model> · ` prefix; leading whitespace is allowed |
| Codex route | `PreToolUse` on `Agent`, inside `dispatch-guard.mjs` | a Codex dispatch while limited, or a Claude implementer while Codex is free without `Runtime: claude <reason>`; case is ignored, and whitespace after the colon is optional |
| Review record | `PreToolUse` on `SubagentHandback`, and `SubagentStop` | a reviewer report whose first line is not `VERDICT: <APPROVED\|CHANGES_REQUIRED> <sha>`, a sha that git reports as unknown in the repository of the named worktree, and a task review APPROVED with no `RED-CHECKED:` line. The stop records the verdict, the full sha, and the branch at that sha. A git failure or a timeout passes with a note, and the stop records the sha as written, with no branch. A sha with no named worktree that the working directory's repository lacks passes with a note, and the stop records no verdict. When the hook finds no transcript for the agent, it judges against the repository of the working directory and adds a line that says so |
| Test first | the same | an implementer report with no line that starts `RED:`, or none that starts `GREEN:`. A report with a `HANDOFF: <path>` line needs neither; it needs a note at that path with `Brief:`, `Worktree:`, `Branch:`, and `Head:` lines and non-empty `## Done`, `## Left`, and `## Next step` sections. The stop records the note's path |
| Task review | `PreToolUse` on `Agent`, inside `dispatch-guard.mjs` | an implementer on a branch whose head holds an implementer commit that no verdict names. A controller commit after a reviewed head needs no review. An implementer whose prompt has the `HANDOFF: <path>` line of the newest implementer stop on the branch continues that task and passes; the next implementer after it needs a review, and a review of the later head covers both stops. A stop head whose check runs on GitHub include a failed, cancelled, timed-out, or action-required run, or a run that has not completed, needs no review first: the next implementer continues the task and passes, and the ledger records the sha and the reason in the dispatch record. A head with all runs green, with no runs, or with no readable answer from `gh` keeps the refusal, which says the review runs once CI on the head is green |
| Fix round | the same | a new implementer on a branch whose latest verdict is CHANGES_REQUIRED, unless the prompt has a `NO-RESUME: <reason>` line or continues the newest stop's hand-off. The ledger records the reason or the note. A resume through `SendMessage` passes |
| Merge guard | `PreToolUse` on `Bash` and `PowerShell` | a `gh pr merge` with no `--match-head-commit <sha>`, or with a sha that no APPROVED review of the `merge` kind names and that the direct lane does not cover. A raw API merge, REST or GraphQL, reads the base policy of its PR. It passes with `swarm.dispatch` off at the base. It denies with dispatch on, or when the guard cannot read the PR or its base. Any `gh api graphql` call that mixes `--input` with a field denies, whether it reads or writes. This applies in every checkout, with `swarm.dispatch` on or off. A query file the guard cannot read fails closed. A `gh api` call to a `repos/` path is not searched for the mutation. A `gh pr merge` that names a repository other than `origin` passes with a note. It can name the repository with `-R`, `--repo`, a PR URL, or `GH_REPO`. After the merge, `PostToolUse` and `PostToolUseFailure` record the PR and each issue it names. Only `Refs`, `Closes`, `Fixes`, and `Resolves` lines in the PR body name issues to update |
| Issue update | `Stop` | the end of a turn while a PR this session merged names an open issue with no comment since the merge. A pending `--auto` merge resolves at the stop |
| Controller | `PreToolUse` on `Write`, `Edit`, `MultiEdit`, and `NotebookEdit` | a main-session edit in a checkout of the repository outside `controllerPaths`, unless the direct lane covers it or the target is the session's own checkpoint |
| Plan check | `PreToolUse` on `SubagentHandback` and `SubagentStop` of a planner, and `qc plan-check <plan.md>` | a task missing files, a test step, a commit step, a required risk line, or configured cases; an estimate over `maxTaskCalls`; an open question missing its own `Source:` with a path containing a dot or slash before `:line`, or a URL |
| One branch review | `PreToolUse` on `Agent`, inside `dispatch-guard.mjs` | an `sdd-branch-reviewer` dispatch with no `Reviewed` line once the ledger holds a branch verdict on the branch, or one whose sha no branch verdict on that branch names. Write the last head a branch review named, so the review reads only the increment. Key `oneBranchReview` |
| Code-review skill | `PreToolUse` on `Skill`, `skill-guard.mjs` | a model call to a skill that `codeReviewSkills` names, bare or after a `plugin:` prefix. Dispatch `sdd-branch-reviewer`, or ask the user to type `/code-review`, which never reaches this hook |
| Green head | `PreToolUse` on `Agent` | a reviewer dispatch while CI is red or pending, including unfinished workflows and missing required checks. With `requireGreen: "not-red"`, pending CI passes with a note. An unreadable CI state passes with a note. An empty check list counts as unknown only when no workflow or required check is pending. Key `requireGreen` |
| Current head | the same | a reviewer dispatch when the head lacks the tip of `worktree.base`. Merge the base into the branch first: Step 0 of a fix round. Key `requireBase` |
| Product decisions | the same | an implementer dispatch with no `Brief: <path>` line, or one whose file is missing or unreadable, and a brief whose `## Product decisions` heading is absent or has no text under it. Ask the user in one question, then write the rulings, or the word `none`. Key `productDecisions` |
| Round size | the same | nothing: it warns on an implementer brief with more numbered findings (lines that start `1. `) than `roundFindings`, or more distinct file paths than `roundFiles`. Split the round in parallel on disjoint paths, with sub-branches in separate worktrees. `0` turns a limit off |
| Cost record | `SubagentStop`, `cost-stop.mjs` | nothing: it appends a `cost` record with the agent's tokens by kind, its tool calls, its role, and the branch and head of its dispatch. A transcript that does not read records nothing. `qc ledger --cost [branch]` totals them per branch and per role |
| Typecheck retry | `Stop`, `hooks/stop-gate.sh` | nothing: the gate exits at once when the checkout matches the fingerprint stored after the last fully green run (the `HEAD` sha, the status, and the content of every changed or untracked file, kept per checkout root in the temp folder; any difference or error runs the full gate). Otherwise the gate runs the root `typecheck` script when `package.json` has one, else `tsc -b --pretty false`, and runs ESLint with a cache in `node_modules/.cache/eslint-stop-gate`. When the typecheck fails and every `error TS` line is `TS2307`, the gate runs it once more and judges the second run, because a concurrent `pnpm install` causes that error |

The merge guard also checks branch holds and resolved CI failures, even with workflow dispatch off.
Each resolved test needs a `## <test name>` entry in `lessons.file`, default `docs/ci-lessons.md`.
The entry needs `Symptom:` (the error and OS), `Cause:`, and `Rule:` on separate lines.
Write one imperative rule, or `Rule: none: a flake that passed on a rerun`.
The guard reads the lesson from the pinned merge head and the lessons path from the PR base policy.

The `swarm.review` keys that these rows name:

| Key | Default | Meaning |
|---|---|---|
| `oneBranchReview` | `true` | refuse a branch review with no `Reviewed` line once a branch verdict exists |
| `codeReviewSkills` | `["code-review"]` | skill names the model may not call; `[]` turns the check off |
| `requireGreen` | `true` | `true` waits for green CI on the head. `false` skips the CI check. `"not-red"` refuses red CI and allows unfinished checks. |
| `requireBase` | `true` | refuse a reviewer dispatch when the head lacks the tip of `worktree.base` |
| `productDecisions` | `true` | refuse an implementer brief with no `## Product decisions` heading |
| `roundFindings` | `8` | warn on a brief with more numbered findings; `0` turns it off |
| `roundFiles` | `10` | warn on a brief that names more distinct file paths; `0` turns it off |

With `requireGreen: "not-red"`, any completed check outside `success`, `neutral`, and `skipped` refuses the review, including `stale` and `startup_failure`.
CI reads check runs and workflow runs with `gh api --paginate`.
Check runs use `filter=all` and group by workflow and name; the newest run in each group decides.
The workflow-run read maps each check suite to its workflow path.
A suite with no matching workflow run keeps its suite id as the group key.
A newer run of the same workflow supersedes a cancelled run on the same head.
Two workflows with the same job name remain separate checks.
A queued or running check allows the review with a note that names the check.
An unfinished workflow on the head also counts as pending, even before it creates a check run.
The optional `ci.requiredChecks` list in `qc.config.json` defaults to an empty list.
It names check runs only. A commit status never counts as a required check.
A missing required check counts as pending, including when no checks have appeared.
The task gate reads this list from the configuration at the root that `workflowOfRepo` selects.
The repository decides, never the checkout under review.
`ciState` reads no configuration; each caller passes its required checks.
A failed workflow read preserves pending or red checks and returns unknown only when the checks alone look green.
A head with no checks passes with an unknown-state note only when no workflow or required check is pending.

The hooks read these markers:

| Marker | Where | Meaning |
|---|---|---|
| `Worktree: <absolute path>` | one line of an implementer or reviewer prompt | the worktree the task gate judges, in an implementer prompt and in a reviewer prompt, where it sets the branch of the verdict. A reviewer prompt whose line is missing, names no checkout, or names a checkout with a detached head or an unreadable head is refused, since the green-CI, base, and one-review checks cannot run. An implementer prompt without it is no task, and the gate lets it pass. An implementer stop records a head only from the line of its own prompt |
| `NO-RESUME: <reason>` | one line of an implementer prompt | a fresh implementer after CHANGES_REQUIRED. The reason goes in the ledger |
| `Reviewed` | one line of a reviewer prompt | the last head a branch review named; the gate refuses a sha that no branch verdict on the branch names. The reviewer then reviews only `<sha>..<head>` and how that increment interacts with the rest, so a fix round costs the size of the fix. The verdict still names the head, so the merge guard reads it unchanged. No hook reads the line |
| `PLAN: <absolute path>` | the first line of a planner report | the plan the plan check reads |
| `VERDICT: <APPROVED\|CHANGES_REQUIRED> <sha>` | the first line of a reviewer report | the verdict and the head it judged. A short or upper-case sha resolves to the full one |
| `RED:` and `GREEN:` | one line each of an implementer report | the failing run, then the passing run |
| `HANDOFF: <absolute path>` | one line of an implementer report, or of an implementer prompt | the hand-off note: in a report, the note the stop checks and records; in a prompt, the note a fresh implementer continues from |
| `RED-CHECKED:` | a line of a task reviewer's APPROVED report | the reviewer saw the test fail before the code |
| `Test: none — <reason>` | a line of a plan task | a task with no test step, such as a docs task. It needs a reason of three words or more, and it does not cover a task that changes a source file |
| `**Estimate:** <n> tool calls` | a line of a plan task | the size the plan check compares with `maxTaskCalls` |

In auto mode, a subagent reports through `SubagentHandback`, and its stop then carries only closing
text. So each report check judges the hand-back first, and the stop reads the hand-back it kept. A
subagent with no hand-back is judged at its stop, on its last message.

A `gh` identity set in the command, such as `GH_CONFIG_DIR=~/.config/gh-personal gh pr merge ...`, applies
to the `gh` calls that the merge record and the issue gate make. They also replay the same `-R` repository
and PR selector. The record keeps only `GH_CONFIG_DIR` and `GH_HOST`, never a token.

| Key | Default | Meaning |
|---|---|---|
| `merge` | `"branch"` | the review kind whose APPROVED verdict lets a merge run; `"task"` fits a one-task PR |
| `runtime` | `"claude"` | `"codex"` also counts `kind: "codex"` verdicts for the pinned merge head, alongside the configured merge kind |
| `maxTaskCalls` | `35` | the largest estimate one plan task may carry |
| `riskPaths` | `["**/migrations/**", "schemas/**"]` | globs whose matching tasks need a non-empty `**Risk:**` line; `[]` turns the check off |
| `cases` | `{}` | map each glob to case words required in a matching task's test step; an empty map turns the check off |
| `controllerPaths` | `["docs/**", "*.md", "qc.config.json", "**/.claude/**"]` | the globs the main session may edit; a path outside every checkout of the repository always passes |
| `reviewerTypes` | `{ task: [...], branch: [...] }`, the plugin's two reviewers, bare and scoped | the agent types whose stop records a verdict of each kind |
| `plannerTypes` | the plugin's planner, bare and scoped | the agent types whose report runs the plan check |

The checkpoint exception requires the parent's real path to equal the expected checkpoint folder under the real Git common directory.
A junction or symlink that redirects the checkpoint folder elsewhere is refused; a junction to the checkout still compares equal.
The checkpoint file itself is refused when `lstat` identifies a symlink.

The keys go under `swarm.review`. A list replaces its default, and `reviewerTypes` merges kind by kind.
The PR base selects the runtime policy. Codex verdicts participate in the existing newest-per-scope ordering only when runtime is `"codex"`.
A Codex verdict never satisfies a named branch scope or a promotion review. Integration-lane constituent approval rules stay unchanged.
Codex is a ledger verdict kind, and is not added to `reviewerTypes`.

For each task whose files match `riskPaths`, write one `**Risk:**` line.
The line can start with a list marker, such as `- **Risk:**`.
Name the failure condition, how it shows, and how to reverse it on that line.
The check requires a non-empty line; you judge whether its content covers those points.
File matching includes document and configuration paths, such as `schemas/api.yaml`.
Risk paths match with the case rule of the platform.

For a UI data view, set `swarm.review.cases` to `{"frontend/**/*.tsx": ["loading", "error", "empty", "success"]}`.
Every matching task's test step must name each word, in its title, body, or code.
Matching ignores case and requires a whole word: `ERROR` matches `error`, and `errors` does not.
When multiple globs match, the task needs all their case words.

A passing `qc plan-check` prints nothing.
A refusal prints at most three lines, each naming the task or quoting the question's first six words and its missing requirement.
A list marker at the left margin starts a question and closes the open question.
An unindented line that contains `?` also starts a question and closes the open question.
An unindented line starting with `Source:`, `Recommendation:`, or `Recommend` continues the open question, even with `?`.
An indented line, an indented list item, and an unindented line without `?` continue the open question.
Before any question, a line ending with `:` is an introduction, even with `?`, such as `Answer these first (why?):`.
An unlisted line without `?` before any question is also an introduction.
Thus, `Recommendation:` and `Source:` sub-bullets belong to their question, while `Which region? Recommend EU.` starts a new question.
Fix those requirements and run the check again to see any further problems.

#### A fix on a red head, and reviews in parallel

An implementer prompt marks its purpose with `Fix: ci` or `Fix: review`, and the ledger records it.
A CI fix requires known-red CI. A review fix requires a review of every implementer stop.
The newest stop needs no review if the prompt continues its `HANDOFF:`.

Several branch reviewers can review one head at once, each with its own prompt line `Scope: <name>`.
The merge guard requires one approval per issue head from the configured review kind and runtime.
It does not require approval for every dispatched scope or a separate promotion scope.
The newest verdict in each recorded scope still counts: `CHANGES_REQUIRED` takes precedence over an approval in another scope.
Approvals must name the exact head; a push requires a new review.
Milestones retain approval checks for each pinned member and validation of their merge trees.
Operator pauses and existing holds still apply.

#### The promotion review

`qc review promotion <pr>` writes a scoped brief for a PR from the integration branch to the release branch.
The PR head and base must belong to the same repository; fork PRs follow the usual review policy.
Enable `swarm.dispatch`, then set `swarm.review.promotion` in `qc.config.json`:

```json
{
  "swarm": {
    "dispatch": {},
    "review": {
      "promotion": { "integration": "dev", "release": "main" }
    }
  }
}
```

The key defaults to `null`, which turns the promotion policy off.
The optional `surfaces` list replaces the default globs: `infra/**`, `**/migrations/**`, and `.github/workflows/**`.
The command selects changed files that match those globs and writes `<git common dir>/qc/promotion/pr-<n>.md`.
The brief shows up to 200 paths and counts the remaining paths.
The first review lists files with `gh api --paginate repos/{owner}/{repo}/pulls/<pr>/files --jq '.[].filename'`.
The paginated request has a timeout of 120 seconds.
The command compares the returned count with the PR's `changedFiles` count.
If the counts differ or the list reaches 3,000 files, the command prints both counts and exits 1.
It writes no brief.
For a repeated promotion, the command finds the newest branch verdict with `Scope: promotion` on the integration branch.
It adds `Reviewed` to the brief and the dispatch, and lists files changed since that commit.
The brief states the previous verdict.
After `CHANGES_REQUIRED`, the dispatch tells the controller to add `Previous review: <path>` to the reviewer prompt, naming the earlier review file.
The brief tells the reviewer to check each finding in that file and confirm its resolution, not only the increment.
Keep `Reviewed` in the reviewer prompt so the gate accepts the review round.
The increment uses `git diff --name-only <reviewed>..<head> --`; fetch both commits into the checkout before you run the command.
Its four checks cover infrastructure, migrations, workflows, and secrets in logs.

The output gives the controller a dispatch for `architecture:sdd-branch-reviewer` with model `opus`.
Use its `Brief:`, `Scope: promotion`, and `Worktree:` prompt lines.
Replace the worktree placeholder with a checkout on the integration branch at the PR head.
The review remains a branch review with `Scope: promotion`.
The report starts with `VERDICT: APPROVED <sha>` or `VERDICT: CHANGES_REQUIRED <sha>`.

With `swarm.review.merge: "branch"`, the merge guard accepts an APPROVED branch verdict on the configured integration-to-release PR head; a separate promotion scope is optional.
With `swarm.review.merge: "task"`, the guard ignores the promotion approval and requires an APPROVED task verdict on the integration head.
The promotion PR stays outside the direct lane in both modes.
Merge with `gh pr merge <pr> --match-head-commit <sha>` after approval.
A PR outside the configured branch pair follows the usual review policy.

#### The direct lane for a small fix

A small fix skips the subagent workflow. The main session edits it on a branch, and merges it with
`--match-head-commit <sha>` and no review, unless a changed path matches `reviewPaths`. Then the merge needs
one APPROVED review of its head. The lane is on while `swarm.dispatch` is on, and `"direct": false` under
`swarm` turns it off.

The lane reads its limits from `qc.config.json` at the base, never from the checkout. A branch cannot
loosen the limits it merges under. The checkout's `"direct": false` still turns the lane off, and a missing,
unreadable, or wrong `swarm.direct` at the base closes it. A base config whose `swarm` is not an object closes it too.

The base is not the same for each guard. The merge guard asks `gh pr view` for the commit the PR merges into
(`baseRefOid`) and judges against that commit, so a local `worktree.base` ref that is stale or edited decides
nothing. When the local repository lacks that commit, the lane closes and the refusal says to run `git fetch`.
The controller guard has no PR, so it reads the local `worktree.base` ref. The session note reads the limits
at `worktree.base` too, and the checkout's file when that read fails.

The hooks measure the branch against its merge base with that base, so a large change cannot pass as
several small edits:

| Hook | The lane covers |
|---|---|
| Controller guard | an edit on a branch that is not protected, where the branch diff, the untracked files, and the pending edit fit the limits. An `Edit` counts its old and its new lines, and a `Write` counts the lines it writes and the lines it replaces |
| Merge guard | a head that fits the limits, on a PR into the branch of `worktree.base`, judged against the PR's base commit, where no implementer worked on the branch, and the newest review on the branch did not ask for changes. A record belongs to the branch when it names a commit of the branch, or the name of a local branch at the head, so an amend or a rebase keeps it |

These cases close the lane, so the subagent workflow runs:

- A detached head, a missing base ref, a git error, or a head that no local branch points at.
- A head with no commit past the base, or the head of a protected branch.
- A PR into another base, a PR whose base `gh` cannot read, a `gh` answer with no `baseRefOid`, or a base commit that the local repository lacks.
- A binary file, a text file over 1 MB, or a submodule, because the lane cannot judge its size.
- A lane check that runs past its budget of 6 seconds. The budget keeps each hook call inside the timeout of the hook.
- A wrong value under `swarm.direct`, in the checkout or at the base. The other guards keep their checks, and each refusal names the wrong key.
- A base with no `qc.config.json`, a base file that is not JSON, or `"direct": false` at the base.
- A change to `qc.config.json` at the repository root in the PR. The file also sets `worktree.base` and `protectedBranches`, so the branch that edits it runs the subagent workflow. The edit lane checks a pending edit of the file only when `controllerPaths` leave the file out. The default `controllerPaths` include it, so the controller guard allows that edit and the merge lane closes on the change.

Each refusal names the reason the lane does not apply.

| Key | Default | Meaning |
|---|---|---|
| `maxLines` | `20` | the most changed lines, added plus deleted |
| `maxFiles` | `2` | the most changed files |
| `excludes` | `["schemas/**", "**/migrations/**"]` | globs a direct fix may not touch |
| `reviewPaths` | `[".mcp.json", "**/.claude/**", ".github/workflows/**", "hooks/**"]` | globs a direct fix may touch only with one APPROVED review of its head, of either kind. The merge guard names that review in its note |

The keys go under `swarm.direct`. A list replaces its default.

Known limits:

- The ledger guards against forgetting, not against forgery. An agent with a shell can append a line.
- Shell writes are reported only. The controller guard sees the edit tools, and the shell edit guard reports a `Bash` or `PowerShell` write outside the controller paths.
- The merge guard reads the command text. It reads through these wrappers: `env`, `sudo`, `doas`, `command`, `builtin`, `exec`, `time`, `nice`, `ionice`, `stdbuf`, `setsid`, `nohup`, and `timeout`. It also reads `bash`, `sh`, `zsh`, `dash`, and `ksh` with `-c` (`-lc` too), `pwsh -Command`, `eval`, a leading `!`, and `if`, `while`, and `until` blocks. It reads a quoted keyword as a keyword. It does not see a merge behind these:
  - `xargs`, and `find -exec`
  - `env -S 'cmd'`
  - a backtick command substitution, `cmd /c`, and `Start-Process`
  - a PowerShell `try { }`, a `% { }` block, and a command after the first `{ }` block of one line, as in `else { }`
  - any other wrapper
- A merge on the web page passes the merge guard.
- The merge guard judges a `gh pr merge` against the repository of its working directory. `cd ../other && gh pr merge` in one command is judged against the ledger of the working directory's repository, not the one it merges in.
- An `--auto` merge that has not merged when the command returns has no record until the issue gate resolves it.

## What it enforces

**Lint** — the preset sets each rule to one of three levels:

| Level | Rules |
|---|---|
| Error | `no-cross-feature-internals`, `storage-only-in-resource`, `external-service-only-in-adapter`, `scoped-repository`, `tenant-scoped-table`, `no-raw-fetch`, `no-orchestration-in-trigger`, `no-sql-raw`, `registry-literal`, `durable-idempotency-key` |
| Warning | `no-comment-paragraph`, `no-number-in-comment`, `no-supersession-trail`: each judges the style of a comment |
| Off until `rules` turns it on | `no-offset-pagination`, `no-status-literal`, `no-promise-then`, `signal-last-param`, `ime-safe-key`, `mutation-control-pending`, `one-component-per-file`, `raw-element-in-primitive`, `no-arbitrary-class-value`, `no-literal-color`, `no-static-inline-style`, `name-the-pattern` |

An `eslint-disable` comment silences its rule, and a disable comment that silences nothing is an
error. `qc lint` judges only the changed lines, so a new disable comment is part of the change a
reviewer reads.
With `tseslint` supplied, `@typescript-eslint/ban-ts-comment` bans `@ts-ignore` and `@ts-nocheck`,
and allows `@ts-expect-error` with a description.

**Gates**, for what lint cannot see — feature anatomy; citations (every cited id resolves, no
dangling doc path, no reference to another repository); the tenant predicate (every statement on a
business table filters on the tenant, including the one nobody wrote a test for); SQL identifiers (a
query names a column a migration declares, every column of a comma list of `add column` included);
migration numbers (unique, with no gap); public and internal route agreement; claimed requirements;
headless pipelines; registry agreement; registry readers; registry literals in the docs; the
threshold ratchet.

Two more are generators your codegen imports rather than checks `qc check` runs: `tenant-tables`
(the row-level-security policy file) and `contract-compose`.

## Configuration

Every constant a gate could hardcode is a key in `qc.config.json`, and every key defaults to the
reference layout — a repository that matches it writes no config at all. Feature roots, layer set,
tenant column, ORM, the one module that may call `fetch`, the anatomy taxonomy, and an on/off switch
per gate and per rule.

A test fails if a switch ever stops reaching the runner, so the config cannot quietly lie about what
it controls.

### Find a component before writing one

`qc ui` keeps a catalog of the exported React components and finds the one a new file would duplicate.
Every path comes from the `ui` block of `qc.config.json`; the defaults are `componentRoots`
(`frontend/src/platform/ui` and `frontend/src/features/*/components`), `layers` (a `primitive` and a
`pattern` folder), `catalog` (`docs/ui-catalog.md`), `classCallees` (`cn`, `clsx`, `cva`, `twMerge`) and
`dupes` (`minClassLength` 60, `minFiles` 3, a baseline file). A repository with no files under the roots
gets no catalog and no failure. The tools read TSX with the `typescript` package of the repository, an
optional peer dependency.

```bash
npx qc ui catalog [--json] [--check] [--baseline]  # write docs/ui-catalog.md, one table per layer
npx qc ui find <words...>                          # the top 8 entries, as name — path — description
npx qc ui dupes [--json] [--baseline]              # repeated class strings, names and near-equal JSX trees
npx qc ui codemod --map '{"text-[11px]":"text-2xs"}' [--write]
npx qc ui codemod --suggest                        # arbitrary-value tokens, with the @theme variable that holds the value
```

- The catalog lists each exported component with its layer, props and the first sentence of its JSDoc. It is
  generated: a generated marker covers it, so the generated-file guard refuses a hand edit. A repository's
  codegen writes it by calling `writeCatalog(config)` from `architecture-harness/ui/scan`.
- `find` ranks entries by the tokens they share with the words: the camel-case parts of the name weigh most,
  then the description and the prop names.
- The `ui-catalog` gate (off by default) fails an exported component with no JSDoc sentence, naming `path:line`,
  and a stale catalog. `qc ui catalog --baseline` writes `ui-catalog.baseline.json` with the components that
  predate the gate. A baseline entry that no longer fails is an error, so the baseline only shrinks.
- The `ui-dupes` gate (off by default) fails a finding the baseline does not hold, and a baseline entry that no
  longer occurs. The findings are: the same class string of `minClassLength` characters in `minFiles` files, two
  exported components of one name in different files, and JSX trees of four elements or more with one
  element skeleton and a Jaccard index of 0.8 or more over their class tokens, in different files.
  Class strings compare by their sorted tokens.
- The `PreToolUse` hook `ui-reuse-hint` runs on a `Write` of a new `.tsx` file under the roots. It ranks the
  catalog by the words of the file name and its exported names, and adds the top 5 as context. It never blocks.
- `codemod` rewrites whole class tokens, keeping variant prefixes and the `!` modifier. It touches only string
  literals in `className`, in calls to `classCallees`, and in `cva` variant objects, with the static parts of
  template literals, and it edits by source range, so formatting stays. It is a dry run until `--write`.

### Compare screen pairs

`qc screens` runs [qc-screens](https://github.com/shawrylk/qc-screens), which captures two applications
with Playwright and compares their pixels with `pixelmatch`. The CLI installs the pinned tool on first use.
Install Google Chrome before the first capture.

```sh
npx qc screens --map screens.json --targets legacy,mono --out captures
npx qc screens --map screens.json --targets legacy,mono --out captures --only projects
npx qc screens --map screens.json --targets legacy,mono --out captures --changed mono
```

The map names each target's origin, authentication mode, and selector for a signed-in page.
Each screen names a path and optional selectors for navigation, masks, and readiness.

```json
{
  "widths": [2514, 390],
  "targets": {
    "legacy": {
      "baseUrl": "https://legacy.example.com",
      "auth": {
        "mode": "browser-session",
        "domain": "tenant.auth0.com",
        "path": "/login",
        "signedIn": "[data-testid=account-menu]"
      }
    },
    "mono": {
      "baseUrl": "https://mono.example.com",
      "auth": {
        "mode": "browser-session",
        "domain": "tenant.auth0.com",
        "path": "/bff/login",
        "signedIn": "[data-testid=account-menu]"
      }
    }
  },
  "screens": [{
    "name": "projects",
    "targets": {
      "legacy": { "path": "/projects", "ready": "main", "masks": [".timestamp"] },
      "mono": { "path": "/projects", "ready": "main", "masks": [".timestamp"] }
    }
  }]
}
```

For each screen target, `clicks` is an ordered list of selectors for navigation controls.
Use `{ "selector": "[data-guide-skip]", "optional": true }` for an onboarding control that can be absent.
Capture navigation refuses mutation controls.
Capture, discovery, and `open` block write requests unless you pass `--allow-writes`, which permits writes to localhost only.
The guard also permits the Auth0 requests needed for sign-in. Service workers stay blocked in every browser context.
Use `ready` to identify loaded content, and `masks` to cover data that differs between environments.
A page that polls never reaches network idle. Set `"idle": false` on its target, or `idle: { legacy: false }` on a catalog entry, and the capture waits for `ready` only.
Captures use a fixed viewport, disabled animations, and a hidden caret.
The default height is 900 pixels; `--height` changes it.

`qc screens auth <target> --map screens.json --headed` tries saved state, a copy of Chrome's active profile, and a headed sign-in.
Unattended commands use saved state and silent refresh.
Chrome decrypts its own cookies. The tool excludes the password store from the copy.
State lives at `~/.qc/screens/state/<auth0-domain>.json`.
The copied profile lives at `~/.qc/screens/profile-<pid>-<time>/profile`. The tool deletes the copy on close.
Saved state contains cookies and origins for the target host and `auth.domain` only. It drops a parent-domain cookie, such as one for `.auth0.com`, because it reaches every tenant on that domain.
These files stay outside repositories. Targets on one tenant share the state file.
The tool leaves password entry on hosted sites to you.
Use `--timeout` for page operations and `--sign-in-timeout` for the headed sign-in, both in milliseconds.

For localhost, `seed-login` reads the fields named by `userField` and `passwordField` from `seedFile`.
JSON supports dotted field paths. A source file supports named fields with literal string values, without evaluating code.
The file path is relative to the map. Credentials stay in memory.
This mode also requires `userSelector`, `passwordSelector`, `submitSelector`, and `signedIn`.
It refuses other hosts and blocks requests that leave localhost during sign-in.

The output contains `<screen>/<target>@<width>.png`, red differences in `<screen>/pair@<width>.png`, and a static `index.html` gallery.
`report.json` sorts the percentage of changed pixels from greatest to smallest.
`--only` preserves other report rows. `--changed <target>` reuses the other target's captures.
The cache refuses images whose origin, navigation, masks, or viewport differ from the map.

#### Use the screen commands

Each command accepts `--map <json>`. Use `--timeout <milliseconds>` for page operations.

| Command | What it does | Main flags |
| --- | --- | --- |
| `open <name>` | Opens a mapped screen in Chrome and waits until you close the window. | `--target <name>`, `--height <pixels>`, `--out <dir>`, `--allow-writes` |
| `discover` | Explores routes and navigation states, and saves inventories and screenshots. | `--target <name>`, `--out <dir>`, `--depth <levels>`, `--max-states <count>`, `--allow-writes` |
| `pair` | Matches states from two saved discoveries and writes `pairs.json`. | `--targets <left,right>`, `--out <dir>` |
| `coverage` | Checks discovered states against catalog entries and exclusions, and writes `coverage.json`. | `--target <name>` (optional), `--out <dir>` |
| `scaffold` | Writes catalog modules for discovered states and preserves existing files. | `--target <name>` (optional), `--out <dir>`, `--catalog-out <dir>` |

`--out` selects the directory for discovery artifacts and the input directory for `pair`, `coverage`, and `scaffold`.
For `open`, it selects the directory for screenshots of failed catalog steps.
`scaffold` uses `<out>/catalog` unless you set `--catalog-out`.
`coverage` checks all discoveries unless you set `--target`.
`scaffold` reads all discoveries unless you set `--target`.

Run `npm run test:browser` in `packages/qc-harness` for the browser tests. They need Google Chrome.

### Guard IME composition in text entry

`qc/ime-safe-key` reads `onKeyDown` and `onKeyUp` on `input`, `textarea`, a `contentEditable`
element, and each component in `ime.components`. An Enter or Escape branch must return early on
the IME guard first. A row or a button that reacts to Enter is not text entry, so the rule skips it.

```json
{ "ime": { "components": ["Input"], "guards": ["isImeComposing"] } }
```

With `ime.guards` set, only a call to one of them counts, and an inline `isComposing` or
`keyCode === 229` check is reported as a second mechanism. With no guard set, either inline check
counts.

### Keep components separate and raw controls in primitives

`qc/one-component-per-file` permits at most one React component declaration in each `.tsx` file.
It counts capitalized functions and arrows that return JSX, plus components declared with `forwardRef` or `memo`.
Wrapping a component from the same file with `forwardRef` or `memo` keeps one component.
When a file holds multiple components, the rule reports each declaration so changed lines include each new component.
Each finding names both components, including declarations inside another component.

`qc/raw-element-in-primitive` permits raw `form`, `dialog`, `input`, `select`, `textarea`, and `button` elements only under `ui.layers.primitive`.
Use primitive components elsewhere. The `elements` rule option replaces the element list.
The preset passes `ui.layers.primitive` as the `primitive` rule option, which accepts one folder or an array of folders.

`qc/no-arbitrary-class-value` refuses Tailwind arbitrary values, including `text-[11px]` and `md:hover:bg-[#123456]`.
`qc/no-literal-color` refuses hex, `rgb()`, `rgba()`, `hsl()`, and `hsla()` literals in JSX presentation attributes, class strings, and style objects.
Presentation attributes include `color`, `fill`, `stroke`, and `stopColor`.
Text attributes such as `label`, `title`, and `value` pass. Theme token objects pass outside a JSX `style` object or its constant bindings.
Both read class strings through the shared UI parser, including `className`, `class`, `ui.classCallees`, and `cva` variants.
The preset passes `ui.classCallees` as the `classCallees` rule option. Use theme tokens and CSS variables for presentation values.

`qc/no-static-inline-style` rejects a JSX `style` object whose values are all literals, such as `style={{ display: "flex", width: 12 }}`.
Move those values to classes or theme tokens.
A runtime value, such as `style={{ width: size }}`, permits the object, including mixed literal and runtime values.
Spreads and runtime property names also pass. Empty objects pass because they hold no presentation values.

These rules ship off. Enable them under `rules` in `qc.config.json`; the preset applies them to `clientFiles`.

```json
{ "rules": { "one-component-per-file": true, "raw-element-in-primitive": true, "no-arbitrary-class-value": true, "no-literal-color": true, "no-static-inline-style": true } }
```

### Adopt the UI rules with a baseline that only shrinks

The five UI rules share ESLint's bulk suppressions mechanism:

- `qc/one-component-per-file`
- `qc/raw-element-in-primitive`
- `qc/no-arbitrary-class-value`
- `qc/no-literal-color`
- `qc/no-static-inline-style`

Use ESLint 9.24 or later; the kit uses ESLint 9.39.
For an existing frontend, `eslint --suppress-rule <rule>` writes `eslint-suppressions.json` for the selected rule.
Create the initial baseline for all five rules, then commit the file:

```sh
npx eslint frontend/src --suppress-rule qc/one-component-per-file --suppress-rule qc/raw-element-in-primitive --suppress-rule qc/no-arbitrary-class-value --suppress-rule qc/no-literal-color --suppress-rule qc/no-static-inline-style
```

After adoption, run `npx qc lint`. It reads `eslint-suppressions.json` and applies each count per file and rule before filtering changed lines.
Findings beyond the recorded count remain subject to the changed-line check.
With no named files, an entry with fewer findings than its count fails as stale, including untouched or deleted lintable files.
Named-file runs skip the stale check. The gate skips baseline entries for unsupported or ignored files.
With `--staged`, the gate reads source files and the baseline from the index.
You can also run `npx eslint frontend/src` without suppression-generation flags to check the whole frontend.
Run `npx eslint frontend/src --prune-suppressions` to remove stale entries, then commit the smaller file.
Keep the default unused-suppression check enabled. Accept only baseline changes that remove entries or reduce counts.
Use `eslint-suppressions.json` as the baseline for existing findings, beside the filter for changed lines; it may only shrink after adoption.

### Show the pending state on a write control

`qc/mutation-control-pending` reads `onClick`, `onSelect`, and `onConfirm`. A handler that calls
`.mutate(` or `.mutateAsync(` must sit on a control that shows the write is pending. Two shapes
pass:

- The element is the configured button and carries the pending prop, such as `loading={m.isPending}`.
- The element has both `disabled` and `aria-busy`.

A handler that returns the `mutateAsync` promise also passes: an arrow with the call as its
expression body, or a direct `return`. A promise stored in a variable does not count. `mutate`
returns nothing, so returning it does not count either.

```json
{
  "rules": { "mutation-control-pending": true },
  "mutationControl": { "button": "Button", "prop": "loading", "handlers": ["onClick", "onSelect", "onConfirm"] }
}
```

The rule ships off. The preset applies it to `clientFiles`.

### Let a reviewed file call `sql.raw`

`qc/no-sql-raw` refuses `sql.raw` everywhere except the paths in `sqlRaw.allow`. Each path is a
file a person reviewed, matched as a path suffix. The tooling files (`toolingFiles`) are exempt,
like every `qc/*` rule.

### Name who may hold a registry number

An entry in `quality-thresholds.json`, or in any registry the `registry-literal` gate reads, can carry two more keys:

| Key | What it holds |
| --- | --- |
| `names` | Regular expressions for identifiers that restate the entry. Each one matches the whole identifier, case-insensitive. |
| `readers` | Repository paths that may hold the number, matched as a path suffix. |

```json
"holdpress": { "value": 400, "names": ["(\\w+_)?HOLD(_\\w+)?_MS"], "readers": ["frontend/src/platform/gesture-thresholds.ts"] }
```

`qc/registry-literal` reports a numeric literal bound to a matching name, in a variable, a property
or a class field, in any file that is not a reader. The `registry-readers` gate fails when a reader
does not exist, or never names the entry key, as a string or through the registry accessor. Both the rule and the gate read every registry the `registry-literal` gate reads, not only the thresholds.

### Keep registry figures out of the docs

The `registry-literal` gate reads every `.md` file under `docs.root`. It reports two kinds of figure:

- A threshold: the number of an entry in `quality-thresholds.json`, within six words of a phrase in the
  entry's `match` list, in the same paragraph. The number carries the entry's unit or none. Another
  number near the phrase passes.
- A version: a library `label` from `versions.json`, followed by a version number.

Write `{{q:<id>}}` for a threshold and `{{ver:<id>}}` or `{{v:<id>}}` for a version. The ADR log may
state a figure, because a decision states the number as of its date. That log is each file under
`adr.root` and the decision register `docs.decisions`. Set `registryLiteral.exempt` to a list of
globs to replace it.

```json
{ "versions": "versions.json", "registryLiteral": { "exempt": ["docs/decisions/**", "docs/history.md"] } }
```

A number may carry its token in an HTML comment: `0 <!-- q:maxwarnings -->`. The comment is invisible
when the page renders. The gate accepts the number when it equals the entry's current figure. A number
that differs fails as `stale-annotated-number`, and it names the entry and the current figure. An id
that no registry holds fails as `unknown-token`. An entry that has no figure under its `valueKey`
fails as `entry-without-value`. Put the comment right after the number, before its unit:
`15 <!-- ttl:accesstoken --> minutes`. The number and its comment share one line.

`registryLiteral.registries` adds registries to the two above, which always apply. Each item has a
`path`, the `key` of the object that holds the entries, and a token `prefix`: a word, or a list of
words. An item may set `valueKey` for the field that holds the figure (default `value`) and `unitKey`
for the field that holds its unit (default `unit`). An entry with a numeric figure and a `match` list
gets the phrase scan. An item with the `path` of `thresholds` or `versions` replaces that registry.
`libraries` from `versions` still feeds the label scan.

An item that is malformed, a listed file that is missing or not JSON, a `key` that is no object, and a
prefix that two registries share each fail as a `registry-literal` problem at `qc.config.json`. Only a
built-in registry whose file is absent is silent.

The ESLint rule `qc/registry-literal` reads the same registries. An entry with `names` restricts the
identifiers, as before. An entry in any registry that lists `readers` and no `names` restricts its
figure: a numeric literal equal to it fails in code outside those readers.

```json
{
  "registryLiteral": {
    "registries": [{ "path": "session-lifetimes.json", "key": "lifetimes", "prefix": "ttl" }]
  }
}
```

### Loosen a threshold only with a decision

The `threshold-ratchet` gate compares each entry of `quality-thresholds.json` with the same entry at
`git merge-base <ratchet.base> HEAD`. A `max` that rises or a `min` that falls fails, unless the
change touches an ADR file (the ADR log above) whose text names the entry key. A new entry passes.
With no git, no commit, no `ratchet.base` ref, or no merge base, as in a shallow clone, the gate
prints an `OK` line that says why it skipped.

```json
{ "ratchet": { "base": "origin/main" } }
```

### Number the migrations without a gap

The `migration-numbers` gate reads the `<number>_<name>.sql` files in `paths.migrations`. Each number
is unique, and the numbers run from the lowest to the highest with no gap.

Two open branches can take the same number. `qc migrations renumber --onto <ref>` renames the
migrations that this branch added to follow the last migration of `<ref>`, in order, and rewrites
each reference to an old name. A second run changes nothing.

`qc integrate --issue <n> <branch>...` builds one branch, `feat/<n>-integration`, for a batch of
related branches. It merges each branch in order and renumbers its migrations. It regenerates files
before each push, pushes after every three merges by default, and pushes any remainder at the end.
Add `--pr` to open one draft pull request after the first push; an existing pull request stays open.
The pull request base strips the remote prefix from a branch ref, such as `origin/main` or `upstream/main`.
With `--from <sha>`, it uses `integrate.base`, or `main` when that setting is absent.
The base must name a branch; an invalid base stops the command before any GitHub call.
Use `--type` and `--slug` to change the integration branch name.
A custom slug outside `integrate.branchPattern` skips the integration lane and needs the usual head review.

Each branch must belong to the developer whose email matches the effective Git author email.
Git reports this email through `git var GIT_AUTHOR_IDENT`, which honors `GIT_AUTHOR_EMAIL`.
Before it fetches or switches branches, the command checks the author identity and the committer identity.
It reads the committer through `git var GIT_COMMITTER_IDENT` and exits 1 with a committer error if that identity is missing.
The command checks every author email in `<base>..<branch>` before it merges that branch.
It refuses a branch with other authors and lists their emails and the branch name.
It keeps branches that it merged before that refusal.

| Key | Default | Behavior |
|---|---|---|
| `integrate.ciEvery` | `3` | Push after this many merges, then push any remainder. |
| `integrate.push` | `true` | Push to `origin` when that remote exists; `false` keeps the batch local. |
| `integrate.branchPattern` | `^[a-z]+/[0-9]+-integration$` | Select the branches that use the integration lane. |
| `integrate.review` | `true` | Enable the integration lane for the merge guard. |
| `integrate.base` | Unset; `main` | Set the PR base branch for `--pr --from <sha>`; use a non-empty string. |

The CI template runs on pull requests and pushes to `main` or `master`.
Edit the trunk list for another base branch. A task branch push with no pull request runs no CI.
Each push to an open integration pull request starts CI and cancels its stale run.

The integration lane accepts per-feature `Scope:` reviews on the integration head.
Each reviewer needs green CI on the head.
Every scope dispatched on the head branch needs an `APPROVED` verdict of the merge guard's review kind.
The newest verdict for each scope in the integration history decides; a missing verdict or a newer `CHANGES_REQUIRED` blocks the lane.
Short verdict SHAs match their full commit SHAs.
Every commit needs coverage from an approved review, except regenerate commits that touch only generated files and clean merges.
A regenerate commit needs the exact title `chore: regenerate the generated files`.
Every file it changes must match `generated.globs` from the base configuration.
A hand-resolved merge needs a review after that merge; give its conflict resolution a separate scope.
A conflict in files that `generated.globs` matches uses `generated.command`.
Any other conflict stops the run with the file list.
Resolve it, commit, and run the same command again.

The batch reduces CI runs and repeated reviews after the base changes.
One failure blocks the batch, and tracing it to one task takes more work.
One large pull request also takes more effort to read.
Per-feature reviews keep each review small; frequent CI limits the work between checks.

### Mirror the tests of more than one root

The `test-mirror` gate judges every root in `testMirror.roots`. The default is one root:
`frontend/src` with `frontend/tests`.

- A test inside `src` fails as `unmirrored-test`.
- A test inside `tests` fails as `orphaned-test` when `src` has no file at its path, and no folder
  with an `index` there.
- A root with `match: "folder"` matches a test to its source **folder** instead of a file. Use it
  where a test covers a block that spans several files, such as a feature's `pipeline` or
  `resource`. Such a test passes when `src` holds a folder at its path. The default is
  `match: "file"`.
- A root with `testOnly: true` holds test support, such as a shared interop-test package. Its tests
  need no source file.

```json
{
  "testMirror": {
    "roots": [
      { "src": "frontend/src", "tests": "frontend/tests" },
      { "src": "backend/src", "tests": "backend/tests", "match": "folder" },
      { "src": "packages/testing/src", "tests": "packages/testing/tests", "testOnly": true }
    ]
  }
}
```

The list replaces the default, so name the frontend root again to keep it. The gate walks these
folders itself, so they need no entry in `paths.citable`. A test belongs to the first root whose
`tests` folder holds it, and otherwise to the first root whose `src` folder holds it.

### Pair the two surfaces

The `parity` gate ships off. It compares the features in `paths.serverFeatures` with those in
`paths.frontendFeatures`, and the slice files in each feature's `anatomy.slice.sliceDir`. A route that
`paths.triggerFile` imports from the slice folder needs a slice on both surfaces.

- A feature or a slice on one surface only fails as `one-sided-feature` or `one-sided-slice`.
- The registry at `parity.registry` names each divergence with its reason: `backendOnlyFeatures`,
  `frontendOnlyFeatures`, and `slices` by feature. A reason that starts with `Client-only` or
  `Backend-only` names the side that must hold the slice.
- An entry that stops being true fails as `stale-divergence`.
- A slice file whose every value export is a function that does nothing fails as
  `placeholder-slice`. A no-op body is empty, or holds only `void 0`, `return`, or `return undefined`.

```json
{ "gates": { "parity": true }, "parity": { "registry": "contracts/parity.json" } }
```

### Make an integration test reach the product

The `integration-imports` gate ships off. Each file under `integrationImports.roots` that
`integrationImports.subject` matches must import a product module. A relative import counts inside
a folder of `productRoots`, and outside one only when it names such a folder. An import that matches
a pattern of `productPackages` counts anywhere. A test that imports none fails as
`integration-without-product`, and no matching file at all fails as `no-integration-tests`.

```json
{ "gates": { "integration-imports": true }, "integrationImports": { "productPackages": ["^@app/(?:domain|contracts)(?:/|$)"] } }
```

### Keep an unwired control behind a feature switch

Use one `features/<feature>/feature-switches.ts` file per feature. Export one object whose keys hold boolean values:

```ts
export const featureSwitches = {
  SHOW_DELETE: false,
  EXPORT_WIRED: false,
};
```

Keep an unwired control in JSX behind its key, so the control keeps an importer and the dead-code gate stays green:

```tsx
import { featureSwitches } from "./feature-switches";
import { DeleteButton } from "./delete-button";

export function View() {
  return <>{featureSwitches.SHOW_DELETE && <DeleteButton />}</>;
}
```

The `feature-switches` gate ships off. Set `gates["feature-switches"]` to `true` to check source files in each folder under `featureRoots`.
The gate skips `*.test.*` and `*.spec.*` files, dependencies, and build output.
A matching `const`, `let`, or `var` declaration outside the feature's root switch file fails as `unwire-constant-outside-switch-file`.
Nested files with the switch filename receive the same check as other source files.
The gate prints one summary across all feature folders.

`featureSwitches.file` sets the switch filename. `featureSwitches.patterns` lists regular expressions for declaration names.
`load()` requires a filename without folders and an array of valid regular expressions.
For any config validation error, `qc` prints `qc: invalid qc.config.json: <message>` and exits 1.
The defaults match names containing `UNWIRED`, starting with `SHOW_`, or ending with `_WIRED`.

```json
{
  "gates": { "feature-switches": true },
  "featureSwitches": {
    "file": "feature-switches.ts",
    "patterns": ["UNWIRED", "^SHOW_", "_WIRED$"]
  }
}
```

### Give every key of a closed set a writer

The `closed-set-writers` gate ships off. Each entry of `closedSetWriters.sets` names the `source`
that declares the keys, a `key` pattern and a `writer` pattern whose first group is a key, and the
`roots` that hold the writers. A key with no writer fails as `unwritten-key`, unless `declaredAhead`
names it with the mutation it waits for. A waiting key that is written now, or no longer declared,
fails as `stale-declared-ahead`. A written key outside the set fails as `undeclared-write`.

```json
{
  "gates": { "closed-set-writers": true },
  "closedSetWriters": {
    "sets": [{
      "name": "AUDIT_ACTIONS",
      "source": "backend/src/features/audit-log/shared/types.ts",
      "key": "\\{ key: \"([a-z_.]+)\", category:",
      "roots": ["backend/src/features"],
      "writer": "recordAuditLogEntry\\([\\s\\S]{0,400}?action: \"([a-z_.]+)\"",
      "declaredAhead": { "project.delete": "no delete-project route exists" }
    }]
  }
}
```

### Keep a claim in a document true

The `doc-claims` gate ships off. Each document in `docClaims.files` can hold fenced `state-claim`
blocks. A block names a `file:` and its `lines:` count, and fails as `stale-doc-claim` when the count
changes or the file is gone.

````md
```state-claim
file: src/big-module.ts
lines: 412
```
````

### Require an idempotency key on every write

The `contract-idempotency` gate ships off. It reads the composed contract at `contract`, the one path every contract gate shares. Every
`POST`, `PUT`, `PATCH` and `DELETE` must carry one of `idempotency.keys` as a request-body property or
a parameter. The gate follows a `$ref` body into `components.schemas`, and each `allOf` part, once each.

- The `yaml` package reads the contract. It is an optional peer dependency: run `pnpm add -D yaml`. A
  repository that turns the gate on without it fails as `contract-reader-unavailable`.
- A write without the key fails as `missing-idempotency-field`.
- The ledger at `contractIdempotency.legacy` is a JSON array of operation-id strings. An operation with no
  `operationId` is named `METHOD /path`, as in `POST /v1/boards`. A listed operation passes.
- A ledger entry fails as `legacy-now-declares` when its operation now declares the key, no longer
  exists, or needs no key.
- A ledger id fails as `legacy-grew` unless every operation that carries it matches an operation at the
  merge base with `ratchet.base`: the same id, method and path. An id new to the ledger also needs that
  base operation to have lacked its key. A reused id, a dropped key and a moved path all fail. Renaming
  a path parameter on a ledgered operation changes its path, so it fails as a moved path. An id the base
  ledger already listed fails too. Two operations with one `operationId` fail as
  `duplicate-operation-id`. The ledger cannot absorb a new write. A base contract that does not parse
  fails as `unreadable-base-contract`. With no merge base, as in a shallow clone or with no git, the
  check is skipped and `qc check` prints a `NOTE` line.
- A `DELETE` whose last path segment is a parameter is exempt. Set `exemptDeleteById` to `false` to
  judge it too.
- An absent contract file is ordinary: the gate reports nothing.

```json
{
  "gates": { "contract-idempotency": true },
  "contract": "contracts/openapi.yaml",
  "contractIdempotency": {
    "legacy": "contracts/idempotency-legacy.json",
    "exemptDeleteById": true
  }
}
```

### Keep a minted key out of a saga runner

The `saga-key` gate ships off. A saga resumes on its key, so a key minted at the call starts a second
saga on every retry. The gate reads each call of a function in `sagaKey.runners`, in the feature
files and not in a test, and fails a call as `minted-saga-key` when the `sagaKey.key` property of its
object argument is minted.

- A value fails when it holds a call of a volatile name, matched at its tail: `crypto.randomUUID()`,
  `randomUUID()`, `nanoid()`, `uuid.v4()` and `new Date()` all count. The names are `idempotency.volatile`
  and `uuid.v4`. `uuid.v4` counts even when `volatile` is `[]`.
- The value is read whole. Parentheses, `await`, `as T` and `!` come off. Each arm of `a ?? b`, `a || b`,
  `a && b` and `c ? a : b` counts, except a ternary's condition and the guard before `&&`. A mint inside a
  wrapping call's arguments counts too: `String(Date.now())`, `useRef(randomUUID())`, `useMemo(() => randomUUID(), [])`.
  A volatile call nested in a callback inside those arguments counts as well, so `lookup(list.filter((x) => x.at < Date.now()))` fails, a loud false positive that a stored key avoids. A function parameter that shadows a minted const is reported the same way: `const id = randomUUID(); function f(id) { return runPipeline({ mutationId: id }); }` fails.
- A bare name, and the shorthand `{ mutationId }`, follow to the nearest `const` in scope that declares
  it, and a const that names another const is followed the same way. A `const id = crypto.randomUUID()`
  there fails, and a `const id = state.clientMutationId` passes.
- Comments, strings, regular expressions and the text of a template are blanked first, so a call
  written inside one is not a call.
- A runner call whose `idempotency.ledgerKey` property (default `ledger`) builds one of
  `idempotency.throwawayLedgers` is exempt, as the `durable-idempotency-key` lint rule exempts it. The
  ledger is read directly, or through a const.
- The finding names the file and the line of the call.
- A runner is a name, or a dotted name such as `sagas.runPipeline` for a member call.
- An empty `runners` list, or a blank name, throws when the gate is on, so the gate never matches nothing.

The gate reads text, not a syntax tree, so these forms pass unseen:

- A runner that takes the key as a positional argument, or an options object held in a variable.
- A runner imported under another name (`import { runPipeline as run }`): list the alias in `runners`.
- A `let` that is assigned again after its declaration: only its first value is read.
- A key read from a property of an object built elsewhere, such as `mutationId: base.mutationId`.
- A key built inside a helper the call names.
- A name passed through a wrapping call, such as `hash(id)` where `id` is a minted const.
- A parameter with a default value, such as `(mutationId = randomUUID()) =>`, and a key set by a spread.
- A runner call outside a feature folder, or outside a `.ts` or `.tsx` file.

```json
{
  "gates": { "saga-key": true },
  "sagaKey": { "runners": ["runPipeline"], "key": "mutationId" }
}
```

### Serve exactly the operations of the contract

The `contract-routes` gate ships off. It reads the composed contract at `contract`, as
`contract-idempotency` does, and each route in a feature's `trigger.ts`. A route is a
`{ method: "post", path: "/v1/boards" }` object, with `method` before `path`.

- A route with no operation of its method and path fails as `route-not-in-contract`.
- An operation that no trigger serves fails as `operation-not-served`.
- A route's `:id` and a contract's `{id}` are one segment, whatever the name. The method matches in any case.
- `contractRoutes.exempt` lists `{ method, path, why }` entries for a route or an operation that
  has no partner, such as an internal worker route. An entry fails as `stale-route-exemption` when
  it excuses nothing: no route lacks its operation there, and no operation lacks its route.
- Every entry needs a string `method`, a string `path` and a non-empty `why`. An entry without a `why`
  fails as `exemption-without-reason`. An entry that is not an object with a string method and path,
  and an `exempt` that is not an array, fail as `malformed-exemption`. A bad entry excuses nothing.
- A route inside a `//` or `/* */` comment is not served.
  The comment stripper does not read regex literals, so a quote inside one can make a later commented route count.
- The `yaml` package reads the contract, as for `contract-idempotency`. An absent contract file is
  ordinary: the gate reports nothing.
- The gate does not compare a client's request paths with the contract.

```json
{
  "gates": { "contract-routes": true },
  "contract": "contracts/openapi.yaml",
  "contractRoutes": {
    "exempt": [
      { "method": "post", "path": "/v1/internal/photos/:photoId/derivatives", "why": "a worker callback" }
    ]
  }
}
```

### Declare every schema column in a migration

`sql-identifiers` also reads the `paths.schemaFile` of each server feature. Each table that a
`tenant.tableFactory` call declares, and each column under it, must appear in some migration, or
it fails as `schema-without-migration`. Until `paths.migrations` holds its first `.sql` file, there
is nothing to compare with, and the check does not run.

### Check the callers of an exempt helper

A helper that takes its table or its columns from its caller carries a `tenant-predicate: exempt`
comment. `tenant-predicate` then checks each call of the helpers in `tenantPredicate.exemptHelpers`,
in every non-test file that imports the helper from its `module`. The argument at index `argument`
must name the tenant: the `tenant.sqlColumn` as a quoted string or an object key, or the
`tenant.column` identifier. A bare name is followed to its own declaration, and a call to a local
function to that function's body. A call that names no tenant fails as `unscoped-helper-call`.

The gate reads a named import, a namespace import whose member call is the helper
(`crud.insertReturning(`), and a path alias that `tenantPredicate.tsconfig` resolves. Point that
setting at the file that holds `paths`: it defaults to `tsconfig.json` at the root, and a
repository whose `paths` live in `backend/tsconfig.json` must say so. That file is read alone:
`compilerOptions.baseUrl` and `paths` count, and an `extends` chain is not followed. A file with no
such tsconfig has no aliases.

The gate parses each scanned file once into a record of its imports and exports. It then finds
every name that denotes the helper by a fixed point over those records. These forms all map back to
the helper, through any number of barrels and around any cycle:

- `export { insertReturning as insertRow } from "./crud"`
- `export * from "./crud"`, and `export * as crud from "./crud"`, also nested as `db.crud`
- `export const insertRow = insertReturning`, and `export { insertReturning as insertRow }`
- a default export of the helper, and a default import of it. The forms are
  `export default insertReturning` and `export { insertReturning as default }`. In the helper's
  own module they are also `export default function insertReturning` and its `async` form.
- a local alias in the helper's own module: `const alias = insertReturning; export { alias as put }`.
  Any other use of the helper there, such as `wrap(insertReturning)`, makes that module opaque.

The gate checks the calls `insertRow(`, `crud.insertReturning(`, and `db.crud.insertReturning(`. It
reads `import{x}from"y"` with no whitespace, and a comment or a byte-order mark anywhere in a
statement. It reads no statement in a comment, a template, or a regular expression.

The work is bounded. After 50,000 worklist steps over all helpers, the gate stops and reports one
`unresolved-helper-import` that names the budget. A module that holds more than 64 member paths for
one helper, as a set of namespaces that alias each other does, is opaque.

A file fails as `unresolved-helper-import` when it reaches the helper in a form the gate cannot
follow:

- It imports the helper's name, or a namespace of its module, by a specifier the gate cannot
  resolve to that module, such as an alias with no matching path. A default import by such a
  specifier, `import put from "@/sql/crud"`, fails the same way.
- It imports any name from an opaque module.
- It imports the helper and uses the local name other than by a call, an import, or an export. That
  covers `const f = insertReturning`, a destructure, and `wrap(insertReturning)`. `typeof` and an
  object key are not uses. This file is opaque too.

A module is opaque when it does the third, or when it has an `export *` from a local-looking
specifier that resolves to nothing. A local-looking specifier is a `paths` prefix, `@/`, `~/`, `#`,
or a relative path outside `paths.citable`. A named re-export from such a specifier makes that name
opaque. Opacity travels through re-exports and cycles. A package specifier such as `zod` is never
opaque. A namespace nested more than four names deep makes its module opaque as well. Import the
helper from its own module, add the folder to `paths.citable`, or map the alias.

The gate passes each of these unseen:

- `require()`
- a dynamic `import()`
- an `import type`
- a `*` that is not at the end of a `paths` pattern: a renamed import through that alias passes
  unseen, and an `export *` through it is opaque
- a renamed name imported from an unscanned local file: `import { put } from "../outside"` passes
  unseen, and `import { insertReturning } from "../outside"` fails
- `import x = require("./crud")`
- a backtick inside a regular expression that the lexer misreads, which starts a template that can
  hide a later `const f = insertReturning` from the use check. The lexer reads comments, strings,
  templates with `${}`, and regular expressions. It takes a `/` after `)`, `]`, `}`, or a name as a
  division, so ``if (x) /`/.test(y)`` and a regular expression at the start of a line after an
  expression with no semicolon are not seen. A quote in JSX text can do the same.
- an `import` after a `}` on the same line

The kit ships these two defaults in `tenantPredicate.exemptHelpers`:

```json
{
  "tenantPredicate": {
    "exemptHelpers": [
      { "module": "backend/src/application/sql/crud.ts", "name": "insertReturning", "argument": 2 },
      { "module": "backend/src/application/sql/crud.ts", "name": "updateVersionedRow", "argument": 3 }
    ]
  }
}
```

Two keys hold the list. A repository adds a helper to the second, and the kit defaults stay:

| Key | Holds | A repository |
|---|---|---|
| `tenantPredicate.exemptHelpers` | The kit defaults | Leaves it alone. A value here replaces the list. |
| `tenantPredicate.extraExemptHelpers` | The repository's own helpers | Appends to the defaults. It ships empty. |

```json
{
  "tenantPredicate": {
    "extraExemptHelpers": [
      { "module": "backend/src/application/sql/bulk.ts", "name": "insertMany", "argument": 1 }
    ]
  }
}
```

`qc check` reads the two lists as one, and checks a helper that both name once. With the
`config-floor` gate on, a kit default that neither list names fails as `dropped-default-helper`. A
default named in either list counts as kept. The detail names the entry by `module` and `name`. To drop a default on purpose, cite a decision id, or `off-by-design`, under
`floor.exemptions` with the key `tenantPredicate.<name>`:

```json
{
  "floor": { "exemptions": { "tenantPredicate.updateVersionedRow": "QC-011" } }
}
```

### Hold new prose to a style

`qc prose` runs [Vale](https://vale.sh) on the lines a change adds to the docs, and on a pull request body. A
line that is already in the repository is never judged, so a repository adopts the style without a rewrite.
Vale is an external binary. Without it, `qc prose` prints a note and exits 0 outside CI, and fails in CI.
An alert lands on the line where the sentence or phrase starts, so an edit to a later line of it is not judged.

```bash
qc prose                                  # the lines added since the merge base with prose.base
qc prose --base origin/develop            # another base
qc prose --pr-body <file>                 # also the body in <file>
qc prose --pr-body-event                  # also the body of the pull request in $GITHUB_EVENT_PATH
```

`qc init --full` copies the style to `.vale/`, and its `pr-policy.yml` workflow installs a pinned Vale release and runs
`qc prose --pr-body-event` on a pull request. `qc check` does not run it, because a diff needs a base.

| Severity | Rule |
|---|---|
| Error | `utilize`, `in order to`, `e.g.`, `i.e.`, `etc.`, `please`, `and/or`, and the progress phrases `not yet`, `for now`, `the next phase`, `for the time being` |
| Warning | A sentence of more than 25 words, and the passive voice. A warning never fails. |

```json
{
  "prose": {
    "paths": ["docs/**", "README.md"],
    "exempt": ["**/CHANGELOG*", "**/reports/**"],
    "base": "origin/main"
  }
}
```

`paths` and `exempt` are globs over markdown files. The ADR log, `adr.root` and `docs.decisions`, is always
exempt. `valeConfig` names the repository's Vale config and defaults to `.vale/.vale.ini`.

### Redact public posts and label AI text

Every title, body, and comment the kit posts to GitHub passes through `output-redaction.mjs`.
It imports the guard's credential patterns from `secret-patterns.mjs` and adds one rule for whole PEM blocks.
It matches credential patterns over the whole text and replaces each match, including its secret value, with `[REDACTED]`.
AWS redaction covers prefixed names and the guard's operator separators, including `:=`, `?=`, `+=`, `<-`, and compact assignments.
It removes the whole literal value; workflow references and nonliteral placeholders pass.
Whitespace can span a newline during redaction, so a name followed by a literal value on the next line also redacts.
YAML block scalars and PGP private keys stay outside these patterns.
It redacts each PEM private key from its `BEGIN` header through its matching `END` header, across lines or on one line.
A `BEGIN` header without a matching `END` header redacts through the end of the text.
The commit guard's `qc-allow-secret` directive never exempts a public post from redaction.
`qc integrate --pr` applies these rules to its pull request title and body.

`post.aiLabel` defaults to `true`.
Each body or comment ends with this line, once:

```text
Written by an AI agent with architecture-kit.
```

Set `post.aiLabel` to `false` in `qc.config.json` to disable the label.
Redaction stays enabled, and titles receive no label.

```json
{
  "post": { "aiLabel": false }
}
```

## Prepare local screen fixtures

`qc screens setup --map screens.json --target legacy-local` prepares matching content through the application's own UI.
The command accepts only localhost targets and stops when the application does not answer.

Set the target's `setup` property to a TypeScript or JavaScript module path relative to the map.
The module's default export supplies `find(page, ctx)` and `create(page, ctx)` for each fixture kind.
The kinds are `project`, `folder`, `photo`, `drawing`, `document`, `blackboard`, `inspection`, and `delivery`.

Each function returns the resource id visible in the UI, or `find` returns `null` when the resource is absent.
The command checks the UI again on each run and saves each confirmed id under `~/.qc/screens/fixtures-<target>.json`.

`ctx.baseUrl` identifies the target, and `ctx.fixtures` contains the confirmed ids.
`ctx.item` supplies the shared name, beginning with project `QC-PARITY-TEST`.
`ctx.assets` supplies deterministic photo, drawing PDF, and document paths for upload controls.
Use `ctx.step(name, action)` to name each UI action and capture failures.

Form login reads `QC_TEST_EMAIL` and `QC_TEST_PASSWORD` from `~/.qc/accounts.env`.
Auth0 login uses the real `/bff/login` flow and the saved session.
The tool types credentials only into localhost forms.

## Tests

```bash
pnpm test   # every rule, every gate, every knob, each with a case that must fail
```

The screen tests that launch Google Chrome skip when it is not installed. Set `QC_REQUIRE_CHROME=1`
to make them fail instead, as CI does. CI also scaffolds a repository from an empty directory and requires a green `qc check`.

### Milestone pull requests

`qc milestone` fetches `origin` and collects pushed issue branches whose heads are not already
in `origin/main`. Each pinned head needs an `APPROVED` deciding verdict of kind `codex` or
`swarm.review.merge`. A newer refusal, including one in another scope, excludes that head.
Local unpushed commits and approvals of older heads do not qualify.

The command starts `milestone/<YYYY-MM-DD>-<n>` from `worktree.base`, using the machine's local
date and the next unused ordinal across local and origin branches. It shares `qc integrate`'s
author checks, migration renumbering and generated-file conflict handling. A conflicting branch
is aborted individually and reported as `Left out:`; clean branches continue. Generated files
settle once, then one push opens one ready pull request with a `Refs #<n>` line for every member.
No candidates, or a batch whose members all conflict, exits 0 without publication.
`qc milestone --dry-run` reads advertised remote heads and lists eligible branches without
changing Git refs, files or GitHub; fetch first if remote objects are not available locally.
An operator pause blocks publication with exit 5.

`milestones.times` defaults to `["11:00", "16:00", "21:00"]`, with local `HH:MM` validation.
The orchestrator should register a recurring job at each configured local time to run
`npx qc milestone`. This configuration describes the schedule; the CLI does not install a daemon.
Task branches need no pull requests. The ready milestone PR starts CI for the batch.
The merge guard admits milestone names through the integration lane only when every member head
still holds its approval and the aggregate contains no unreviewed edits. `integrate.review: false`
disables that lane. Existing integration patterns and ordinary branch policies keep their meaning.

Run `qc milestone --drop <branch>` to rebuild the current milestone without a member. From another
branch, the command requires one uniquely matching open milestone PR with saved local state.
The manifest in `<git-common-dir>/qc/milestones/` stores the original base, ordered branch/SHA/issue
members and published SHA; the ledger format is unchanged. Replay uses these pins even if source
branches or the base have moved. The same PR body is updated. The only force push is the replacement,
using `--force-with-lease=refs/heads/<milestone>:<saved-published-sha>`; a moved remote is refused.

A failed publication resumes with `qc milestone`, reusing its branch and any existing PR.
A failed PR body update also resumes without another push. A failed drop retains the original
manifest and replay branch; restore the expected published ref through the repository's recovery
process, then retry the same `--drop`. Inspect unexpected local commits before retrying, and commit
or stash working-tree changes first. Shared Git state serializes milestone jobs across worktrees;
a live owner refuses another run, and a dead owner's lock can be reclaimed.
