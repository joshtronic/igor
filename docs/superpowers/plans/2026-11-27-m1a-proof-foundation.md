# M1a: Proof Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every LLM call Igor makes goes through a model adapter, writes a fail-closed ledger row, and can only use a prompt that has passed its eval suite and been signed off by the scientist. The milestone ends with one real suite (risk-tier judge) mined from v1 history, hand-labeled, and graded across Jev and Claude Haiku.

**Architecture:** A bash CLI (`bin/igor`) dispatches to sourced libraries in `lib/`. State is one SQLite database with numbered SQL migrations. Model adapters are shell files implementing a fixed function contract, verified by a shared contract test suite. The eval runner reads suite directories in `evals/`, runs cases across a matrix of (adapter, model, effort) configs with repeats, caches responses by content hash, and records results. A prompt gate refuses any prompt hash without a passing result and the scientist's sign-off.

**Tech Stack:** bash ≥ 5.2, sqlite3, jq, curl, git, coreutils (`sha256sum`), bats-core (tests), shellcheck (lint). All Debian packages. Claude Code CLI (`claude -p`) and the TypeSafe System One API (Jev).

**Spec:** `docs/superpowers/specs/2026-11-27-igor-v2-design.md` (sections 4, 6.2, 6.3, 6.6, 6.8, 6.15, 7). M1b (GitHub App, forge adapter, engineer henchman on igor.bot, cockpit) is a separate plan written after this one lands. Deferred from M1 to M1b on purpose: the CLI upgrade lane; the **turn-eval path** (needs the sandbox and worktrees the engineer henchman brings), subscription usage-window tracking, and scheduled drift runs (nightly canary / weekly full).

## Global Constraints

- License GPL-3.0. Public repo is generic: no personal names, hostnames or credentials; the human is "the scientist".
- Dependencies are Debian packages only; no npm/node_modules.
- Every remote/mutating step is check-then-act (idempotent).
- Never have a model hand-write JSON around a long body: use label lines plus a `===BODY===` sentinel; the harness builds JSON.
- No code default for any model name. Model names come from suite/config files; unset is an error.
- Claude calls: strip `ANTHROPIC_API_KEY` from the child env (subscription billing); `--bare` is forbidden (it ignores the subscription login).
- Claude calls run with an isolated `CLAUDE_CONFIG_DIR` (no user plugins, hooks, skills, memory, MCP), plus `--strict-mcp-config --no-session-persistence --tools ""` for calls.
- Claude CLI version is pinned in config (`IGOR_CLAUDE_VERSION`); a mismatch refuses to run.
- No secrets in any model call's environment except what that adapter needs.
- The ledger fails closed: a model invocation without a finished ledger row is an alarm.
- An LLM-shaped component may not run without a passing eval for its current content hash and the scientist's sign-off ("apprentice" state; "trusted" after N graded real tasks — N configured, default 10).
- Paths: state `${IGOR_STATE_DIR:-$HOME/.local/state/igor}`, config `${IGOR_CONFIG:-$HOME/.config/igor/igor.conf}` (KEY=value lines). Names use "igor", never "agent" (v1 runs side by side).
- Commits: conventional prefixes; failing tests committed before implementation (`test:` then `feat:`).

## Review Focus

1. **Claude returns a usage-limit or auth failure** (text in `.result` with `is_error: true`): the call must fail with kind `limit`/`auth`, the ledger row must be finished with `ok=0` and that kind, and nothing retries in a loop. → test in Task 5.
2. **A model process is killed mid-call** (timeout, SIGTERM): the started ledger row stays open, and `igor ledger check` reports it once it is older than the timeout. → test in Task 7.
3. **Model output with labels but a truncated or missing head** (v1's output-budget starvation): the parser must reject it, not return a partial record. → test in Task 3.
4. **A prompt file edited by one byte after sign-off:** the gate must refuse it (new hash, no sign-off), even though the suite name is unchanged. → test in Task 9.
5. **Eval rerun with nothing changed:** every response comes from cache, zero model calls, zero ledger rows, identical scores. → test in Task 8.

---

## File Structure

```
bin/igor                         CLI dispatcher (subcommands below)
lib/core.sh                      log/die, config load, require_cmd, paths
lib/db.sh                        sqlite wrapper + migration runner
migrations/001_init.sql          schema_version, ledger, prompt_versions, eval_runs, eval_results
lib/labels.sh                    label-line + ===BODY=== parser
lib/model.sh                     model_call/model_judge front door: adapter dispatch + ledger
lib/ledger.sh                    ledger_start/ledger_finish/ledger_check
lib/adapters/model/anthropic.sh  claude -p adapter
lib/adapters/model/jev.sh        TypeSafe System One adapter
lib/adapters/model/fake.sh       deterministic adapter used by tests
lib/gate.sh                      prompt hash gate + sign-off
lib/eval.sh                      suite load, matrix run, cache, grading, report
lib/mine.sh                      v1 history → exam case extraction
lib/label.sh                     interactive labeling CLI
evals/risk-tier/                 first suite: suite.conf, prompt.md, cases.jsonl, labels.jsonl
tests/*.bats                     unit tests per lib
tests/contract/model.bats        contract every model adapter must pass
tests/fakes/{claude,curl}        PATH stubs driven by env vars
tests/fixtures/                  canned outputs, tiny bare repo builder
Makefile                         test, lint
LICENSE                          GPL-3.0 text
README.md                        what Igor is, how to run tests
```

## Interfaces (shared vocabulary)

Model adapter contract — every `lib/adapters/model/<name>.sh` defines:

| Function | Args | Stdout | Return |
|---|---|---|---|
| `<name>_capabilities` | — | space-separated subset of `call judge effort cost tokens` | 0 |
| `<name>_version` | — | adapter/backend version string (e.g. `claude --version`; `jev:<model>` for APIs) | 0 |
| `<name>_call` | `model effort system_file user_file out_dir` | — | 0 ok / 1 fail |
| `<name>_judge` | `model question_file state_file out_dir` | — | 0 ok / 1 fail |

On every invocation the adapter writes into `out_dir`:
- `result.txt`: text result (call) or the chosen label (judge)
- `meta.json`: `{"ok":bool,"kind":"ok|limit|auth|other","cost_usd":num|null,"input_tokens":int|null,"output_tokens":int|null,"latency_ms":int,"confidence":num|null,"probabilities":obj|null,"detail":"..."}`

`effort` is a string (`low|medium|high|max`) or `-` for none. An adapter without `effort` in its capabilities ignores it. Judge questions are `type: choice` with `criteria` as an object `{label: description}` (Jev's shape). Adapters without native typed decisions emulate judge via call + label-line parsing.

---

### Task 1: Skeleton, core library, test harness

**Files:**
- Create: `bin/igor`, `lib/core.sh`, `Makefile`, `LICENSE`, `README.md`, `.gitignore`, `tests/core.bats`, `tests/helpers.bash`

**Interfaces:**
- Produces: `igor_load_config` (sources `$IGOR_CONFIG` if present, exports `IGOR_STATE_DIR` with default), `log MSG...` (stderr, prefix `[igor]`), `die MSG...` (log + exit 1), `require_cmd CMD...` (die naming the first missing one), `igor_root` (echo repo root resolved from `bin/igor`). `bin/igor <sub> [args]` sources `lib/*.sh` and calls `cmd_<sub>`; unknown subcommand → usage on stderr, exit 2. `tests/helpers.bash` provides `setup_igor` (temp `IGOR_STATE_DIR`, temp `IGOR_CONFIG`, `PATH=tests/fakes:$PATH`).

- [ ] **Step 1: Write the failing tests** in `tests/core.bats`:
  - `@test "unknown subcommand exits 2 with usage"` → `run bin/igor nope`; `[ "$status" -eq 2 ]`; `[[ "$output" == *"usage: igor"* ]]`
  - `@test "config file values are loaded"` → write `IGOR_STATE_DIR=/tmp/x-$$` to `$IGOR_CONFIG`; source `lib/core.sh`; `igor_load_config`; `[ "$IGOR_STATE_DIR" = "/tmp/x-$$" ]`
  - `@test "state dir defaults under XDG state"` → unset `IGOR_STATE_DIR`, no config; `[ "$IGOR_STATE_DIR" = "$HOME/.local/state/igor" ]`
  - `@test "require_cmd names the missing command"` → `run require_cmd jq definitely-not-a-cmd`; `[ "$status" -eq 1 ]`; `[[ "$output" == *"definitely-not-a-cmd"* ]]`
- [ ] **Step 2: Run** `bats tests/core.bats` — Expected: FAIL (files missing).
- [ ] **Step 3: Implement** `bin/igor`, `lib/core.sh`, `tests/helpers.bash`. `Makefile`: `test:` runs `bats tests tests/contract`; `lint:` runs `shellcheck -x bin/igor lib/*.sh lib/adapters/*/*.sh tests/fakes/*`. `LICENSE`: GPL-3.0 full text. `.gitignore`: `/tmp/`, `*.db`. `README.md`: two paragraphs (what Igor is, `make test`/`make lint`, deps list from Tech Stack).
- [ ] **Step 4: Run** `make test lint` — Expected: PASS, shellcheck clean.
- [ ] **Step 5: Commit** — `test: core CLI and config` then `feat: igor CLI skeleton and core library`.

### Task 2: SQLite state and migrations

**Files:**
- Create: `lib/db.sh`, `migrations/001_init.sql`, `tests/db.bats`

**Interfaces:**
- Consumes: `igor_load_config`, `die`.
- Produces: `db_path` (echo `$IGOR_STATE_DIR/igor.db`), `db_exec SQL` (run, die on error), `db_query SQL` (stdout as JSON array via `sqlite3 -json`; `[]` when empty), `db_migrate` (apply every `migrations/NNN_*.sql` with NNN > `schema_version.version`, each in one transaction, recording the version). `igor db migrate` → `cmd_db migrate`. Every `db_*` call sets `PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;`. Values passed into SQL go through `db_quote STR` (single-quote escaping) — no unescaped interpolation anywhere.
- Schema (`001_init.sql`):
  - `schema_version(version INTEGER NOT NULL)`
  - `ledger(id INTEGER PRIMARY KEY, started_at TEXT NOT NULL, finished_at TEXT, adapter TEXT NOT NULL, model TEXT NOT NULL, effort TEXT, role TEXT NOT NULL, ref TEXT, ok INTEGER, kind TEXT, cost_usd REAL, input_tokens INTEGER, output_tokens INTEGER, latency_ms INTEGER, plan TEXT, pid INTEGER, timeout_s INTEGER NOT NULL)`
  - `prompt_versions(hash TEXT PRIMARY KEY, suite TEXT NOT NULL, path TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('unproven','apprentice','trusted')), signed_off_at TEXT, graded_tasks INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)`
  - `eval_runs(id INTEGER PRIMARY KEY, suite TEXT NOT NULL, prompt_hash TEXT NOT NULL, adapter TEXT NOT NULL, model TEXT NOT NULL, effort TEXT, split TEXT NOT NULL, repeats INTEGER NOT NULL, started_at TEXT NOT NULL, finished_at TEXT, score REAL, passed INTEGER, cost_usd REAL, input_tokens INTEGER, output_tokens INTEGER, latency_ms_p50 INTEGER)`
  - `eval_results(run_id INTEGER NOT NULL REFERENCES eval_runs(id), case_id TEXT NOT NULL, repeat INTEGER NOT NULL, expected TEXT, got TEXT, correct INTEGER, confidence REAL, cached INTEGER NOT NULL, PRIMARY KEY(run_id, case_id, repeat))`

- [ ] **Step 1: Write the failing tests:** `"migrate creates schema at version 1"` (query `SELECT version FROM schema_version` → `[{"version":1}]`); `"migrate twice is a no-op"` (second run exits 0, version still 1, ledger row count unchanged); `"db_quote survives quotes"` (insert `role` = `it's "x"`, read it back identical); `"bad SQL dies non-zero"`.
- [ ] **Step 2: Run** `bats tests/db.bats` — Expected: FAIL.
- [ ] **Step 3: Implement** `lib/db.sh` and the migration.
- [ ] **Step 4: Run** `make test lint` — Expected: PASS.
- [ ] **Step 5: Commit** — `test: db migrations` / `feat: sqlite state with migrations`.

### Task 3: Label-line parser

**Files:**
- Create: `lib/labels.sh`, `tests/labels.bats`, `tests/fixtures/labels/{good.txt,good-nobody.txt,truncated-head.txt,dup-label.txt,preamble.txt}`

**Interfaces:**
- Produces: `labels_parse FILE REQUIRED_KEYS...` → stdout JSON object `{key: value, ..., "body": "..."}`; exit 1 with a stderr reason when any required key is missing, a key repeats, or the first non-blank line is not a `KEY: value` label. Format: lines `^[A-Z][A-Z0-9_]*: ` until a line exactly `===BODY===`; everything after is `body` verbatim (absent sentinel → `body` is `""`). Leading blank lines are allowed; any other preamble is rejected. JSON is built with `jq -n --arg`, never by string concatenation. Also `labels_choice FILE KEY ALLOWED...` → echo the value if it is in ALLOWED, else exit 1.

- [ ] **Step 1: Write the failing tests:**
  - `good.txt` (`VERDICT: low` / `REASON: docs only` / `===BODY===` / two lines) → `.VERDICT=="low"`, `.body` equals the two lines exactly.
  - `good-nobody.txt` → `.body==""`.
  - `truncated-head.txt` starts mid-sentence (`ly the change touches billing.` then `REASON: x`) → exit 1, stderr contains `preamble`.
  - `dup-label.txt` → exit 1, stderr contains `duplicate`.
  - `preamble.txt` (`Sure! Here you go:` then labels) → exit 1.
  - missing required `VERDICT` → exit 1, stderr contains `VERDICT`.
  - `labels_choice` with `VERDICT: urgent` and allowed `low medium high` → exit 1.
- [ ] **Step 2: Run** `bats tests/labels.bats` — Expected: FAIL.
- [ ] **Step 3: Implement** `lib/labels.sh`.
- [ ] **Step 4: Run** `make test lint` — Expected: PASS.
- [ ] **Step 5: Commit** — `test: label-line parser` / `feat: label-line parser with sentinel body`.

### Task 4: Model contract, fake adapter, contract test suite

**Files:**
- Create: `lib/adapters/model/fake.sh`, `tests/contract/model.bats`, `tests/contract/run-contract.sh`

**Interfaces:**
- Produces: the contract table above, made executable. `tests/contract/model.bats` reads `ADAPTER` (default `fake`) and sources `lib/adapters/model/$ADAPTER.sh`; adapter-specific stubbing comes from `tests/contract/stub-$ADAPTER.bash` if present (sets env for `tests/fakes/*`). `run-contract.sh` runs the suite once per adapter file found. The `fake` adapter: `fake_call` writes `$FAKE_RESULT` (default `fake result`) and meta `{"ok":true,"kind":"ok","cost_usd":0,...}`; `FAKE_FAIL=limit|auth|other` makes it fail with that kind; `fake_judge` picks `$FAKE_CHOICE` or the first criteria key, confidence `0.9`.
- Contract tests (each adapter must pass all):
  - `"capabilities lists call and judge"`
  - `"call writes result.txt and meta.json with required keys"` (`ok kind cost_usd input_tokens output_tokens latency_ms detail` all present; `kind` ∈ `ok limit auth other`)
  - `"judge returns one of the criteria keys"` (question with criteria `{"low":"…","high":"…"}`; `result.txt` ∈ {low, high})
  - `"failure sets ok=false, a kind, and returns 1"` (stub forces failure)
  - `"effort is ignored when unsupported"` (passing `high` to an adapter lacking `effort` still succeeds)
  - `"no ANTHROPIC_API_KEY reaches the child"` (stub records its env; assert absent) — skipped for adapters that spawn no child process

- [ ] **Step 1: Write the failing contract tests** and run `ADAPTER=fake bats tests/contract/model.bats` — Expected: FAIL (no adapter).
- [ ] **Step 2: Implement** `fake.sh` and `run-contract.sh`.
- [ ] **Step 3: Run** `make test lint` — Expected: PASS.
- [ ] **Step 4: Commit** — `test: model adapter contract` / `feat: fake model adapter`.

### Task 5: Anthropic adapter

**Files:**
- Create: `lib/adapters/model/anthropic.sh`, `tests/fakes/claude`, `tests/contract/stub-anthropic.bash`, `tests/anthropic.bats`, `tests/fixtures/claude/{ok.json,limit.json,auth.json,garbage.txt}`

**Interfaces:**
- Consumes: `labels_parse`/`labels_choice` (judge emulation), `require_cmd`.
- Produces: `anthropic_capabilities` → `call judge effort cost tokens`. `anthropic_call model effort system_file user_file out_dir`: verifies `claude --version` matches `IGOR_CLAUDE_VERSION` (mismatch → `ok=false kind=other detail="claude version X != pinned Y"`); runs from a fresh `mktemp -d` cwd with `env -u ANTHROPIC_API_KEY CLAUDE_CONFIG_DIR="$IGOR_STATE_DIR/claude-config"` and flags `-p --model "$model" --system-prompt "$(cat system_file)" --tools "" --strict-mcp-config --no-session-persistence --output-format json`, plus `--effort "$effort"` when not `-`; user prompt on stdin; timeout `IGOR_CALL_TIMEOUT_S` (default 300) via `timeout`. Maps the JSON envelope: `.result` → `result.txt`, `.total_cost_usd` → `cost_usd`, `.usage.input_tokens`/`.usage.output_tokens` → tokens. Classifies failures (non-zero exit, `.is_error==true`, or non-JSON stdout) with v1's patterns: `limit` = `usage limit|rate.?limit|limit (reached|exceeded)|out of extra usage|extra usage`; `auth` = `not logged in|logged out|/login|log in again|oauth|authentication|unauthorized|invalid (api key|bearer)|revoked|credit balance|billing`; else `other`. `anthropic_judge`: builds a system prompt from the question's `instructions` and criteria and requires the reply as label lines `CHOICE: <key>` and `CONFIDENCE: <0-1>`, parsed with `labels_choice`; unparseable → `ok=false kind=other`.
- `tests/fakes/claude`: prints `$FAKE_CLAUDE_VERSION` for `--version`; otherwise appends its argv and env (`env | sort`) to `$FAKE_CLAUDE_LOG`, then prints the file `$FAKE_CLAUDE_OUT` and exits `${FAKE_CLAUDE_RC:-0}`.

- [ ] **Step 1: Write the failing tests** in `tests/anthropic.bats` (contract suite runs separately via `ADAPTER=anthropic`):
  - `"ok envelope maps cost and tokens"` (fixture `ok.json` with `total_cost_usd: 0.0123`, `usage.input_tokens: 812`, `output_tokens: 40` → meta matches)
  - `"usage-limit envelope fails with kind=limit"` (`limit.json`: `is_error: true`, `result: "Claude usage limit reached"`) → return 1, `.kind=="limit"`
  - `"auth failure classified as auth"`
  - `"non-JSON stdout is kind=other, not a crash"` (`garbage.txt`)
  - `"pinned version mismatch refuses to run"` → return 1, `FAKE_CLAUDE_LOG` has no `-p` invocation
  - `"isolated config dir and forbidden flags"` → argv contains `--strict-mcp-config` and `--tools`, never `--bare`; env has `CLAUDE_CONFIG_DIR=$IGOR_STATE_DIR/claude-config`; no `ANTHROPIC_API_KEY` even when it's exported in the test
  - `"effort flag only when given"` → `-` produces no `--effort`
  - `"judge parses CHOICE and CONFIDENCE"` and `"judge rejects a choice outside the criteria"`
- [ ] **Step 2: Run** `bats tests/anthropic.bats && ADAPTER=anthropic bats tests/contract/model.bats` — Expected: FAIL.
- [ ] **Step 3: Implement** the adapter, fake, and stub.
- [ ] **Step 4: Run** `make test lint` — Expected: PASS.
- [ ] **Step 5: Commit** — `test: anthropic adapter` / `feat: anthropic model adapter over claude -p`.

### Task 6: Jev adapter

**Files:**
- Create: `lib/adapters/model/jev.sh`, `tests/fakes/curl`, `tests/contract/stub-jev.bash`, `tests/jev.bats`, `tests/fixtures/jev/{ok.json,429.txt,500.txt}`

**Interfaces:**
- Produces: `jev_capabilities` → `judge` (no `call`, no `effort`). The contract suite treats `call` as required only when listed in capabilities — update `tests/contract/model.bats` so the call tests are skipped when `call` is absent. `jev_judge model question_file state_file out_dir`: reads the key from the file named by `IGOR_JEV_KEY_FILE` (missing or empty → `ok=false kind=auth`); POSTs to `${IGOR_JEV_BASE_URL:-https://api.typesafe.ai}/v1/systemone` with headers `Authorization: Bearer <key>` and `Content-Type: application/json` and body `{"model":M,"state":<state_file JSON>,"questions":{"q":<question_file JSON>}}` built with `jq`. The key reaches curl through `--config` on stdin, never argv. On 429/529, retries up to 4 attempts total, honoring `Retry-After` seconds, else backoff 0.25s·2^(n-1). Maps `.answers.q.choice` → `result.txt`, `.confidence`, `.probabilities`; `cost_usd` null (Jev doesn't report cost; the ledger records tokens null). HTTP status other than 200 → `ok=false`, `kind=auth` for 401/403, else `other`.
- `tests/fakes/curl`: serves the fixture files listed in `$FAKE_CURL_SEQ` (comma-separated `status:file`), one per call, writing the status the way the adapter's `-w '%{http_code}'` expects; logs argv to `$FAKE_CURL_LOG`.

- [ ] **Step 1: Write the failing tests:** `"ok maps choice, confidence, probabilities"`; `"429 then 200 retries once and succeeds"` (`FAKE_CURL_SEQ=429:429.txt,200:ok.json`, two curl calls logged); `"four 429s give up with kind=other"`; `"401 is kind=auth"`; `"missing key file is kind=auth and makes no request"`; `"key never appears in curl argv"`.
- [ ] **Step 2: Run** `bats tests/jev.bats && ADAPTER=jev bats tests/contract/model.bats` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `make test lint` — Expected: PASS.
- [ ] **Step 5: Commit** — `test: jev adapter` / `feat: jev system-one judge adapter`.

### Task 7: Model front door and fail-closed ledger

**Files:**
- Create: `lib/ledger.sh`, `lib/model.sh`, `tests/ledger.bats`, `tests/model.bats`

**Interfaces:**
- Consumes: `db_exec`, `db_query`, `db_quote`, adapter contract.
- Produces:
  - `ledger_start adapter model effort role ref timeout_s` → echo the new ledger id (row with `started_at`, `pid=$$`; `plan` stays NULL in M1a — plan tracking is a later dated history, not config).
  - `ledger_finish id meta_json` → sets `finished_at`, `ok`, `kind`, cost, tokens, latency from meta.
  - `ledger_check` → stdout one line per open row whose `started_at` is older than `timeout_s + 60` (format `OPEN <id> <role> <adapter>/<model> started <ts>`); exit 1 if any, 0 if none. `igor ledger check` → `cmd_ledger check`.
  - `model_call role ref adapter model effort system_file user_file out_dir` and `model_judge role ref adapter model question_file state_file out_dir`: source the adapter, refuse with exit 2 if the capability is missing, `ledger_start`, invoke, `ledger_finish` (on both success and failure), return the adapter's status. An empty `model` → `die "model not set"` (no defaults). These are the only functions anything else may use to reach a model.

- [ ] **Step 1: Write the failing tests:**
  - `"every call writes a finished ledger row"` (fake adapter; one row, `ok=1`, `finished_at` not null)
  - `"failed call still finishes its row"` (`FAKE_FAIL=limit` → `ok=0`, `kind='limit'`)
  - `"killed call leaves an open row that ledger_check reports"` (insert a started row with `started_at` 10 minutes ago and `timeout_s=60`; `run ledger_check` → status 1, output contains `OPEN`)
  - `"fresh open row within its timeout is not reported"`
  - `"empty model dies before touching the ledger"`
  - `"judge on a call-only capability exits 2"`
- [ ] **Step 2: Run** `bats tests/ledger.bats tests/model.bats` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `make test lint` — Expected: PASS.
- [ ] **Step 5: Commit** — `test: ledger and model front door` / `feat: fail-closed ledger and model front door`.

### Task 8: Eval suites and the matrix runner

**Files:**
- Create: `lib/eval.sh`, `tests/eval.bats`, `tests/fixtures/evals/toy/{suite.conf,prompt.md,question.json,cases.jsonl,labels.jsonl}`

**Interfaces:**
- Consumes: `model_judge`, `model_call`, `db_*`, `labels_parse`.
- Suite directory format:
  - `suite.conf` (KEY=value): `KIND=judge|call`, `ROLE=<role>`, `PASS_SCORE=<0-1>`, `REPEATS=<int, default 3>`, and one or more `MATRIX=<adapter>:<model>:<effort|->` lines.
  - `prompt.md`: the prompt. Judge suites put the question in `question.json` (`{"type":"choice","instructions":...,"criteria":{...}}`); the prompt hash covers `prompt.md` plus `question.json` when present.
  - `cases.jsonl`: `{"id":..., "state":{...}}` per line (`state` is the case input).
  - `labels.jsonl`: `{"id":..., "split":"dev|test", "labeler":"<id>", "answer":"<label>"}`.
- Produces:
  - `eval_prompt_hash SUITE_DIR` → sha256 of the prompt files' contents.
  - `eval_run SUITE_DIR SPLIT [MATRIX_FILTER]` → for each matrix entry: insert `eval_runs`; for each labeled case in SPLIT × REPEATS, look up the cache at `$IGOR_STATE_DIR/eval-cache/<sha256(adapter|adapter_version|model|effort|prompt_hash|case_state|repeat)>/` (`adapter_version` comes from a new contract function `<name>_version`, e.g. the pinned `claude --version`; a CLI upgrade must never be masked by cached results); on a hit reuse `result.txt`/`meta.json` with `cached=1`, otherwise call `model_judge`/`model_call` with role `eval:<ROLE>` and store the result in the cache. Insert `eval_results`. Set the run's `score` (correct / total), `passed` (score ≥ PASS_SCORE and no repeat failed with `kind` ≠ ok), and its cost, token and latency totals. Exactly one labeler per suite is required (cuppa rule: mixing labelers mixes rules); more than one → die naming both.
  - `eval_report SUITE_DIR` → table to stdout, one row per (adapter, model, effort) for the latest run on the current prompt hash: `score pass cost tokens p50ms`, sorted by passed desc, then cost asc. The cheapest passing row is marked `◀ cheapest passing`.
  - CLI: `igor eval run <suite> [--split dev|test] [--only adapter:model]`, `igor eval report <suite>`.

- [ ] **Step 1: Write the failing tests** (toy suite, fake adapter, `MATRIX=fake:a:-` and `MATRIX=fake:b:-`):
  - `"run scores against labels"` (`FAKE_CHOICE=low`, labels 3 low / 1 high → score 0.75)
  - `"repeats multiply results"` (`REPEATS=3` → 12 `eval_results` rows per run)
  - `"second identical run is fully cached"` → zero new ledger rows; every result `cached=1`; same score
  - `"editing prompt.md busts the cache" and `"a different adapter version busts the cache"`` → new ledger rows appear
  - `"two labelers is an error"`
  - `"a failed repeat fails the run even at a high score"`
  - `"report marks cheapest passing config"` (stub costs: `a`=0.02, `b`=0.01, both passing → `b` marked)
- [ ] **Step 2: Run** `bats tests/eval.bats` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `make test lint` — Expected: PASS.
- [ ] **Step 5: Commit** — `test: eval runner` / `feat: eval matrix runner with response cache`.

### Task 9: Prompt gate and sign-off

**Files:**
- Create: `lib/gate.sh`, `tests/gate.bats`

**Interfaces:**
- Consumes: `eval_prompt_hash`, `db_*`.
- Produces:
  - `gate_status SUITE_DIR` → echo `unproven|apprentice|trusted` for the current hash (`unproven` when no row exists).
  - `gate_signoff SUITE_DIR` → requires a passing `eval_runs` row on the `test` split for the current hash, prints that run's report and asks `Sign off <suite> @ <hash12>? [y/N]` on the TTY, and on `y` upserts `prompt_versions` with `state='apprentice'` and `signed_off_at`. No passing run → exit 1 with `no passing test-split run for <hash12>`. Idempotent: signing an already-apprentice hash again changes nothing.
  - `gate_require SUITE_DIR` → exit 0 when apprentice/trusted for the current hash, else exit 3 with `prompt <suite> @ <hash12> is <state>: run evals and sign off`. Henchmen (M1b) and judges call this before using any prompt.
  - `gate_record_graded SUITE_DIR` → increments `graded_tasks` and promotes to `trusted` when it reaches `IGOR_TRUST_AFTER` (default 10).
  - CLI: `igor eval signoff <suite>`, `igor eval status <suite>`.

- [ ] **Step 1: Write the failing tests:** `"unproven prompt is refused"` (exit 3); `"signoff without a passing test run is refused"`; `"signoff after passing run makes it apprentice"` (feed `y` via `run bash -c '... <<< y'`); `"one-byte edit after signoff is refused again"` (append a space to `prompt.md` → `gate_require` exit 3, status `unproven`); `"graded tasks promote to trusted at threshold"` (`IGOR_TRUST_AFTER=2`).
- [ ] **Step 2: Run** `bats tests/gate.bats` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `make test lint` — Expected: PASS.
- [ ] **Step 5: Commit** — `test: prompt gate` / `feat: prompt gate with scientist sign-off`.

### Task 10: Mine v1 history into exam cases

**Files:**
- Create: `lib/mine.sh`, `tests/mine.bats`, `tests/fixtures/make-bare-repo.sh`

**Interfaces:**
- Produces: `mine_prs REPO_GIT_DIR REPO_NAME` → JSONL on stdout, one case per `refs/pull/<n>/head` whose head commit is reachable from the default branch (i.e. it merged): `{"id":"<repo>#<n>","repo":..., "pr":n, "head":sha, "base":<merge-base of head and its first-parent merge>, "merge":sha|null, "subject":<head commit subject>, "files":[paths], "diffstat":"+A -D in F files"}`. Unmerged PRs are skipped and counted on stderr (`skipped N unmerged`). Works on bare repos (Forgejo backups) and on normal clones. CLI: `igor mine prs <git-dir> <name> >> evals/<suite>/cases.jsonl`. Re-running and de-duplicating by `id` is the caller's job: `igor mine prs` takes `--into <suite>` to append only ids not already present.
- `tests/fixtures/make-bare-repo.sh DIR` builds a tiny repo with main plus two PR refs (one merged via a merge commit, one unmerged) and a bare clone that keeps `refs/pull/*`.

- [ ] **Step 1: Write the failing tests:** `"merged PR becomes a case with base/head/merge"`; `"unmerged PR is skipped and counted"`; `"files and diffstat match git"`; `"--into skips ids already present"`.
- [ ] **Step 2: Run** `bats tests/mine.bats` — Expected: FAIL.
- [ ] **Step 3: Implement** with `git for-each-ref refs/pull`, `git merge-base --is-ancestor`, `git log --merges --ancestry-path`, `git diff --name-only/--shortstat`.
- [ ] **Step 4: Run** `make test lint` — Expected: PASS.
- [ ] **Step 5: Commit** — `test: v1 history mining` / `feat: mine merged PRs into exam cases`.

### Task 11: Labeling CLI

**Files:**
- Create: `lib/label.sh`, `tests/label.bats`

**Interfaces:**
- Consumes: suite format from Task 8.
- Produces: `igor label <suite> --labeler <id> --choices "low medium high"` shows each case in `cases.jsonl` that has no label yet (id, subject, diffstat, the first 20 file paths), reads one key per case (`1..n` for the choices, `s` skip, `q` quit), and appends to `labels.jsonl` with `split` assigned deterministically: `test` when the first hex digit of sha256(id) < 8, else `dev`. Progress `[12/80]`. Quitting keeps everything labeled so far. Non-interactive input (piped) works the same way, which is how the tests drive it.

- [ ] **Step 1: Write the failing tests:** `"labels append with labeler and split"` (pipe `1\n3\n`); `"already-labeled cases are skipped"`; `"split is deterministic for an id"`; `"q stops and keeps prior labels"`.
- [ ] **Step 2: Run** `bats tests/label.bats` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `make test lint` — Expected: PASS.
- [ ] **Step 5: Commit** — `test: labeling CLI` / `feat: interactive labeling for eval suites`.

### Task 12: First real suite — risk-tier judge (live acceptance)

**Files:**
- Create: `evals/risk-tier/{suite.conf,prompt.md,question.json}`, `docs/evals.md`
- Data (private, never in this repo): `$IGOR_EVAL_DATA_DIR/risk-tier/{cases,labels}.jsonl`, kept in the private `igor-datasets` repo (revised: case data from private repos must not be public)

**Interfaces:**
- Consumes: everything above.
- `suite.conf`: `KIND=judge`, `ROLE=judge:risk-tier`, `PASS_SCORE=0.8`, `REPEATS=3`, `MATRIX=jev:<model from IGOR_JEV_MODEL at authoring time>:-`, `MATRIX=anthropic:haiku:-`, `MATRIX=anthropic:sonnet:low`. Model names are written into the file explicitly; there is no fallback.
- `question.json`: `type: choice`, `instructions`: "How risky is this merged change to the product it ships in, judging by its subject, files and size?", criteria: `low` (docs, copy, content, styling, tests only, additive and isolated), `medium` (ordinary feature or fix logic), `high` (billing/payments, auth, data deletion or migration, deploy/CI config, security-sensitive paths).
- Case `state` = the mined case minus `head/base/merge` shas (subject, files, diffstat, repo).
- `docs/evals.md`: suite format, labeling, running, sign-off, how to read the report.

- [ ] **Step 1: Mine cases** from the Forgejo-era backups and v1 host mirrors: `igor mine prs <git-dir> <name> --into risk-tier` for igor.bot, certifiedtradejobs.com, ginpop.com, idolidle.com and distillery (≈ 200 to 550 cases). Verify: `wc -l evals/risk-tier/cases.jsonl` ≥ 200.
- [ ] **Step 2: Scientist labels** at least 80 cases: `igor label risk-tier --labeler scientist --choices "low medium high"`. Verify: `jq -s 'group_by(.split)|map({(.[0].split):length})|add' evals/risk-tier/labels.jsonl` shows both `dev` and `test` ≥ 30.
- [ ] **Step 3: Run the dev split** across the matrix: `igor eval run risk-tier --split dev`, then `igor eval report risk-tier`. Expected: a report row per matrix entry with non-null score and cost, and `igor ledger check` exits 0.
- [ ] **Step 4: Iterate on `prompt.md`/`question.json`** on dev only until at least one config passes. Each edit is a new hash; earlier runs stay in the database as history.
- [ ] **Step 5: Run the test split once:** `igor eval run risk-tier --split test`. Expected: at least one passing config. Rerun the same command and confirm the report is identical with zero new ledger rows (cache check).
- [ ] **Step 6: Scientist signs off:** `igor eval signoff risk-tier`, then `igor eval status risk-tier` → `apprentice`.
- [ ] **Step 7: Commit** — `feat: risk-tier judge suite with v1-mined cases` (suite files, cases, labels, docs/evals.md).

---

## Preconditions (scientist)

- Install on the agents box (Debian): `bats shellcheck sqlite3 jq curl git`. Bash 5.2 is already present on Debian 13.
- Install on the dev laptop if you're running tests there: `brew install bash bats-core shellcheck`. Real verification happens on the box.
- Create the v2 Unix user (any name; v1 keeps `igor`/"agent" paths). Install the pinned `claude` CLI for it and run `claude setup-token`.
- Put the Jev API key in a file (mode 600) and point `IGOR_JEV_KEY_FILE` at it in `~/.config/igor/igor.conf`. Set `IGOR_JEV_MODEL`, `IGOR_CLAUDE_VERSION` and `IGOR_CLAUDE_TOKEN_FILE`.
- Make the Forgejo backups and v1 host mirrors readable by the v2 user (copy or read-only mount) for Task 12.
