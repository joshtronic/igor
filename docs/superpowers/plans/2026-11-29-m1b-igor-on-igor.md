# M1b: Igor Working on Igor, Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Igor picks up an `igor`-labelled issue on its own repo, has an
engineer agent build it test-first in a rootless Podman sandbox, opens a PR,
waits for the operator's approval, merges, deploys itself and verifies.

**Architecture:** A systemd user timer runs `igor tick`. The tick reads
GitHub through a forge adapter, authenticated as the Igor GitHub App, and
moves one item per repo through a minimal spine. Strict by default: the You
stage is never skipped. The engineer is a `claude -p` turn in a Podman
container that sees only a fresh clone. The harness takes the agent's work
back as a `git bundle` (pure data), and never runs git inside an
agent-touched directory. The engineer prompt is gated like every LLM
component: an exam (a turn eval replaying v2's own merged PRs, graded by
held-back tests) must pass, and the operator must sign off.

**Tech Stack:** bash 5.2+, curl, jq, sqlite3, git, openssl (JWT RS256),
podman 5 (rootless), systemd user units, bats, shellcheck. Claude CLI pinned
(`IGOR_CLAUDE_VERSION`).

**Spec:** `docs/superpowers/specs/2026-11-27-igor-v2-design.md` (§6.2 State,
§6.3 Adapters, §6.4 Spine and autonomy ramp, §6.6 Context, §6.8 Evals, §6.14
Security, §7 Milestones)

## Global Constraints

- Debian-packaged tools only; no npm, no new languages.
- Secrets live in mode-600 files, read at use; never on any argv, never in
  an agent's environment except `CLAUDE_CODE_OAUTH_TOKEN` inside the sandbox.
  `ANTHROPIC_API_KEY` is never set there.
- The harness does every outward action (push, comment, label, merge) with
  a freshly minted App installation token.
- No model-written JSON: model output is label lines plus `===BODY===`.
- Everything fails closed: no ledger row means no model call; no passing
  gate means no engineer turn.
- Prompts never ask for reasoning; they ask for actions taken, evidence and
  state. Framing is honest: the work is reviewed.
- Public repo: generic language ("the operator"), no names, hostnames or
  credentials. Eval data stays in `IGOR_EVAL_DATA_DIR` (private).
- Every remote mutation is check-then-act (idempotent; a crashed tick can
  re-run safely).
- One agent is one process. No Claude Code subagents.
- Strict by default: the earned-rules list is empty. Every PR waits for an
  operator APPROVED review on its exact head SHA.
- Matched baselines: every exam run starts from the identical commit in a
  fresh clone.
- TDD: failing tests committed first (`test:`), implementation separately
  (`feat:`/`fix:`).

## Operator preconditions

1. GitHub App registered and installed on the `igor` repo (in progress):
   App ID, installation ID, key at `~/.config/igor/github-app.pem`.
2. Config on the box: `IGOR_GITHUB_APP_ID`, `IGOR_GITHUB_OWNERS`,
   `IGOR_GITHUB_APP_KEY_FILE`, `IGOR_OPERATOR_LOGIN` (the operator's GitHub
   login).
3. Linger is already on for the Igor user (checked), so systemd user timers
   run without a login.

## Order: critical path first

Build Tasks 1, 2, 3, 4, 5, 6, 7 (lean), 8 (one model, no step cap, about 20 accepted tickets, operator sign-off), 9, then 11. Igor then starts working on its own backlog.

Deferred, as Igor's own tickets or overnight research:
- Task 10 (shadow risk-tier)
- Task 12 (`igor setup`)
- the exam's research rows (Opus, Haiku), stepped bursts, compound tickets, the big-vs-split experiment and README publishing
- the HUD, `igor state`, the quiz

## Rulings made while planning

- **Network, M1b: default-deny egress from day one.** The agent container
  joins only an internal Podman network (`igor-agents`, created with
  `--internal`, no outside route). A proxy container, `igor-egress`
  (tinyproxy installed inside its own image, so nothing on the host), sits on
  that network and the default one. It allows CONNECT only to hosts on an
  allowlist: `api.anthropic.com`, plus whatever the repo's `.igor/config`
  declares in `EGRESS_HOSTS` (e.g. `registry.npmjs.org`). Agents never need
  GitHub: the harness does all fetching and pushing. Claude runs with
  `HTTPS_PROXY` set and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`. Denied
  requests are logged so the list can be tuned from evidence.
- **The engineer covers Tests + Built in one turn** (§6.5 assigns both
  stages to the engineer). Scout, Broken and Reviewed are skipped (§7 item
  5). The harness checks both stages deterministically afterwards.
- **"Deployed" for Igor itself** = the box checkout (`~/igor`) is
  fast-forwarded to the merge SHA, and `git rev-parse HEAD` equals it.
  **"Verified"** = `make test lint` passes on that SHA in a fresh sandbox.
  Each repo's `.igor/config` declares its own commands.
- **Exam tickets** are the merged PR's title and body. The held-back tests
  are the PR's changes under `tests/`. The grade is `make test lint` passing
  after the held-back tests are overlaid on the agent's result.
- **Engineer prompt location:** `evals/engineer/prompt.md` (the suite sits
  next to it, like risk-tier). The move to the `skills` repo comes later.

## Review Focus

1. **Agent-controlled git state running on the harness side.** A planted
   `.git/hooks/*` or `core.fsmonitor` in the agent's clone must never
   execute as the Igor user. The harness imports only the bundle (Task 4
   test).
2. **Authorization by label.** An `igor` label applied by anyone but the
   operator or the App, or an issue authored by a non-collaborator, is
   ignored and never claimed (Task 3 test).
3. **An approval on a stale commit.** An APPROVED review on an older head
   SHA must not merge. The merge call pins the SHA (Task 3 and Task 9
   tests).
4. **A crash mid-stage, or overlapping ticks.** A second tick exits on the
   lock. A re-run reuses the existing PR, branch and status comment instead
   of duplicating them (Task 9 test).
5. **Leaks into the sandbox.** No App token, operator key or held-back test
   in the container's argv, environment or mounts; the OAuth token arrives
   only as a Podman secret (Task 5 and Task 7 tests).

---

### Task 1: State tables for projects, items, events, handoffs and shadow calls

**Files:**
- Create: `migrations/010_spine.sql`, `lib/items.sh`
- Modify: `bin/igor` (source `items.sh`)
- Test: `tests/items.bats`

**Interfaces:**
- Produces:
  - Tables:
    - `projects(repo TEXT PK, onboarded_at, default_branch)`
    - `items(id PK, repo, issue INT, stage TEXT, branch, pr INT, head_sha, rounds INT DEFAULT 0, spend_usd REAL DEFAULT 0, updated_at, UNIQUE(repo, issue))`
    - `item_events(id PK, item_id, at, kind, detail, source)`: `source` is `igor` or `github` (imported from the issue timeline). Append-only; a trigger blocks UPDATE and DELETE
    - `items` also gets `origin` (`started` or `adopted`)
    - `handoffs(id PK, item_id, at, stage, status, summary, body)`
    - `shadow_decisions(id PK, repo, pr INT, head_sha, suite, member, choice, confidence, ledger_id, at)`
    - `approvals(id PK, item_id, sha, channel, at)`
  - Functions:
    - `item_claim REPO ISSUE` → echoes the item id (idempotent)
    - `item_get ID` → JSON row
    - `item_set ID FIELD VALUE`
    - `item_event ID KIND DETAIL`
    - `item_active REPO` → id or empty (stage not in `done`/`parked`)
    - `handoff_save ID STAGE STATUS SUMMARY BODY_FILE`
    - `handoff_last ID` → JSON
- Stages, in order: `shaped tests_built pr_open you merged deployed verified done`, plus `parked`.

- [ ] **Step 1: Write the failing tests** in `tests/items.bats`:
  - `an adopted item records origin adopted and github-sourced events`.
  - `item_claim is idempotent`: two claims of (o/r, 5) return the same id; `items` has 1 row with stage `shaped`.
  - `item_events is append-only`: an UPDATE or DELETE on `item_events` fails (`run db_exec ...; [ "$status" -ne 0 ]`).
  - `item_active ignores done and parked`.
  - `item_set refuses an unknown field` (allowlist: stage, branch, pr, head_sha, rounds, spend_usd).
  - `handoff_last returns the newest handoff`.
- [ ] **Step 2:** `bats tests/items.bats` → FAIL (`item_claim: command not found`).
- [ ] **Step 3:** Write the migration and `lib/items.sh`, quoting via `db_quote`. Field names come only from the allowlist.
- [ ] **Step 4:** `bats tests/items.bats` → PASS; `make test lint` green.
- [ ] **Step 5:** Commit `test:` then `feat: spine state (projects, items, append-only events, handoffs, shadow decisions)`.

### Task 2: GitHub App auth

**Files:**
- Create: `lib/adapters/forge/github.sh` (auth part)
- Modify: `Makefile` (lint `lib/adapters/*/*.sh` already covers it)
- Test: `tests/github-auth.bats`, `tests/fixtures/github/`

**Interfaces:**
- Produces:
  - `github_jwt`: echoes an RS256 JWT with `iat=now-60`, `exp=now+540` and `iss=$IGOR_GITHUB_APP_ID`, signed with `openssl dgst -sha256 -sign "$IGOR_GITHUB_APP_KEY_FILE"`, base64url.
  - `github_token REPO`: an installation token for the installation that covers REPO. The installation is resolved with the JWT via `GET /repos/REPO/installation` and refused unless the installation's account is in `IGOR_GITHUB_OWNERS` (space-separated logins; this guards against installs by strangers if the App is ever made public). The token comes from `POST /app/installations/ID/access_tokens`, cached per installation at `$IGOR_STATE_DIR/github-token-ID` (mode 600, with `expires_at`) and refreshed when under 5 minutes remain. Igor can then span several accounts and orgs, one installation each. Every caller below passes REPO.
  - `github_api METHOD PATH [BODY_FILE]`: response body on stdout; HTTP status in `$GITHUB_STATUS` (global); returns 1 on non-2xx. The token goes to curl via `--config -` (stdin). Base URL `IGOR_GITHUB_API` (default `https://api.github.com`). Header `X-GitHub-Api-Version: 2022-11-28`.

- [ ] **Step 1: Failing tests** (fake curl, plus a throwaway key from `openssl genrsa 2048` in setup):
  - `jwt verifies with the public key and carries iss/iat/exp`: split on `.`, then `openssl dgst -sha256 -verify pub.pem -signature sig` succeeds; payload `.iss=="123"` and `.exp - .iat == 600`.
  - `token is cached until near expiry`: two `github_token o/r` calls make 1 POST (count the requests in the fake curl log).
  - `an installation on an account outside IGOR_GITHUB_OWNERS is refused`.
  - `an expiring token is refreshed`: a cached `expires_at` 2 minutes out → a new POST.
  - `tokens and the key never appear on argv`: `! grep -q 'ghs_\|BEGIN' "$FAKE_CURL_LOG"` (argv lines only).
  - `a missing key file fails closed` with a message naming the variable.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Base64url = `openssl base64 -A | tr '+/' '-_' | tr -d '='`.
- [ ] **Step 4:** Run → PASS; lint green.
- [ ] **Step 5:** Commit `test:` / `feat: GitHub App auth (JWT via openssl, cached installation token)`.

### Task 3: Forge adapter (GitHub) and its contract suite

**Files:**
- Modify: `lib/adapters/forge/github.sh`
- Create: `tests/contract/forge.bats`, fixtures in `tests/fixtures/github/`
- Modify: `tests/contract/run-contract.sh` (run the forge contract against the github adapter)

**Interfaces:**
- Produces (all `REPO` = `owner/name`):
  - `forge_issues_ready REPO LABEL` (LABEL = `IGOR_LABEL`, default `igor`; the label and the branch prefix are config, not hard-coded): JSON array of `{number, title, body}` for open issues that carry LABEL, where all of these hold:
    - the author is `$IGOR_OPERATOR_LOGIN` or the App's bot login;
    - the label's latest `labeled` event in the timeline has that actor;
    - the body has the headings `## Outcomes` and `## Acceptance`.
  - `forge_status_upsert REPO ISSUE BODY_FILE`: one comment marked `<!-- igor:status -->`, edited in place.
  - `forge_comment REPO NUMBER BODY_FILE`.
  - `forge_pr_open REPO HEAD BASE TITLE BODY_FILE` → PR number. Reuses an open PR with the same head.
  - `forge_pr_state REPO PR` → `{state, merged, head_sha, approved, changes_requested, feedback}`:
    - `approved`: an APPROVED review by the operator whose `commit_id` equals `head_sha`, and no later CHANGES_REQUESTED.
    - `feedback`: the review bodies and inline comments from the operator only.
  - `forge_pr_merge REPO PR SHA`: `PUT .../merge` with `{sha, merge_method:"merge"}`. Returns 1 if GitHub reports a SHA mismatch.
  - `forge_issue_close REPO ISSUE`.
  - `forge_check REPO SHA NAME STATE SUMMARY`: posts a commit status (`igor/approval`, `igor/tests`, ...) on the exact SHA, so it goes stale when new commits land.
  - `forge_bot_login`: the App's `<slug>[bot]` login, from `GET /app` with the JWT, cached.

- [ ] **Step 1: Failing contract tests** in `tests/contract/forge.bats`:
  - `label applied by someone else is ignored`: fixture timeline whose latest `labeled` actor is `mallory` → `[]`.
  - `issue authored by a non-collaborator is ignored`.
  - `issue without the template headings is ignored`.
  - `status comment is edited in place`: an existing marker comment → PATCH, not POST.
  - `pr_open reuses an open PR for the same head`.
  - `approval on an older commit is not approved`: APPROVED with `commit_id` ≠ head → `.approved==false`.
  - `changes requested after approval wins`.
  - `feedback comes only from the operator`.
  - `merge sends the pinned sha` and `merge returns 1 on 409 (sha mismatch)`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement on top of `github_api`, paginating with `per_page=100`, `page=N`, up to 10 pages.
- [ ] **Step 4:** Run → PASS; `make test lint` green.
- [ ] **Step 5:** Commit `test:` / `feat: GitHub forge adapter (label authorization, status comment, PRs pinned to head SHA)`.

### Task 4: Git plumbing: mirror, fresh clones, bundle import, push

**Files:**
- Create: `lib/git.sh`
- Test: `tests/git.bats` (uses `tests/fixtures/make-bare-repo.sh` or a local bare repo built in setup)

**Interfaces:**
- Consumes: `github_token` (Task 2) for the remote only.
- Produces:
  - `git_mirror REPO` → path of the bare mirror `$IGOR_STATE_DIR/mirrors/<owner>__<name>.git`, created or fetched. The remote is `IGOR_GIT_REMOTE_BASE` (default `https://github.com/`) + REPO. The token comes in through `GIT_ASKPASS=lib/git-askpass.sh`, which reads `IGOR_GIT_TOKEN_FILE`.
  - `git_fresh_clone MIRROR REF DIR`: `git clone --no-hardlinks`, then a detached checkout of REF. Sets `user.name`/`user.email` to the bot identity (`IGOR_GIT_NAME`, `IGOR_GIT_EMAIL`). Removes the `origin` remote.
  - `git_bundle_import MIRROR BUNDLE BRANCH BASE_SHA`: runs `git bundle verify` in the mirror and checks BASE_SHA is an ancestor of the bundle's head, then `git fetch BUNDLE HEAD:refs/heads/BRANCH`, with `-c core.hooksPath=/dev/null` and no command run in any agent directory. Echoes the new head SHA.
  - `git_coauthor MIRROR BRANCH BASE_SHA`: adds `Co-authored-by: $IGOR_OPERATOR_COAUTHOR` to every commit in BASE..BRANCH that lacks it. It runs `git rebase --exec 'git commit --amend --no-edit --trailer ...'` in a harness-owned temporary worktree of the mirror, with hooks off, and echoes the new head. `IGOR_OPERATOR_COAUTHOR` defaults to the operator's GitHub noreply address (`<id>+<login>@users.noreply.github.com`, looked up by `igor setup`), so no personal email lands in public history.
  - `git_push MIRROR BRANCH`: a plain fast-forward push, with `-c core.hooksPath=/dev/null`. **Igor never force-pushes or rewrites published history.** Rework lands as new commits on the same branch, and PRs merge with merge commits. `git_coauthor` only touches commits not yet on the remote (BASE = the remote branch head, or the default branch for a new branch).
  - `git_diff_stat MIRROR BASE HEAD` → `files lines`.

- [ ] **Step 1: Failing tests:**
  - `fresh clone is detached at REF with bot identity and no origin`.
  - `bundle import ignores the agent clone's hooks and config`: the agent clone gets an executable `.git/hooks/post-checkout` and `core.fsmonitor` that touch `$BATS_TEST_TMPDIR/pwned`. After `git bundle create` from it and `git_bundle_import`, `[ ! -e pwned ]`, and the branch exists in the mirror.
  - `a bundle not based on BASE_SHA is refused`.
  - `every imported commit carries the operator co-author trailer exactly once` (including a commit that already had it).
  - `rework appends commits; a push that would need force is refused`.
  - `push uses askpass and never puts the token on argv` (local bare "remote"; inspect a `GIT_TRACE` log: no token).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement `lib/git.sh` and `lib/git-askpass.sh` (prints the first line of `IGOR_GIT_TOKEN_FILE`).
- [ ] **Step 4:** Run → PASS; lint green.
- [ ] **Step 5:** Commit `test:` / `feat: git plumbing (mirror, fresh clones, bundle-only import, askpass push)`.

### Task 5: Sandbox adapter (rootless Podman) and agent image

**Files:**
- Create: `lib/adapters/sandbox/podman.sh`, `containers/agent.Containerfile`, `tests/fakes/podman`, `tests/contract/sandbox.bats`
- Modify: `tests/contract/run-contract.sh`

**Interfaces:**
- Produces:
  - `sandbox_image` → image tag `igor-agent:<first 12 hex of sha256(Containerfile)>`, built if missing. The image is `debian:trixie-slim` plus bash, git, jq, sqlite3, bats, shellcheck, curl, make, ca-certificates, openssl.
  - `sandbox_run WORKDIR TIMEOUT_S OUT_DIR [--claude] -- CMD...`: `podman run --rm` with:
    - `--cap-drop=all`, `--security-opt=no-new-privileges`, `--pids-limit=512`, `--memory=4g`
    - `--read-only`, plus `--tmpfs /tmp` and `--tmpfs /home/agent`
    - `-v WORKDIR:/work:Z`, `-v OUT_DIR:/out:Z`, `-w /work`
    - `--network=igor-agents` (internal; egress only via the proxy), `--userns=keep-id`
    - no home or ssh mounts
    - with `--claude`: the pinned CLI binary (`$HOME/.local/share/claude/versions/$IGOR_CLAUDE_VERSION`) mounted read-only at `/usr/local/bin/claude`; `--secret igor-claude-token,type=env,target=CLAUDE_CODE_OAUTH_TOKEN`; `-e CLAUDE_CONFIG_DIR=/home/agent/.claude`; `-e DISABLE_AUTOUPDATER=1`
    - killed after TIMEOUT_S (`timeout --kill-after=10`)
    - exit status in `OUT_DIR/.exit`
  - `sandbox_egress_up HOSTS...`: ensures the `igor-agents` internal network and the `igor-egress` proxy container (image `containers/egress.Containerfile`: debian-slim + tinyproxy, `FilterDefaultDeny Yes`, `ConnectPort 443`), with the filter file regenerated from HOSTS. Idempotent. `sandbox_run` uses `--network=igor-agents` and `-e HTTPS_PROXY=http://igor-egress:8888` instead of pasta.
  - `sandbox_egress_denied [SINCE]`: the denied hosts from the proxy log.
  - `sandbox_secret_sync`: (re)creates the Podman secret `igor-claude-token` from `IGOR_CLAUDE_TOKEN_FILE` via stdin (`podman secret create --replace igor-claude-token -`).

- [ ] **Step 1: Failing contract tests** (the fake podman logs argv and env):
  - `argv carries the isolation flags` (each flag above).
  - `no token, key or HOME path on argv or in -e`: grep the argv log for the token value, `.pem`, `$HOME/.ssh` → none.
  - `--claude mounts the pinned binary read-only and the token only as a secret`.
  - `ANTHROPIC_API_KEY is never passed`, even when set in the caller.
  - `timeout kills the container and records exit 124`.
  - Real-podman smoke, skipped unless `IGOR_TEST_PODMAN=1` (run on the box):
    - `podman: container cannot read the host home`: `cat /home/igor2/.config/igor/igor.conf` fails.
    - `podman: /work is writable, root fs is not`.
    - `podman: egress allows api.anthropic.com and denies example.com`, and the denial shows in `sandbox_egress_denied`.
    - `podman: a direct connection that bypasses the proxy fails` (`curl --noproxy '*' https://api.anthropic.com` fails).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS locally. On the box: `IGOR_TEST_PODMAN=1 bats tests/contract/sandbox.bats` → PASS.
- [ ] **Step 5:** Commit `test:` / `feat: rootless podman sandbox (no host access, token as a secret, pinned CLI)`.

### Task 6: Model `turn` for the anthropic adapter

**Files:**
- Modify: `lib/adapters/model/anthropic.sh` (capability `turn`), `lib/model.sh` (`model_turn`)
- Modify: `tests/fakes/podman` (a `FAKE_TURN_SCRIPT` hook that writes `/out` artifacts)
- Test: `tests/anthropic-turn.bats`

**Interfaces:**
- Consumes: `sandbox_run` (Task 5).
- Produces:
  - `model_turn ROLE REF ADAPTER MODEL EFFORT SYSTEM_FILE PACKET_FILE WORKDIR OUT_DIR`: the ledger-wrapped call, like `model_call`.
  - `anthropic_turn MODEL EFFORT SYSTEM_FILE PACKET_FILE WORKDIR OUT_DIR`. In the sandbox it runs:
    - `claude -p --model M --effort E --output-format stream-json --verbose --max-turns $IGOR_TURN_MAX_TURNS(default 80) --permission-mode bypassPermissions --allowedTools "Read Edit Write Bash Glob Grep"`
    - system prompt from the file, packet on stdin
    - events to `OUT/events.jsonl`
    - then `git bundle create /out/result.bundle BASE..HEAD`, where BASE is `git rev-parse HEAD` recorded before the turn into `/out/.base`
  - Afterwards, `OUT/meta.json` (via `model_meta_write`) holds:
    - outcome `ok`, `limit`, `auth`, `refusal`, `turn_cap` or `other`;
    - cost from the stream's `result` event (`total_cost_usd`), tokens, latency;
    - `session_id` and `num_turns` (via `model_meta_set`).
  - `OUT/result.txt` holds the final message.
  - `OUT/handoff.{status,summary,body}` are parsed with `labels_parse` from label lines `STATUS:` (`done|blocked|needs-operator`) and `SUMMARY:`, plus `===BODY===`.

- [ ] **Step 1: Failing tests:**
  - `turn returns the bundle, handoff and session` (the fake writes events, a bundle and a final message).
  - `a stream with subtype error_max_turns is turn_cap and still saves a handoff`.
  - `a refusal in the result event is the refusal outcome`. First record a real `claude -p` stream-json refusal shape on the box (spec §6.6) and save it as `tests/fixtures/claude/stream-refusal.jsonl`. If one can't be provoked safely, use the documented `stop_reason: "refusal"` shape and note it in the fixture header.
  - `a final message without STATUS/SUMMARY labels is outcome other`, keeping cost.
  - `turn is refused when the CLI version != IGOR_CLAUDE_VERSION`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS; `make test lint` green.
- [ ] **Step 5:** Commit `test:` / `feat: agentic turn via claude -p in the sandbox (stream-json events, bundle, handoff)`.

### Task 7: The exam: KIND=turn suites, mined from merged PRs

**Files:**
- Modify: `lib/mine.sh` (`mine_exam`), `lib/eval.sh` (turn branch in `_eval_run_config`), `bin/igor` (`igor mine exam`)
- Test: `tests/exam.bats`

**Interfaces:**
- Consumes: `git_mirror`, `git_fresh_clone`, `git_bundle_import` (Task 4), `sandbox_run` (Task 5), `model_turn` (Task 6), `label_split` (existing).
- Produces:
  - `mine_exam REPO SUITE_DATA_DIR`: for each merge commit on the default branch whose second parent touches `tests/`, writes one JSONL line `{id: "REPO#PR", repo, base_sha: first parent, ref_sha: second parent, ticket: "# TITLE\n\nBODY", held_back: [test paths changed], ref_files, ref_lines}` to `cases.jsonl`, plus labels `{id, split, labeler:"mined", answer:"pass"}`. Title and body come from `forge` (`GET /repos/R/pulls/N`) when reachable, otherwise the merge commit message.
  - **Tickets are rewritten solution-free before use:** a cheap model (`ticket-rewrite` call suite, Haiku via the Messages API) turns the PR title and body into the issue template (Outcomes, Acceptance) without naming the solution. A **deterministic leak scan** then rejects any ticket mentioning an identifier introduced by the reference diff (new function, variable, file or test names, extracted from `+` lines). Every rewritten ticket starts as `unreviewed`. The operator reviews them in quiz batches (accept / edit / reject), and edits are stored as the gold ticket. **Trust is measured:** the acceptance rate without edits over the last N tickets. Once it holds above the bar (default 90% over 30), review drops to a random slice. Until a case's ticket is accepted, it runs in dev only.
  - In `eval_run` for `KIND=turn`, each case:
    1. Fresh clone at `base_sha`. The held-back test files are **not** present in it: check each `held_back` path against `git ls-tree ref_sha`, and if a path exists at base, it holds the base version.
    2. `model_turn` with the suite prompt as system and the ticket as packet.
    3. Grade in a fresh sandbox: a fresh clone at base, `git_bundle_import` of the result, then held-back files checked out from `ref_sha` over it, then `GRADE_CMD` from `suite.conf`.
    4. Score 1 if the grade exits 0. `got` = `pass` or `fail`. Diff stat recorded vs the reference.
    5. The cache key includes `base_sha`, ticket and prompt hash, as for calls.
    6. **Partial credit:** besides pass/fail, record `completion` = the fraction of held-back test cases passing (bats TAP `ok` lines / total), `finished` (the agent reported STATUS done before any cap), turns, bursts used, wall time, cost, diff lines/files vs the reference, and files touched outside the reference's file set (scope creep).
    7. **Size:** each case carries `size` S/M/L/XL from the reference diff (lines changed; thresholds set from the mined distribution's quartiles and frozen in `suite.conf` as `SIZE_LINES=...`). `mine_exam --compound N` also emits compound cases joining N consecutive merged PRs into one ticket (titles and bodies concatenated, held-back tests unioned), so the long-horizon end is covered.
  - **Burst length is a matrix parameter**, not a constant: `MATRIX=anthropic:claude-sonnet-5-5:medium:burst=50` (also `100`, `0` = unlimited). One burst = one `model_turn` with `--max-turns B`. A turn cut off by the cap continues in a fresh turn from its handoff note, until the agent reports done or the item's safety budget (`TURN_BUDGET_USD`, `TURN_BUDGET_MIN` in `suite.conf`) runs out.
  - **Before each case runs, a prediction is recorded:** a one-shot estimator call (the decision trio's cheapest member, Jev, as a `choice` judge over S/M/L/XL with confidence, plus an expected step count from a labelled call) reads only the ticket and predicts size and steps. Predictions are graded against the measured outcome, so the estimator is its own suite and gets calibrated like any judge. Later it picks burst length and whether to scout.
  - `igor eval report SUITE --by size` breaks score, completion, cost and diff size out per size, and `igor eval compare SUITE CFG_A CFG_B` gives the paired comparison on shared cases: wins, losses, McNemar's p, and the cost and diff deltas with bootstrap intervals.

- [ ] **Step 1: Failing tests:**
  - `mine_exam emits one case per merged PR that touched tests`, with `base_sha` = first parent and `held_back` limited to `tests/` paths (local fixture repo with two merges, one touching tests).
  - `the leak scan rejects a ticket naming an identifier the reference diff introduced`.
  - `an unreviewed ticket never enters the test split`.
  - `held-back tests are absent from the agent's clone`: the fake turn script lists `/work/tests` into `/out/seen`; `seen` has no held-back file at its reference version.
  - `grading overlays held-back tests and runs GRADE_CMD on the bundle, not the agent dir`.
  - `a turn that produced no bundle scores 0 and is recorded, not a crash`.
  - `completion is the fraction of held-back tests passing` (a TAP fixture with 3 of 4 ok → 0.75).
  - `a capped burst resumes from its handoff in a fresh turn, and the budget ends it`.
  - `compare reports paired wins and losses on shared cases only`.
  - `two configs start from the identical base clone` (matched baseline: same tree hash recorded in each result).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS; `make test lint` green.
- [ ] **Step 5:** Commit `test:` / `feat: the exam (turn evals replaying merged PRs, graded by held-back tests)`.

### Task 8: The engineer prompt and its suite; first exam run

**Files:**
- Create: `evals/engineer/suite.conf`, `evals/engineer/prompt.md`
- Data (private): `$IGOR_EVAL_DATA_DIR/engineer/{cases,labels}.jsonl` via `igor mine exam joshtronic/igor`

**Interfaces:**
- `suite.conf`:
  - `KIND=turn`, `ROLE=engineer`, `REPEATS=1`
  - `PASS_SCORE=0.7` (a proposal; the operator sets the bar at sign-off)
  - `GRADE_CMD=make test lint`
  - `MATRIX=anthropic:claude-sonnet-5-5:medium` (§6.5 starting lineup, the production candidate)
  - Research rows, same exam: `anthropic:claude-opus-5-5:medium` and `anthropic:claude-haiku-5-5:-`, to measure the cost/quality curve. Run overnight. **Never Fable.** Only the Sonnet row is a sign-off candidate unless the operator chooses otherwise.
- `prompt.md` says:
  - The work is reviewed by the operator and a harness that runs the tests.
  - Work the ticket test-first: commit failing tests (`test:`), then the smallest implementation (`feat:`/`fix:`). Stay inside the ticket's outcomes.
  - End with label lines `STATUS:` / `SUMMARY:` and `===BODY===` followed by a handoff note: actions taken, evidence (commands and their results), open questions, current state.
  - It must never ask for or include reasoning, and must not mention evals.

- [ ] **Step 1:** Mine on the box: `bin/igor mine exam joshtronic/igor` → about 30 cases; check that each has held-back tests.
- [ ] **Step 2:** `bin/igor eval run engineer --split dev`, at `IGOR_EVAL_CONCURRENCY=1` (turns are heavy). Read every failure's handoff and diff. Iterate on `prompt.md` against **dev only**.
- [ ] **Step 3:** `bin/igor eval run engineer --split test` once the prompt is final. Report score, interval, cost and turn counts to the operator.
- [ ] **Step 4:** **Stop for the operator:** sign-off (`igor eval signoff engineer`) and the pass bar are theirs.
- [ ] **Step 5:** Commit `feat: engineer prompt and exam suite` (the prompt changes recorded in the PR).

- [ ] **Step 6: The first exam is unlimited.** Run every case at `burst=0`, bounded only by the safety budget, to measure each ticket's natural step count and cost. Freeze the size thresholds from that distribution. Choose the stepped burst levels from it (e.g. near its median and 90th percentile, plus v1's 100) instead of guessing. The stepped runs come after sign-off, as research, and don't block M1b.
- [ ] **Experiment "one big vs. split" (research, after sign-off):** for each compound case (N consecutive PRs), run (a) the compound ticket at `burst=0` and (b) its N original tickets in sequence, each starting from the previous result with its handoff note, graded at the end by the union of held-back tests. Same total work and grade, two ways of working. Report pass rate, completion, cost, wall time, rounds and diff size, paired per compound case. Pre-registered rule: if capping or splitting raises rounds, investigate.
- [ ] **Step 7: Publish.** `igor eval readme SUITE` renders a marked section of `README.md` (`<!-- igor:exam -->` … `<!-- /igor:exam -->`) with aggregates only: config, date, cases per size, pass rate with interval, completion, median cost, steps and rounds. Never case content: eval data stays private. It lands through a normal PR.

### Task 9: The spine runner (`igor tick`), strict by default

**Files:**
- Create: `lib/spine.sh`, `.igor/config` (for this repo)
- Modify: `bin/igor` (`tick`, `project add|list`)
- Test: `tests/spine.bats` (fake forge via fake curl fixtures, fake podman turn script, local bare remote)

**Interfaces:**
- Consumes: Tasks 1–6, `gate_require` (existing).
- `.igor/config` keys: `TEST_CMD`, `DEPLOY_CMD`, `LIVE_SHA_CMD`, `VERIFY_CMD`. For Igor:
  - `TEST_CMD=make test lint`
  - `DEPLOY_CMD=git -C $HOME/igor pull --ff-only`
  - `LIVE_SHA_CMD=git -C $HOME/igor rev-parse HEAD`
  - `VERIFY_CMD=make test lint`
  - DEPLOY and LIVE_SHA run harness-side. TEST and VERIFY run in a sandbox on a fresh clone.
- Produces:
  - `igor project add REPO`: requires the repo to be in the installation (`GET /installation/repositories`) and to have `.igor/config` on its default branch.
  - **Reconciliation** (`igor project add`, and `igor project reconcile REPO` any time): Igor rebuilds or adopts state from GitHub. The status comment carries a hidden marker `<!-- igor:state {"stage":..,"branch":..,"head_sha":..} -->` that Igor trusts only when the comment is authored by the App. Without a marker, the stage is inferred: an open PR linking the issue → `you`; merged with no verify event → `deployed`; neither → `shaped`. The list is shown and adoption needs confirmation (`--yes` for scripts). A human-authored PR is adopted, but its commits are never rewritten. Timeline events are imported as `source=github`.
  - `igor tick`: `flock -n $IGOR_STATE_DIR/tick.lock`; exits 0 at once if locked. For each project, advance its active item one stage, or claim the next ready issue. One stage per item per tick. Stages:
    - **shaped → tests_built:**
      1. `gate_require evals/engineer anthropic:claude-sonnet-5-5:medium` (fails closed and parks the item with a status comment if unsigned).
      2. Build the packet stable-first: repo `AGENTS.md`/`IGOR.md` if present, ticket, last handoff, operator feedback.
      3. Run the engineer turn on a fresh clone of the default branch.
      4. Import the bundle to branch `$IGOR_BRANCH_PREFIX<issue>-<slug>` (default prefix `igor/`).
      5. Run `TEST_CMD` in a sandbox on a fresh clone of that branch. On failure: rounds+1 and re-turn with the failure output, up to 3 rounds, then park with "reconsider the approach".
    - **tests_built → pr_open:**
      1. Push.
      2. `forge_pr_open`, with the body = ticket link, summary, handoff, diff stat, test evidence and shadow risk-tier (Task 10).
      3. Record `head_sha`.
    - **Approval is an Igor decision, bound to a SHA** (`approvals(item_id, sha, channel, at)` in Task 1's migration; channels `harness` and `github`). `igor approve REPO#PR` records a `harness` approval for the current head, after showing the summary and the PR link. An operator APPROVED review on the head SHA records a `github` approval. Either one makes Igor set `forge_check SHA igor/approval success` and post a PR comment naming the channel and SHA. A new head SHA invalidates earlier approvals.
    - **pr_open/you:** read `forge_pr_state`.
      - an approval (either channel) for `head_sha` → `forge_pr_merge REPO PR head_sha` → `merged`.
      - `changes_requested` with new feedback → back to shaped with the feedback in the packet (rounds+1).
      - Else stay; event-driven, so no re-evaluation until `head_sha`, reviews or comments change (store an etag-like fingerprint in `item_events`).
    - **merged → deployed:** run `DEPLOY_CMD`; `LIVE_SHA_CMD` must equal the merge commit SHA.
    - **deployed → verified:** `VERIFY_CMD` in a sandbox on a fresh clone at that SHA.
    - **verified → done:** close the issue.
    - Every transition writes an `item_event` and upserts the status comment.
    - Spend per item is summed from the ledger. Over `IGOR_ITEM_MAX_USD` (default 5) → park.

- [ ] **Step 1: Failing tests:**
  - `a second tick exits immediately while one holds the lock`.
  - `an issue labelled by someone else is never claimed`.
  - `an unsigned engineer prompt parks the item with a status comment` (no turn made).
  - `a happy path reaches pr_open with one PR and one status comment, and a re-run tick creates no duplicates`.
  - `approval on an older head does not merge`.
  - `igor approve records a harness approval for the head SHA, posts the igor/approval status and comment, and the next tick merges`.
  - `a push after a harness approval invalidates it`.
  - `changes requested sends the operator's feedback into the next packet`.
  - `failing TEST_CMD reworks up to 3 rounds, then parks`.
  - `deployed requires LIVE_SHA == merge sha`.
  - `reconcile adopts an open PR at you, a merged-unverified one at deployed, and a bare issue at shaped`.
  - `a state marker in a comment not authored by the App is ignored`.
  - `the You stage is never skipped` (no earned rules exist in M1b; assert a merge only follows an approval).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS; `make test lint` green.
- [ ] **Step 5:** Commit `test:` / `feat: igor tick (strict spine: shaped → PR → operator approval → merge → deployed → verified)`.

**Conflicts resolve themselves (never blocking):** one item builds at a time, but waiting PRs never hold the next item. When a merge leaves another open PR conflicting (`mergeable=false`, checked each tick for open items):
1. In a sandbox, the harness merges the default branch into the PR branch (a merge commit; history is never rewritten).
2. A clean textual merge needs no model: rerun `TEST_CMD`, push.
3. Textual conflicts start an engineer turn whose packet is the conflict (both sides, the ticket, the handoff note). It resolves the conflict, `TEST_CMD` must pass, then push.
4. The new head invalidates the earlier approval. Igor comments the **resolution diff only** (what the merge commit changed relative to both parents, `git diff --cc`), so re-review is small.
5. Two failed resolutions park the item for the operator.

Tests: `a PR made conflicting by another merge is auto-merged with main and re-tested`; `a textual conflict runs a resolution turn and re-requests approval with the resolution diff`; `two failed resolutions park the item`.

**Self-deploy safety (Igor's own repo):**
- Before `DEPLOY_CMD`, the tick records `last_good_sha` (the box checkout's current HEAD) in state.
- `contrib/systemd/igor-tick.service` has `OnFailure=igor-rollback.service`. `igor-rollback` is a small script that `igor setup` installs to `~/.local/bin`, outside the repo, so a broken merge can't break it. When the tick fails within `IGOR_ROLLBACK_WINDOW` ticks (default 3) of a self-deploy, it resets the deploy checkout to `last_good_sha` (`git -C ~/igor reset --hard`; this checkout is a deploy target, never edited by hand), records a `rollback` event, comments on the merged PR and reopens the issue as parked.
- **Healthchecks.io:** each successful tick pings `IGOR_HEALTHCHECK_URL` (stored in a file, not on argv), and a failed tick pings `/fail`. A missed or failed ping alarms through healthchecks.io's own channels, independent of Igor. That covers "Igor is down and can't tell you."
- Tests: `a failed tick after a self-deploy rolls the checkout back to last_good and parks the issue`; `a failed tick unrelated to a recent deploy does not roll back`; `success pings the healthcheck URL and failure pings /fail`.

### Task 10: Shadow risk-tier on every PR

**Files:**
- Modify: `lib/spine.sh` (`risk_shadow`)
- Test: `tests/spine.bats` (added cases)

**Interfaces:**
- Consumes: `model_judge` (existing), `shadow_decisions` (Task 1), `forge` diff stat.
- Produces:
  - `risk_shadow REPO PR HEAD_SHA FILES_FILE SUBJECT`. Builds the risk-tier state exactly as `mine` does (subject, files, size), applies `rules.conf` first, then calls each trio member:
    - `jev:jev-1.13.0:-`
    - `openrouter:google/gemma-4-26b-a4b-it@coreweave/bf16:-`
    - `anthropic-api:claude-haiku-5-5:-`
  - Writes one `shadow_decisions` row per member. **Blind:** nothing appears on the PR until the operator's review lands (an approval in either channel, or changes requested). Then Igor posts the majority call and votes as a PR comment, so they can't anchor the review.
  - Never gates. A member failure is recorded and doesn't block.
  - Only runs when `gate_status evals/risk-tier` is apprentice or trusted.

- [ ] **Step 1: Failing tests:**
  - `shadow writes one row per member and nothing on the PR before the operator's review`.
  - `the votes are posted as a comment after an approval or changes requested`.
  - `a member failure is recorded and the PR still opens`.
  - `a rule decision skips the models` (e.g. a `.github/workflows` file → high by rule, no model calls).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `test:` / `feat: shadow risk-tier trio on every PR (recorded, never gating)`.

### Task 11: Timer, onboarding Igor, the first real ticket

**Files:**
- Create: `contrib/systemd/igor-tick.service`, `contrib/systemd/igor-tick.timer` (every 5 min, `Persistent=true`), `docs/operating.md` (install, config keys, the operator's daily loop)

- [ ] **Step 1:** On the box:
  1. Copy the units to `~/.config/systemd/user/`, then `systemctl --user daemon-reload && systemctl --user enable --now igor-tick.timer`.
  2. `bin/igor project add joshtronic/igor`.
  3. `bin/igor tick` once by hand → it logs "no ready issues".
- [ ] **Step 2:** Run the real-podman smoke tests on the box (`IGOR_TEST_PODMAN=1 make test`).
- [ ] **Step 3: Stop for the operator.** They write the first ticket from the template (proposal: "`igor state --json`: the snapshot every view reads", outcomes plus acceptance) and label it `igor`.
- [ ] **Step 4:** Watch ticks through to the PR. Report what happened at each stage, with the ledger rows and the turn's cost.
- [ ] **Step 5:** Commit `docs: operating Igor; systemd units`.

### Task 12: `igor setup`: first-run install for a third-party operator

**Files:**
- Create: `lib/setup.sh`, `install.sh` (clone + `bin/igor setup`)
- Modify: `bin/igor` (`setup [check|github|secrets|timer]`), `docs/operating.md`
- Test: `tests/setup.bats`

**Interfaces:**
- **Setup runs from the operator's laptop** (`igor setup --host USER@HOST`) and configures the server over ssh. The only prerequisite is ssh access to the box, which an operator always has. The manifest flow's browser callback lands on the laptop's `127.0.0.1`, so no port forwarding is needed. Secrets are typed on the laptop (no echo) and streamed over ssh stdin straight into mode-600 files on the box. They never hit an argv on either machine or the laptop's disk. Every remote step is one `ssh HOST bash -s` with the script on stdin. Running `igor setup` on the box itself still works (`--host` omitted), with a printed `ssh -L` hint for the callback.
- `igor setup`: idempotent. Each step checks before it acts and prints what it did or skipped:
  1. **check:** required Debian packages present (bash ≥ 5.2, sqlite3, jq, curl, git, openssl, podman, bats, shellcheck, tmux). Missing ones are listed in a single `sudo apt install ...` line for the operator. Igor never runs sudo. Also checks rootless podman works and linger is on.
  2. **config:** writes `~/.config/igor/igor.conf` from prompts, with defaults. Never overwrites a key that's already set.
  3. **github:** the GitHub App **manifest flow**. Igor writes a manifest:
     - name prompt, default `igor-<login>`
     - webhook inactive
     - permissions: contents, pull_requests, issues, checks and statuses write; metadata read; workflows none
     - `redirect_url` = `http://127.0.0.1:<port>/callback` on the operator's machine (ssh `-L` forward when run on a server)

     It serves a one-page form that POSTs the manifest to `https://github.com/settings/apps/new` (or `/organizations/ORG/settings/apps/new`), catches the `code` on the callback (a tiny `socat`/bash listener; `socat` joins the package list), and exchanges it with `POST /app-manifests/CODE/conversions`. It then writes the App ID to config and the PEM to `github-app.pem` (mode 600), and finally prints the install URL (`https://github.com/apps/<slug>/installations/new`) for picking repos.
  4. **secrets:** prompts for each token or key with no echo and writes it to its file, mode 600 (claude setup-token, Jev, OpenRouter, Anthropic API). Runs `sandbox_secret_sync`.
  5. **timer:** installs and enables the systemd user units.
  6. **db:** `igor db migrate`.

- [ ] **Step 1: Failing tests:**
  - `setup is idempotent`: a second run changes nothing and reports every step as skipped.
  - `an existing config key is never overwritten`.
  - `the manifest asks for exactly the permissions above` (jq on the generated manifest; `workflows` absent).
  - `the conversion response writes the App ID and a 600 PEM` (fake curl).
  - `missing packages produce one apt line and a nonzero exit`, without running sudo.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS; lint green.
- [ ] **Step 5:** Commit `test:` / `feat: igor setup (first-run install, GitHub App via manifest flow)`.
