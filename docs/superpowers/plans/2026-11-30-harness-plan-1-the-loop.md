# Igor harness, plan 1: the loop

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An idea for a registered repo goes through the `change` workflow end to end (pm shapes, operator approves, builder builds, gates and low-tier proof run, operator approves, local merge), with pushback sending work back, all driven by `igor` subcommands.

**Architecture:** A Bun CLI over one SQLite event log. Code walks a workflow defined as JSON; roles run through an `Engine` interface whose v1 implementation is `claude -p`; gates are plain commands run in the item's git worktree. One folder per feature under `src/`, each imported only through its `index.ts`.

**Tech Stack:** TypeScript on Bun (`bun:sqlite`, `bun test`, `Bun.spawn`), Biome, `tsc --noEmit`, git, the `claude` CLI.

**Spec:** `docs/superpowers/specs/2026-11-30-igor-harness-design.md`

**Later plans:** 2 the pushback (prevention proven against the rejected work, watch acceptance, repeats, tripwires, medium/high proof, `igor score`); 3 sessions from the command center (after the reserved-key spike) and the score section; 4 onboarding (`igor init` detection, `igor doctor`) and packaging (`bun build --compile`, releases, the Homebrew formula).

## Global Constraints

- Runtime dependencies: none. Dev dependencies: `typescript`, `@biomejs/biome`, `@types/bun` (approval pending; Task 1 stops if not approved). Nothing else in `package.json` or `bun.lock`.
- Package name `igor-harness`; command `igor`.
- No comments in source or tests. No new markdown outside `docs/superpowers/` and `README.md`.
- One folder per feature under `src/`; files outside a folder import it only through `src/<feature>/index.ts`.
- Large values (prompts, artifacts, notes) never go on a command line; they go through stdin or a file.
- Secrets live in mode-600 files and reach `claude` by environment variable only.
- State directory: `$IGOR_STATE_DIR`, else `~/.local/state/igor-harness`. Config directory: `$IGOR_CONFIG_DIR`, else `~/.config/igor-harness`.
- Agent runs never load personal Claude config.
- macOS and Debian; no Windows code paths.
- Every commit is reviewed by the operator before the next task starts.

## Review Focus

1. A `claude` run that crashes, times out or returns an artifact that fails its format check: the item stops at its step, the run is recorded with its reason, and the operator decides whether to retry; only outages and usage limits retry on their own. (Task 7, Task 8)
2. Two `igor work` processes at once: the second exits with a clear message and does nothing. (Task 8)
3. Ship when the target branch has moved, the merge conflicts, or the operator's checkout has uncommitted work: the checkout is never touched, no partial merge, the item lands in the operator's inbox with the git output. (Task 5, Task 8)
4. A gate command that is missing or hangs: recorded as a failed gate with its output, never an `igor` crash. (Task 6)
5. A prompt, note or artifact larger than 200KB: still works, because nothing large is passed as an argument. (Task 7)

---

### Task 1: Toolchain and the repo's own checks

**Files:**
- Create: `package.json`, `tsconfig.json`, `biome.json`, `bun.lock`
- Create: `checks/index.ts`, `checks/no-comments.ts`, `checks/deps-allowlist.ts`, `checks/no-new-markdown.ts`, `checks/import-boundaries.ts`
- Test: `checks/checks.test.ts`, fixtures under `checks/fixtures/<check>/{bad,good}/`

**Interfaces:**
- Produces: `type Finding = { check: string; file: string; line: number; message: string }`; each check exports `run(root: string): Promise<Finding[]>`; `checks/index.ts` runs all of them and exits 1 if any finding.
- Produces: `package.json` scripts `test` = `bun test`, `check` = `tsc --noEmit && biome check . && bun checks/index.ts && bun test`.

- [ ] **Step 0: Preconditions.** `bun --version` prints 1.3.5 or newer; the operator has approved `@types/bun`.
- [ ] **Step 1: Write the failing tests.** One test per check, each run against its `bad` fixture and its `good` fixture:
  - `no-comments`: bad has `// x` and `/* x */` in a `.ts` file → 2 findings; good has `"http://a"` and a regex containing `//` → 0 findings.
  - `deps-allowlist`: bad `package.json` lists `left-pad` → 1 finding naming `left-pad`; good lists only the three allowed → 0.
  - `no-new-markdown`: bad contains `src/notes.md` → 1 finding; good contains `README.md` and `docs/superpowers/x.md` → 0.
  - `import-boundaries`: bad has `src/a/x.ts` importing `../b/y.ts` → 1 finding; good imports `../b/index.ts` and same-folder `./z.ts` → 0.
- [ ] **Step 2: Run** `bun test checks` → FAIL (modules missing).
- [ ] **Step 3: Implement the four checks and the runner.** `no-comments` must use the TypeScript scanner (`typescript` package, `ts.createScanner` with comment tokens), not a regex. `checks/fixtures/` is excluded from every check when run on the repo.
- [ ] **Step 4: Run** `bun test checks` → PASS; `bun run check` → exits 0 on the repo.
- [ ] **Step 5: Commit** `chore: toolchain and the repo's own checks`.

### Task 2: The store

**Files:**
- Create: `src/store/index.ts`, `src/store/schema.ts`
- Test: `src/store/store.test.ts`

**Interfaces:**
- Produces: `openStore(dir: string): Store`;
  `Store.addProject(p: { name: string; path: string }): Project`;
  `Store.projects(): Project[]`;
  `Store.append(e: NewEvent): Event`;
  `Store.events(filter?: { itemId?: number }): Event[]`;
  `Store.nextItemId(): number` (one counter for the whole instance, so a number never repeats across projects);
  `Store.close(): void`.
- `type Project = { id: number; name: string; path: string }`.
- `type Event = { seq: number; at: string; projectId: number; itemId: number; kind: string; data: unknown }`; `NewEvent` is `Event` without `seq` and `at`.

- [ ] **Step 1: Failing tests:** opening a new dir creates `igor.db`; reopening keeps data; `append` returns increasing `seq` and ISO `at`; `events({ itemId: 2 })` returns only item 2's events in `seq` order; `data` round-trips a nested object and a 300KB string; there is no update or delete method on `Store`; adding a project with a duplicate path throws; items in two projects get ids 1 and 2, never both 1.
- [ ] **Step 2: Run** `bun test src/store` → FAIL.
- [ ] **Step 3: Implement** with `bun:sqlite`; tables `projects(id, name, path unique)`, `events(seq integer primary key, at, project_id, item_id, kind, data json)`; schema version in `PRAGMA user_version`; WAL mode.
- [ ] **Step 4: Run** `bun test src/store` → PASS; `bun run check` → 0.
- [ ] **Step 5: Commit** `feat: the store, an append-only event log`.

### Task 3: The workflow

**Files:**
- Create: `src/workflow/index.ts`, `src/workflow/change.json`
- Test: `src/workflow/workflow.test.ts`

**Interfaces:**
- Produces: `type Actor = "operator" | "gates" | "proof" | "ship" | { role: string }`;
  `type Outcome = "success" | "fail" | "approve" | "pushback"`;
  `type Step = { name: string; actor: Actor; artifact?: string; next: Partial<Record<Outcome, string>> }`;
  `type Workflow = { name: string; first: string; steps: Step[] }`;
  `loadWorkflow(json: unknown): Workflow` (throws on invalid);
  `nextStep(w: Workflow, from: string, outcome: Outcome): string | "done" | null` (`null` = no edge for that outcome).
- `change.json` steps, in order: `shape` (role `pm`, artifact `spec`, success→`approve`); `approve` (operator, approve→`build`, pushback→`shape`); `build` (role `builder`, artifact `build`, success→`gates`); `gates` (success→`proof`, fail→`build`); `proof` (success→`review`); `review` (operator, approve→`ship`, pushback→`build`); `ship` (success→`done`, fail→`review`).

- [ ] **Step 1: Failing tests:** `change.json` loads; `nextStep(change, "approve", "pushback") === "shape"`; `nextStep(change, "ship", "success") === "done"`; `nextStep(change, "build", "approve") === null`; `loadWorkflow` throws on: an edge to a missing step, a duplicate step name, an unknown actor, `first` missing.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; `bun run check` → 0.
- [ ] **Step 5: Commit** `feat: the workflow, as data`.

### Task 4: Items and the inbox

**Files:**
- Create: `src/item/index.ts`, `src/inbox/index.ts`
- Test: `src/item/item.test.ts`, `src/inbox/inbox.test.ts`

**Interfaces:**
- Consumes: `Store`, `Workflow`, `nextStep`.
- Produces: event kinds `item.created {title, idea}`, `item.moved {from, to, outcome}`, `artifact.settled {step, artifact}`, `run.recorded {step, result}`, `pushback.opened {pushbackId, note, step}`, `pushback.resolved {pushbackId, resolution}`.
- Produces: `createItem(s: Store, projectId: number, idea: string): number`;
  `itemState(s: Store, w: Workflow, itemId: number): ItemState`;
  `type ItemState = { id: number; projectId: number; title: string; step: string | "done"; with: Actor; artifacts: Record<string, unknown>; openPushbacks: Pushback[]; stuck: string | null }`;
  `move(s: Store, w: Workflow, itemId: number, outcome: Outcome): ItemState` (throws when `nextStep` is `null`; refuses `approve` at `review` while `openPushbacks` is non-empty);
  `operatorInbox(s: Store, w: Workflow, filter?: { projects?: string[] }): ItemState[]` (items with the operator or `stuck`, across projects).
- `title` is the idea's first line, cut at 72 characters.
- Items are displayed as `[<project>] #<id>`; the id alone identifies an item anywhere.

- [ ] **Step 1: Failing tests:** a new item is at `shape`, with `{ role: "pm" }`; `move` through every edge of `change` reaches `done`; state rebuilt from a reopened store equals state before closing; `approve` at `review` with an open pushback throws; inbox returns only operator/stuck items, filtered by project name.
- [ ] **Step 2–4:** run → FAIL; implement (state is derived by replaying events, never stored); run → PASS; `bun run check` → 0.
- [ ] **Step 5: Commit** `feat: items and the operator's inbox`.

### Task 5: Projects and git

**Files:**
- Create: `src/project/index.ts`, `src/git/index.ts`
- Test: `src/project/project.test.ts`, `src/git/git.test.ts` (each test makes a temp repo)

**Interfaces:**
- Produces: `type ProjectConfig = { workflow: "change"; gates: { name: string; cmd: string[] }[]; checks: { name: string; cmd: string[] }[]; allowHosts: string[]; ship: "merge" | "pr"; mainBranch: string }`;
  `readConfig(repo: string): ProjectConfig` (from `.igor/config.json`, throws with the path on invalid);
  `initProject(s: Store, repo: string, gates: { name: string; cmd: string[] }[]): Project` (writes the config, registers the repo; name = the repo folder name).
- Produces: `createWorktree(repo: string, stateDir: string, itemId: number): { path: string; branch: string }` (branch `igor/<itemId>`, path `<stateDir>/worktrees/<itemId>`, idempotent);
  `diffStat(repo: string, base: string, branch: string): { files: number; added: number; removed: number; testFiles: string[] }`;
  `shipBranch(repo: string, stateDir: string, branch: string, into: string): { ok: true; sha: string } | { ok: false; output: string }`. Never touches the operator's checkout: it makes the `--no-ff` merge in an Igor-owned worktree (`<stateDir>/worktrees/ship-<projectId>`, detached at `into`), then publishes it: if the repo has an `origin` remote, push to `origin/<into>` (a rejected push is `ok: false`); otherwise move the local `into` branch with a compare-and-swap `git update-ref`, but only when `into` is not checked out in any other worktree, else `ok: false` naming that worktree. On conflict the merge is aborted; nothing is left half done.

- [ ] **Step 1: Failing tests:** config round-trips; an invalid config names the file in the error; `createWorktree` twice returns the same path; `diffStat` counts a change and lists files matching `*.test.*` or under `test/`/`tests/`; `shipBranch` with a bare `origin` creates a merge commit on `origin/main` and leaves the operator's checkout byte-for-byte unchanged (including uncommitted files); without a remote and with `main` checked out in the operator's checkout it returns `ok: false` naming that path; a conflicting branch returns `ok: false` and leaves every worktree clean.
- [ ] **Step 2–4:** run → FAIL; implement with `Bun.spawn` arrays (never a shell string); run → PASS; `bun run check` → 0.
- [ ] **Step 5: Commit** `feat: projects and git`.

### Task 6: Gates and low-tier proof

**Files:**
- Create: `src/gates/index.ts`, `src/proof/index.ts`
- Test: `src/gates/gates.test.ts`, `src/proof/proof.test.ts`

**Interfaces:**
- Consumes: `ProjectConfig`, `diffStat`.
- Produces: `runGates(cfg: ProjectConfig, worktree: string, logDir: string, timeoutMs?: number): GateResult[]`; `type GateResult = { name: string; ok: boolean; exitCode: number | null; timedOut: boolean; log: string }` (`log` = path to the full output file). Gates and checks both run; default timeout 600000.
- Produces: `buildProof(tier: "low", gates: GateResult[], diff: ReturnType<typeof diffStat>): Proof`; `type Proof = { tier: "low"; gatesPassed: boolean; gates: { name: string; ok: boolean }[]; files: number; added: number; removed: number; testFiles: string[] }`.

- [ ] **Step 1: Failing tests:** a passing and a failing command give `ok` true/false with exit codes; a missing executable gives `ok: false`, `exitCode: null`, and a log that says it wasn't found; a `sleep 5` gate with `timeoutMs: 200` gives `timedOut: true` and returns within 2 seconds; `buildProof` copies the numbers and `gatesPassed` is false if any gate failed.
- [ ] **Step 2–4:** run → FAIL; implement; run → PASS; `bun run check` → 0.
- [ ] **Step 5: Commit** `feat: gates and low-tier proof`.

### Task 7: Engines

**Files:**
- Create: `src/engine/index.ts`, `src/engine/claude.ts`, `src/engine/fake.ts`, `src/engine/fixtures/` (recorded)
- Test: `src/engine/claude.test.ts`, `src/engine/fake.test.ts`

**Interfaces:**
- Produces: `type RunRequest = { role: string; prompt: string; context: string; cwd: string; schema: object; allowHosts: string[]; timeoutMs: number; maxTurns: number; logPath: string }`;
  `type RunResult = { result: "success" | "turn_limit" | "timeout" | "crash" | "refusal" | "api_unavailable" | "usage_limit"; artifact?: unknown; usage?: { inputTokens: number; outputTokens: number }; retryAt?: string; reason?: string; log: string }`. `api_unavailable` = the model service failed (overloaded, a 5xx, a network error) before the work could finish; `usage_limit` = the subscription limit was hit, with `retryAt` when the stream says when it resets; `reason` = the error text from the stream, for every non-success.
  `interface Engine { run(req: RunRequest): Promise<RunResult> }`;
  `claudeEngine(opts: { tokenFile: string; claudeBin?: string }): Engine`;
  `fakeEngine(script: Record<string, (req: RunRequest) => RunResult>): Engine` (keyed by role; used by Task 8 and Task 10 tests).
- `claude.ts` also exports, for testing, `claudeArgs(req: RunRequest, files: { settings: string; prompt: string }): string[]` and `parseStream(lines: string[]): Omit<RunResult, "log">`.

- [ ] **Step 1: Record real fixtures.** With the operator watching, run the `claude -p` command `claudeArgs` will build, in a temp dir with a tiny schema (`{ answer: string }`), three times: a success, one with `--max-turns 1` on a task that needs more, one that returns text not matching the schema. Also record a run with the network cut partway (for `api_unavailable`); a real `usage_limit` stream can't be produced on demand, so its fixture is built from the documented result event and marked as such in its file name (`usage-limit.synthetic.jsonl`). Save the raw stream-json lines to `src/engine/fixtures/{success,turn-limit,bad-artifact}.jsonl`. Note which result-event field carries the structured output; Step 4 uses it.
- [ ] **Step 2: Failing tests:**
  - `claudeArgs` contains `-p`, `--output-format stream-json`, `--json-schema`, `--settings <file>`, `--append-system-prompt-file <file>`, `--setting-sources` with no user source, `--strict-mcp-config`, `--disable-slash-commands`, `--max-turns`; it never contains `req.prompt` or `req.context` text; with a 300KB `context` every argument is under 4096 bytes.
  - the generated settings JSON has `sandbox.enabled: true`, `sandbox.failIfUnavailable: true`, `sandbox.allowUnsandboxedCommands: false`, write access limited to `req.cwd`, and `network.allowedDomains` equal to `req.allowHosts`.
  - `parseStream` on each fixture gives `success` with the artifact, `turn_limit`, `api_unavailable` with a `reason`, `usage_limit` with `retryAt`, and `success` with an artifact that the caller's schema check will reject (the engine does not validate; Task 8 does).
  - `claudeEngine` with `claudeBin` pointing at a script that sleeps past `timeoutMs` returns `timeout`; one that exits 1 with no result event returns `crash`; the token reaches the child as `CLAUDE_CODE_OAUTH_TOKEN` and `ANTHROPIC_API_KEY` is absent from its environment; a token file not mode 600 makes `run` throw before spawning.
- [ ] **Step 3: Run** → FAIL.
- [ ] **Step 4: Implement.** The context goes to `claude` on stdin; the role prompt goes in a temp file; every stream line is appended to `req.logPath`.
- [ ] **Step 5: Run** → PASS; `bun run check` → 0.
- [ ] **Step 6: Commit** `feat: engines, with claude -p`.

### Task 8: The runner

**Files:**
- Create: `src/runner/index.ts`, `src/runner/lock.ts`, `src/runner/schemas.ts`
- Test: `src/runner/runner.test.ts`

**Interfaces:**
- Consumes: everything above.
- Produces: `workOnce(deps: { store: Store; engine: Engine; stateDir: string; roles: Record<string, string> }): Promise<{ itemId: number; step: string; outcome: Outcome | "recorded" } | null>` — takes the oldest item whose actor is a role, `gates`, `proof` or `ship`, does that step, records events, moves it; `null` when nothing is waiting.
- Produces: `withLock<T>(stateDir: string, fn: () => Promise<T>): Promise<T>` — throws `Error("igor work is already running")` if the lock is held by a live process; a lock left by a dead process is taken over.
- Produces: artifact schemas in `schemas.ts`:
  `spec = { goal: string; doneWhen: string[]; tests: { name: string; catches: string }[]; tier: "low" | "medium" | "high"; notes?: string }`;
  `build = { summary: string; pushbacks: { id: number; resolution: "impossible" | "check" | "watch"; name: string; reason: string }[] }`.
- Failures: a role run that isn't `success` stops the item at once, except the causes that are known to be temporary: `api_unavailable` is retried after 1, 5 and then 15 minutes, and `usage_limit` waits until `retryAt` (or 1 hour without it); neither counts as the role's failure. Every other result (`crash`, `timeout`, `turn_limit`, `refusal`, an artifact that fails its format check, a temporary cause that is still failing after its retries) marks the item `stuck` with the result, the `reason` and the log path, and it lands in the operator's inbox. The operator retrying a stuck item is recorded with the operator's one-line reason, so causes worth retrying automatically show up in the data.
- Rules: each pm run gets its own temporary worktree, detached at the main branch, under `<stateDir>/scratch/<itemId>/<runSeq>`; nothing is ever reset. The builder gets the item's worktree (`createWorktree`) only after the spec is approved. Scratch worktrees are kept until the item ships, so the operator can look at the pm's throwaway builds, and are then removed (checking first that each path is under `<stateDir>/scratch/`). `ship: "pr"` is refused with a clear message in this plan (plan 4). Every run records `run.recorded`. `ship` failure moves to `review` with the git output as its artifact. The builder's context includes the approved spec and every open pushback. The builder's `summary` is capped at 600 characters and always shown labelled as the builder's own words, after the facts Igor gathered; it is never the record of what changed.

- [ ] **Step 1: Failing tests** (temp repo, `fakeEngine`): the pm runs in a scratch worktree and the builder's worktree doesn't exist until approval; scratch worktrees survive until ship and are gone after it; a removal path outside `<stateDir>/scratch/` is refused; one item goes `shape`→`approve` after `workOnce`; after `move(approve)` and three `workOnce` calls it is at `review` with a low proof artifact; one `crash` marks it stuck at `build` and puts it in the inbox with the reason; an `api_unavailable` result is retried and a following `success` moves it on without it ever being stuck; four `api_unavailable` results in a row mark it stuck; `usage_limit` with `retryAt` in the future makes `workOnce` skip the item until then; a schema-invalid artifact marks it stuck; a ship conflict moves it to `review`; a second `withLock` while the first is held throws the message above; the builder's request `context` contains the text of an open pushback note.
- [ ] **Step 2–4:** run → FAIL; implement; run → PASS; `bun run check` → 0.
- [ ] **Step 5: Commit** `feat: the runner`.

### Task 9: Pushback, minimal

**Files:**
- Create: `src/pushback/index.ts`
- Test: `src/pushback/pushback.test.ts`

**Interfaces:**
- Consumes: `Store`, `move`.
- Produces: `pushBack(s: Store, w: Workflow, itemId: number, note: string): number` (opens a pushback on the item's current operator step and moves the item along the `pushback` edge; returns the pushback id);
  `resolveFromBuild(s: Store, itemId: number, build: { pushbacks: { id: number; resolution: string; name: string; reason: string }[] }): void` (records `pushback.resolved` for each listed id that is open on the item);
  `type Pushback = { id: number; note: string; step: string; resolution?: { kind: string; name: string; reason: string } }`.
- In this plan a resolved pushback still needs the operator's approve at `review` to ship; proving checks against the rejected work is plan 2.

- [ ] **Step 1: Failing tests:** push back at `approve` returns the item to `shape` with one open pushback; push back at `review` returns it to `build`; `resolveFromBuild` closes only listed, open, same-item ids; a 300KB note round-trips; `itemState(...).openPushbacks` reflects both.
- [ ] **Step 2–4:** run → FAIL; implement; run → PASS; `bun run check` → 0. The runner calls `resolveFromBuild` after a successful build (add the call and a runner test).
- [ ] **Step 5: Commit** `feat: pushback sends work back`.

### Task 10: The CLI and the role prompts

**Files:**
- Create: `src/cli/main.ts`, `src/cli/commands.ts`, `src/roles/pm.txt`, `src/roles/builder.txt`
- Modify: `package.json` (`"bin": { "igor": "src/cli/main.ts" }`)
- Test: `src/cli/cli.test.ts` (spawns `bun src/cli/main.ts` with `IGOR_STATE_DIR` and `IGOR_CONFIG_DIR` in temp dirs)

**Interfaces:**
- Consumes: everything above.
- Produces the subcommands: `init [path] --gate <name>=<cmd>…`, `idea <text>` (or the text on stdin), `inbox [-p names]`, `show <id>`, `approve <id>`, `push <id> <note>` (or the note on stdin), `retry <id> <reason>` (un-sticks an item, recording why), `work [--once]` (without `--once`: loop, sleeping 10s when idle).
- Exit codes: 0 ok, 1 refused (with one line on stderr saying why), 2 usage.
- Role prompts: `pm.txt` tells the pm to read the repo and the idea, and return a `spec` artifact; `builder.txt` tells the builder to implement the spec on its branch with tests, commit, and, for each open pushback, fix the work and record how it prevents the mistake (impossible, check, or watch with a reason). Each under 60 lines.

- `IGOR_CLAUDE_BIN` overrides the `claude` executable (default `claude` on `PATH`).

- [ ] **Step 1: Failing tests:** in a temp git repo, with `IGOR_CLAUDE_BIN` pointing at a fake `claude` script under `src/cli/fixtures/` that replays recorded stream lines with a canned artifact per role (it reads the role from the prompt file it is given), and makes a one-line commit when it is the builder: `init` then `idea` then `work --once` then `inbox` lists the item at `approve`; `approve` + `work --once` ×3 reaches `review`; `push <id> "too big"` sends it back to `build`; the next build lists the pushback as resolved; `approve` + `work --once` merges into `main`; `show <id>` prints every step and artifact; `approve` on an item not with the operator exits 1; an unknown id exits 1 saying so.
- [ ] **Step 2–4:** run → FAIL; implement; run → PASS; `bun run check` → 0.
- [ ] **Step 5: Commit** `feat: the igor command`.

### Task 11: The command center, basic

**Files:**
- Create: `src/center/index.ts`, `src/center/render.ts`, `src/center/keys.ts`, `src/center/term.ts`
- Modify: `src/cli/main.ts` (`igor` with no arguments opens the center; `-p <names>` filters)
- Test: `src/center/render.test.ts`, `src/center/keys.test.ts`

**Interfaces:**
- Consumes: `operatorInbox`, `itemState`, `move`, `pushBack`, the CLI's retry and show logic (moved into functions both use).
- Produces: `render(view: View, cols: number, rows: number): string[]` (pure; one string per screen line, no escape codes except reverse video for the cursor line);
  `type View = { instance: string; section: "inbox" | "running" | "all"; items: ItemState[]; cursor: number; filter: string; prompt?: { label: string; text: string }; message?: string }`;
  `onKey(view: View, key: string): { view: View; action?: { kind: "approve" | "push" | "retry" | "show" | "quit"; itemId?: number; text?: string } }` (pure).
- `term.ts` is the only file that touches the terminal: raw mode, the alternate screen, cursor hiding, resize, and restoring all of it on exit or crash. Plain escape codes, no libraries.
- Layout: the status strip (`IGOR · <instance>   needs you N · running N · stuck N`), the section tabs, the item list (`[<project>] #<id>  <step>  <age>`, stuck items marked), and the key line (`tab section · a approve · p push back · r retry · enter show · / filter · q quit`). Score and sessions come in later plans.
- `p` and `r` open a one-line prompt for the note or reason; Enter submits, Esc cancels. `enter` shows the item's artifacts and pushbacks in a scrolling view; `q` or Esc returns.

- [ ] **Step 1: Failing tests:** `render` at 80×24 puts the strip on line 0 and the key line on the last line; an item list longer than the screen scrolls to keep the cursor visible; at 40 columns lines are cut, never wrapped; `onKey` moves the cursor with `j`/`k` and the arrow keys and clamps at the ends; `a` on an item with the operator returns an `approve` action and on any other item returns a message instead; `p`, typing `too big` and Enter returns `push` with that text; Esc in a prompt returns no action; `/` then `bot` filters to projects containing `bot`; `tab` cycles the sections.
- [ ] **Step 2–4:** run → FAIL; implement; run → PASS; `bun run check` → 0.
- [ ] **Step 5: By hand:** open `igor` in a real terminal on the Task 10 test state, resize it, approve and push back, quit, and confirm the shell is left exactly as it was.
- [ ] **Step 6: Commit** `feat: the command center, basic`.

### Task 12: First real run

- [ ] **Step 1:** The operator creates the agent token (`claude setup-token`) and saves it to `$IGOR_CONFIG_DIR/claude-token`, mode 600.
- [ ] **Step 2:** On a throwaway repo with one test, run `igor init`, an `igor idea` for a one-line change, and `igor work` in one terminal and `igor` in another, with the operator approving at both stops and pushing back once from the command center.
- [ ] **Step 3:** Expected: the item merges; `igor show` lists both runs, the pushback and its resolution; the run logs exist under the state dir. Anything that went wrong becomes an item for Igor once it can take one, or a fix here with a test first.
- [ ] **Step 4: Commit** any fixes; the plan is done when this run completes cleanly.
