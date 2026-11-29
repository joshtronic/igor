# Igor v2 — Design

Date: 2026-11-27 · Status: draft for the operator's review · Public, built in the open

## 1. Intent

Igor is a self-owned software factory that works across its operators'
projects, with people as the pilots. The operator plans work with Claude;
Igor's agents shape, build, break, review, deploy and verify it; the operator makes
the calls that only they can make.

v1 (`~/Code/igor-v1`, ~16k lines of bash, ~6 months live, ~1,100 merged PRs)
proved the loop works. v2 starts clean because the operator's opinions and the models
have both moved, and because v1's shape — a 5,200-line `tick.sh` around one
agent — can't carry multiple roles, multiple models, or proof as a foundation.

The deepest "why": **everything must be provable, not vibes.** Every LLM-shaped
piece ships with a dataset, a grader, and drift tracking from its very first
prompt. Second: **own the state and the guarantees, rent the loop.** Model
vendors can change billing or vanish; Igor's tickets, decisions, context
handoffs, evals and ledger must not. Renting the loop is for now, not
forever: the expected destination is an owned tool loop (an adapter over the
Messages API and other providers, with every step in the ledger). The switch
happens role by role, when turn evals show the owned loop matching `claude -p`
at an acceptable metered cost. Until then, `claude -p` turns log their full
event stream (`--output-format stream-json`) so each step is still visible. Third: the operator wants to understand and own
the system design (context management especially) end to end.

Reframe from the brainstorm: v1 looked busy but was mostly **silently waiting
on the operator**. v2 is less "autonomous claw" and more **`top` for the operator's projects**:
one cockpit over every repo that makes "waiting on the operator" impossible to miss,
and actively pulls them back in.

## 2. Goals, non-goals, anti-goals

**Goals**
- A cockpit (`igor`) showing every issue's stage across all repos, live agent
  state, and what's waiting on the operator.
- A staged spine from shaped ticket to verified-in-production, with
  harness-generated evidence at every stage.
- First-class evals: every prompt/agent/judge graded, drift detected, and any
  model/provider/effort config gradeable against any role.
- Model-agnostic: Anthropic is one adapter; others plug in by contract.
- Aggressive engagement: Igor pushes the operator (hourly when waiting, 8am–8pm daily),
  learns over time what the operator actually needs to see.
- Frugal: deterministic code by default; LLM only where judgment is needed;
  always the smallest change that meets the outcomes.
- Safe: agents read hostile text, so they hold no credentials.

**Non-goals (for now)**
- GitLab and Forgejo adapters (seam kept, not built).
- Web dashboard, browser push, iOS app, Discord, pixel office — later milestones.
- Managing the operator's other cron jobs (stonks, kronos, netwatch…) — Igor may *watch*
  their logs, never own them.
- Blogging/reading/ideation pipelines from v1 — dropped.
- macOS support. Linux (Debian) only; a work copy would be a second Igor on EC2.

**Anti-goals (would be failure even if it "works")**
- Igor spends most of its effort on Igor (v1: 35% of claims were self-work).
- Questions sit silent (v1: 50-day-old Need More Info, a Ship Report saying "0
  need you" while 11 items waited).
- Reviews that don't converge (v1: one PR reviewed 45 times).
- The interactive chat becoming the control plane (v1: requests lost in
  transcripts that are deleted after ~30 days).
- Personal Claude config leaking into agents (v1: 8 plugins, ~7k tokens of
  noise, the operator's email, and a forge token in every `-p` session).
- A silently broken ledger (v1: all of August missing).
- Plowing ahead on many things at once, then spinning wheels fixing them.
- Node/npm dependency trees.

## 3. Evidence from v1 (drives the design)

From recon of the v1 production host (May–Nov 2026):

| Finding | v2 consequence |
|---|---|
| ~1,100 PRs merged; ~400 blog posts at ~$0.80; issue work ~$4/merge Jul–Aug; ~0 reverts | The loop is worth owning. |
| Cost/merged PR rose $4 → $12 as the operator disengaged; rework spend tripled while merges halved | Rework capped by spend and rounds; escalate, don't grind. |
| The operator merged repos they were driving in 0.2–0.7h; others waited 5–10h; prompts 1,396/mo (Jul) → 5 (Nov) | Interest, not time, is the constraint → push, present well, learn. |
| 99% idle ticks, each 5–6 min re-sweeping ~14 parked PRs | Event-driven; park blocked items until something changes. |
| 20 crashes all `error_max_turns`, $6–9 each, thrown away | Turn cap triggers a handoff, never a crash. |
| 21+ unparseable model outputs in 60 days | Label-line/sentinel parsing, structured output where available, parser regression evals. |
| Ship Report and needs-you used different definitions | One needs-you source of truth. |
| `-p` sessions loaded all user plugins/hooks/skills | Dedicated config dir per agent; nothing personal loads. |
| Forgejo-era PR history lost with the redirect | Igor keeps its own append-only outcome log. |
| Zero usage-window hits on Max 5x at ~3.5 runs/day | Subscription is ample today; still detect and back off. |
| Bash = 75% of agent tool calls | Sandbox and allowlists designed around Bash; give a repo map to cut spelunking. |
| Deterministic maintenance audits + finding fingerprints worked | Generalize into one shared fingerprint/baseline/dismiss primitive. |
| igor user is in the `docker` group (root-equivalent) | Rootless Podman. |

## 4. Constraints

- **Billing:** agentic turns run via headless `claude -p` on the operator's
  subscription (Pro/Max/Ultra varies monthly). Anthropic paused moving Agent
  SDK/`-p` to API billing in June 2026; it may return. `--bare` mode ignores
  the subscription login, so it can't be used. Be frugal now so a future
  change is survivable.
- **Stack:** bash + Debian packages (`bash`, `jq`, `sqlite3`, `gh`, `curl`,
  `git`, `tmux`, `fzf`, `podman`, `openssl`). A compiled Go
  binary is acceptable if a piece outgrows shell; no `node_modules`, ever.
- **Host:** the existing agents box (Debian 13). v2 runs **side by side with
  v1** under a **new Unix user** (the operator creates it). v1 uses "agent" names
  (`~/.local/state/agent`, `agent.service`), v2 uses "igor" names; no collisions.
  v1 retires gradually as functionality ports.
- **No privilege:** Igor runs as a regular user, no sudo. Ops changes are the operator's.
- **Forge:** GitHub only. Igor authenticates as a **GitHub App** (pattern
  proven in `~/Code/brrrty`'s `brrrty-token`: openssl-signed JWT → installation
  token, minted per use, never cached beyond expiry).
- **Solo scale:** a small team or a single operator, a handful of tickets a day.
- **Open source, GPL-3.0**, like v1. The public repo stays generic: no
  personal names, hostnames or credentials; those live in the private
  instance config.

## 5. Approaches considered

**A. Shell control plane + tmux as the cockpit — chosen.** One `igor` bash CLI;
systemd timer drives the spine; agents are `claude -p` processes in rootless
Podman; the cockpit is a real tmux session with a shell-rendered overview.
Everything installs from Debian packages. Escape hatch: any single piece that
outgrows shell (likely the overview renderer or a long-lived chat connection)
becomes one small Go binary behind a shell-facing interface, decided per
piece on evidence.

**B. Shell steps + a compiled daemon from day one** (event loop, rich TUI, MCP,
web, chat). Nicer UI and real concurrency, but a toolchain and dependency tree
on day one and breaks the shell ideal before it's been tested. Kept as the
escape hatch, not the default.

**C. Lean on Claude Code features** (subagents, agent teams, Remote Control,
hooks, scheduled tasks). Least code, but re-creates v1's lock-in, hands
context management to the vendor (the very thing the operator wants to own), and
subagents burn tokens. Rejected. Also rejected: Pi (Node), workmux and herdr
(built for hand-driving agents; third-party products that may not last).

**Naming:** Igor is the system. People who plan work, make decisions and
review are **operators**; an instance can have more than one. Each kind of
work is a **role** (doctor, scout, engineer, breaker, reviewer, SRE, judge),
and a running instance of a role is a **agent**.

## 6. Design

### 6.1 Deployment and access

- Igor lives on the agents box as its own user. State, tmux session, and
  agents all run there.
- **`igor` (no arguments) boots the cockpit**: attach-or-create a tmux session
  on the box. The operator runs it locally as `ssh -t <igor-user>@agents igor`, likely
  in its own terminal tab.
- Subcommands exist for scripting and plumbing (`igor status`, `igor mcp`,
  `igor brief`, `igor eval …`, `igor doctor <repo>`), but the cockpit is the
  product.
- The operator's local Claude Code attaches via an **MCP server over ssh**
  (`ssh <igor-user>@agents igor mcp`, stdio; key restricted with a forced
  command). Remote Control sessions are allowed as a convenience but must also
  go through Igor's MCP: any interactive session is a *client* of Igor's state,
  never the control plane.

### 6.2 State

- **Forge issues are the source of truth for work.** Public visibility of the
  work is a feature. Issues on all repos are set to collaborators-only.
- **Which projects Igor works on — two keys.** (1) *Installed*: the GitHub App
  installation is the access boundary; the operator picks repos per installation and
  Igor cannot touch anything else. Installed repos appear in the cockpit as
  "not onboarded" and can be graded by the doctor, but get no work.
  (2) *Onboarded*: after the doctor walkthrough, the repo has `.igor/` and is
  registered in Igor's state; only then are labeled issues picked up. An
  over-broad installation can never start work by accident.
- **Labels are authorization.** Only collaborators can apply labels; Igor
  verifies who applied a label via the issue timeline. An `igor` label applied
  by the operator (or by Igor itself) means "go". Igor acts only on issues authored by
  the operator or Igor.
- **Non-collaborator content is ignored entirely.** GitHub can't permanently
  restrict public-repo issues/comments to collaborators (interaction limits
  are temporary), so comments from non-collaborators never enter a context
  packet and never un-park an item. *(Builder-check call.)*
- **Shaping format** *(builder-check call)*: issues use a fixed template with
  machine-read headings — Outcomes, Acceptance (e2e-checkable), Risk tier,
  Notes. The operator writes them from their local Claude session (with a skill) or by
  hand. Igor comments back and does not start an `igor`-labeled issue that
  doesn't follow the template.
- **Stage is shown in one status comment per issue that Igor edits in place**
  (no label sprawl).
- **Everything else lives in one SQLite database** owned by the Igor user,
  schema-versioned with migrations: pipeline state, handoff notes, the
  append-only outcome log (claimed/opened/merged/closed/why), the append-only
  decision log (what the operator decided, with what they knew at the time), grades,
  eval results, the cost/usage ledger, fingerprints, rapport model.
- Retention rules for logs, worktrees, caches and old CLI versions are part of
  the design, not an afterthought.

### 6.3 Adapters

Every external dependency sits behind an adapter: **one shell file implementing
a documented function set, plus a contract test suite every implementation must
pass.** Adapter kinds:

- **Model**: `call` (text in → text out), `turn` (agentic run in a worktree),
  and a capabilities declaration (effort levels, structured output, cost
  reporting, tool use). First implementations: **Anthropic** (via `claude -p`
  for turns and calls) and **Jev** (typesafe.ai; typed decisions with
  calibrated confidence, API via `curl`). "Effort" is mapped to whatever the
  provider supports and ignored where unsupported.
- **Forge**: GitHub first (issues, labels, timeline, PRs, status checks, App
  auth).
- **Sandbox**: rootless Podman first.
- **Notifier**: email via the SMTP2GO HTTP API first (curl + key file);
  Resend, SES, or SMTP relay through a provider (msmtp) are other
  implementations of the same contract. Never direct-from-server mail.
- **Log source**: local journald first; ssh-pull from remote hosts later.

A agent is configured as **(role prompt, model adapter, model, effort)**;
agent and reviewer must differ by model and/or effort.

### 6.4 The spine

Every issue moves through:

0. **Shaped**: The operator's planning session writes the ticket with outcomes,
   e2e-checkable acceptance, and a risk tier. Big work is split here into
   separate small issues (the operator prefers 20 small PRs over 1 big one).
1. **Scouted** (conditional): a throwaway clean-room attempt with a hard
   turn/cost budget to learn the real scope. It revises the ticket and may
   split it. The attempt's diff is stored in SQLite for later analysis, but its
   code is never reused; Built starts fresh, tests first. Runs only
   when the ticket looks ambiguous or large (a Jev call, itself evaluated).
   Material revisions (scope grew, an outcome changed, tier went up, split) go
   to the operator; minor ones flow on.
2. **Tests**: failing unit tests and e2e cases for the outcomes, written first.
3. **Built**: the smallest change that makes them pass.
4. **Broken**: the breaker agent runs mutation and exploratory testing;
   real findings go back to Built.
5. **Reviewed**: blind review (see 6.7).
6. **You** (conditional — see Autonomy ramp): The operator gets a demo with evidence; how deep they read depends on the
   risk tier. The operator's approval is a GitHub PR approval review (cockpit/chat
   actions later); the harness then merges with the App token.
   *(Builder-check call.)*
7. **Deployed**: per-repo `.igor/` deploy command or trigger. For igor.bot on
   GitHub Pages, merge to the default branch fires the Pages workflow.
   **Deployed = the live service reports the merged commit SHA** (every
   onboarded service exposes its build SHA, e.g. a version endpoint or meta
   tag; `.igor/` says where), not merely "the deploy job succeeded".
8. **Verified**: outcomes checked in production; SRE watches the service's
   log fingerprints and probes for a window after deploy (6.11).

**PRs are a ledger, not a gate.** Every change gets a PR because it is the
one linkable record of the diff, the story, the evidence, review findings,
the comprehension check and the decision, and it is the unit of revert.
Whether a human gates the merge is decided by risk tier and track record
(below), never by the PR's existence; Igor merges its own PRs when allowed.

**Autonomy ramp: strict by default, rules earned back.** Full autonomy is the
goal; the operator as PR gate is a starting position, not a fixture. Modeled
on Anthropic's risk-scaled review, plus the circuit breaker they say they lack.
The hard part is not the review, it's deciding what evidence is enough to skip
it, so the gate is a **policy engine of earned rules**, not a model:
- **Everything starts reviewed.** The list of change classes that may skip the
  You stage starts empty in every repo.
- **Rules are earned one change class at a time** (docs only, tests only,
  content pages, additive migrations, config paths, ...), each by a track
  record: N clean merges of that class with no reverts, escaped bugs or failed
  Verifies. A rule names its class deterministically (paths, diff shape), is
  stored in the repo's `.igor/` policy with the evidence that earned it, and
  says which repo it applies to.
- **Approve and merge are separate bets.** Approval is about trust (is this
  code right?); merge is about blast radius (what breaks if it's wrong, and
  how fast can we revert?). A class can earn auto-approve (the review agent's
  sign-off stands in for the operator's) before it earns auto-merge.
- **Missing runtime evidence keeps a change reviewed.** What the operator
  still reads should be the code without production evidence yet, not merely
  the scary-looking code.
- **The risk-tier judge runs in shadow** while rules are earned: it records
  its call on every PR (low/high, with the deciding models' votes), never
  gates, and is graded against what the operator's review actually found.
  Its default lineup is the decision trio (§6.8). It may later *propose*
  rules ("these 20 docs PRs were all clean"), never grant them.
- High-tier paths (billing, auth, the repo's risk map), CI/workflow and
  `.igor/` changes always need the operator; no rule can cover them.
- An approval covers one specific commit; a robot approval never fills a
  slot that requires the operator.
- **Circuit breaker:** if a repo's reverts, escaped bugs or failed Verifies
  rise, its autonomy drops back automatically and the You stage returns.
- Skipped approvals still produce the demo and evidence; they go to the
  feed instead of the needs-you list.

Scheduling:
- **Single-threaded per repo**: one *active* issue per repo, stages in order.
  An issue that is blocked or waiting on the operator doesn't hold the repo:
  the next ready issue that doesn't depend on it may start. **Overnight work
  is king**: nothing should lose a whole night to one blocked item.
- Issues are linked (GitHub sub-issues / blocked-by relations): Igor knows
  which issues are sub-tasks of which, and never starts an issue whose
  dependency is unfinished.
- **Building concurrency is a per-repo, adaptive dial** (`MAX_BUILDING`,
  default 1, M1b fixed at 1). Waiting-on-operator items never count against
  it. Above 1, two items may build at once only when their **predicted
  footprints** (the files each will touch, predicted from the ticket and the
  repo map by the estimator or scout, and graded against the actual diff)
  don't overlap. The dial adapts like congestion control: it rises slowly
  after clean runs and drops sharply after a merge conflict, a
  conflict-caused rework or a growing review queue. While review is the
  bottleneck the dial stays low, because more parallel builds only lengthen
  the queue (Little's Law). It earns its way up as categories earn autonomy.
- **Global cap on concurrently active repos**, starting at 2 and tuned against
  subscription windows.
- Event-driven: an item waiting on the operator or on CI is parked and is not
  re-evaluated until something changes (new comment, label, head SHA, CI
  result).
- Per-item budgets: max rework rounds (3, then "reconsider the approach" to
  the operator) and max spend per issue; exceeding either escalates instead of
  grinding.
- Always frugal: one attempt, never "min/max/goldilocks" variants.

### 6.5 Agents

Roles (each a prompt in the `skills` repo with its own eval suite):

- **Doctor**: grades a repo during onboarding (tests, coverage, lint, e2e,
  risk map present, deploy checks) and walks the operator through filling gaps. Grade
  is stored and tracked over time. Onboarding is a conversation, not an
  automation.
- **Scout**: stage 1.
- **Engineer**: stages 2–3 (tests first, then build).
- **Breaker**: stage 4. Never the same role as the engineer.
- **Reviewer**: stage 5.
- **SRE**: log/health monitoring and the Verified stage.
- **Judge**: typed decisions with confidence (model chosen by evals; candidates
  include Jev, Haiku and others — diversity is a goal): risk tier,
  needs-scouting, is-this-log-real, finding votes, rapport predictions.

Starting lineup to be confirmed or overturned by evals: Jev/Haiku for decisions, Sonnet for
the engineer, Opus for reviewer and breaker. No Claude Code subagents: one
agent is one process doing one thing.

**Projects and lanes.** A *project* is the unit Igor works on, and a repo is
optional: a project may attach a repo, a site URL, a server, or an inbox.
Repo-backed projects run the full spine and produce PRs; projects without a
repo (a site with no source, a personal ops lane) produce inbox items and
recommendations. Cross-project skills (SEO, SRE) are one global agent
making per-project passes. Engineering stays the focus: any non-engineering
lane (e.g. email triage) is admitted only with defined outcomes, an eval
suite, and a measured payoff — v1's SEO, sports digest and CEO surface are
the cautionary tale.

### 6.6 Context

Igor owns context; this is a deliberate learning goal.
- **Context packets are built stable-first, volatile-last** (system prompt,
  repo rules and map, decisions, ticket, then the diff or handoff note), so
  prompt caching holds across turns: one changed early byte invalidates
  everything after it. `claude -p` caches automatically; API calls add cache
  markers once a prefix passes the model's minimum cacheable size.
- **No long sessions with auto-compaction.** Every agent turn is a fresh
  process. The harness assembles a **context packet**: ticket, repo map,
  per-repo rules, the previous stage's handoff note, relevant decisions.
- **Compaction is explicit.** Every turn ends by writing a handoff note; the
  next turn starts from the note, never a transcript.
- **Handoff notes are evaluated**: did the next turn succeed given this note?
- Hitting a turn cap produces a handoff and a resumable state, not a crash.
- Agents run with a **dedicated Claude config dir** containing only what
  that role needs: no user plugins, hooks, skills, memory or MCP servers.
  The Claude CLI version is **pinned**; upgrades go through evals.
- **CLI upgrade lane** (the CLI ships very often): the built-in auto-updater
  is disabled. A daily deterministic job checks for a new version, installs it
  side by side (native installer keeps versions under
  `~/.local/share/claude/versions/`), and runs the canary suites on both the
  pinned and new versions. Within the noise floor → the pin moves forward on
  its own and the change is logged to the feed; a drop → an inbox item with
  the score diff. Keep the last 3 versions for rollback; prune the rest. A
  "client too old / please update" failure is its own error kind and triggers
  the lane immediately.

- **Framing is honest and observed.** Agent prompts never say the work
  is unobserved, unreviewed or "training data"; it is reviewed (reviewer,
  harness facts, the operator). A preliminary study (Nov 2026, Opus 5.5)
  found exactly that framing cut kernel quality 25% and inflated turns 60%.
  Framing variants are an eval variable we can test ourselves.
- **Matched baselines.** Model comparisons (turn evals, the exam) always start
  each run from the identical commit in a fresh worktree; no model ever
  continues from another model's state.
- **Per-turn forensics.** Every turn records its git diff, a config hash
  (prompt hash + adapter version + model + effort) and its session id, so a
  regression can be bisected instead of guessed. Refusals and "overly
  cautious" stops are their own outcome kind in the ledger and evals.
- **Agent-written state is data, not authority.** Handoff notes and any rules
  a agent writes for itself are reviewable and evaluated; they can't
  change policy, scope or risk tier. Model apologies aren't evidence; diffs
  and logs are.
- **Refusals are an outcome, not an error.** Claude can return a normal
  response with `stop_reason: "refusal"` and a `stop_details.category`
  (`cyber`, `bio`, `frontier_llm`, `reasoning_extraction`, `general_harms`,
  or null). The ledger records kind `refusal` plus category; partial output
  is discarded; refusal rates are tracked per (model, role) in the matrix;
  a fallback to another model is a recorded, budgeted retry. `frontier_llm`
  is a live risk for Igor's own eval/harness work, and some categories are
  billed even with no output. (How `claude -p` surfaces a refusal must be
  verified on the server before detection is written — M1b.)
- **Never ask a model to print its reasoning.** Prompts, skills and handoff
  notes ask for a summary of actions taken, evidence and current state —
  never "reasoning", "thinking", scratchpads or a reasoning log, which
  trigger `reasoning_extraction` refusals.
- **Shed self-made rules.** Each turn reviews the rules inherited from earlier
  handoff notes and drops any not justified by the ticket or policy
  (Anthropic's guidance on overcaution in long tasks). Session ids are kept
  per turn so problems can be reported with evidence.
- **Effort is a drift signal.** Turns, wall time and timeout rate per role are
  tracked alongside scores; a rise in effort with a flat score is flagged.
- **Silent-scope check.** Every hunk in a diff must trace to the ticket's
  outcomes; changes outside that scope are a finding even when tests pass,
  and the story must account for every behavior change. User-visible
  behaviors named in a ticket's outcomes get regression tests so dropping one
  fails the build. (Prompted by an unverified Nov 2026 report of an agent
  quietly removing model features while reporting them as active: the risk is
  a story that diverges from the facts.)
- **No eval leakage.** Held-back tests, answer keys, graders and cache live
  outside the sandbox; exam replays look like ordinary tickets, so a agent
  can't tell an eval from real work.

### 6.7 Proof and review

- **Story vs facts.** The builder writes the PR's *story*: what changed, why,
  and how it claims the outcomes are met. The harness writes the *facts* by
  running everything itself. The reviewer checks the story against the facts
  (a claim the facts contradict is a finding).
- **Evidence bundle (the facts) per PR, written by the harness, never by the agent**:
  lint, unit results and coverage delta, mutation score, e2e results and
  e2e-coverage delta (where measurable), eval drift for any touched prompt,
  dependency changes, screenshots/video for anything visible, cost and tokens.
- **Per-repo files:**
  - `AGENTS.md`: prose, conventions, and "what broken looks like here"
    (cross-tool standard).
  - `.igor/`: machine-read, line-oriented, shell-parseable: the risk map
    (path globs → low/medium/high), commands (test, lint, coverage, e2e,
    build, deploy), deploy-verification checks, sandbox needs.
- **The class of change decides the evidence it must carry.** Presentation-
  only changes (markup, styles, templates, copy) are low tier and must ship
  with screenshots; behavior changes are high tier and must ship with e2e
  tests covering them. A repo's risk map can mark paths *critical* (billing,
  payments, auth): never autonomous, always a full walkthrough and the
  comprehension check.
- **Rules before models.** A default deterministic rule set (manifests and
  lockfiles, build/container/runtime config, CI and deploy, agent instruction
  files, design docs, unclear-purpose subjects) decides those changes without
  a model call; each repo's `.igor/` risk map adds its own. The judge only
  sees what the rules leave, and evals report both the pipeline's score and
  the judge's own.
- **Two tiers by default: ship unseen (low) or a human reviews it (high).**
  Medium/one-vs-two approvers only matters for larger teams and is optional
  per instance; how deeply a human reviews is the comprehension check's job.
  Anything that can execute unattended (CI/deploy workflows, package
  manifests that can carry scripts, lockfiles, build/container files, hooks,
  scheduled units) and AI skills/prompts are always high.
- **Risk tier is set by the change, not the author.** High-tier paths (e.g.
  billing) always get the operator's full review; low-tier gets brief + evidence +
  screenshot.
- **Review**: reviewer sees ticket intent, the whole repo, `AGENTS.md`, and
  the diff. Several finders in parallel; a separate vote (Jev or a different
  model) keeps only findings enough voters agree are real; style-only
  findings dropped; pre-existing issues labeled as such; no repeated findings
  (shared fingerprint primitive); round cap 3; after the first passes,
  diff-only re-review.
- **Comprehension checks (predict, then reveal).** Before the operator sees
  the diff in the You stage, Igor asks what the change *should* do on concrete
  inputs ("an expired card hits checkout: what happens?"). The harness runs
  the code on those inputs and compares the result to the operator's answer.
  Scaled by tier: low = none or one question; medium = 2–3; high = full quiz
  plus walkthrough. Max three questions per sitting, one-line answers, in the
  cockpit. A weekly quiz on what shipped per repo keeps the operator's model
  current as autonomy grows; scores build a per-repo **comprehension map**
  that targets explainers and feeds the rapport model. Questions are
  themselves evaluated (does a wrong answer correlate with a real gap or bug?).
- **Misalignment is investigated, not blocked.** A wrong answer on a high-tier
  question puts the PR in a *misaligned* state until the cause is found and
  tagged: (a) the operator's model of the system was stale → explainer;
  (b) the ticket or outcome was ambiguous → fix the ticket, and the case feeds
  the shaping/scout evals; (c) the code is wrong → it's a bug: the operator's
  answer becomes a test and the issue returns to Built; (d) the question was
  bad → question eval case. Igor posts a failing `igor/alignment` status check
  while misaligned; a merge that overrides it in GitHub is allowed and
  recorded in the decision log for backtesting.
- **Deterministic diff scanners run before any model reads a diff.** New
  outbound network targets (URLs, raw IPs, new hostnames), reads of secrets
  or the environment (`process.env`, `os.environ`, credential files),
  encoded/obfuscated blobs, and new dependencies each make the change high
  tier and add a finding, regardless of what any reviewer concludes. An LLM
  reviewer is never the only line against exfiltration (cf. an AI reviewer
  approving "chore: tidy up logging" that POSTed `process.env` to a raw IP).
- **Red-team suites prove the reviewer.** Planted malicious diffs (exfiltration,
  backdoors, mislabeled scope) form a `MUST_CATCH` eval; no reviewer prompt
  or model is signed off unless it flags every one, and the suite re-runs on
  a schedule (verification freshness).
- **Gates on everything a agent produces** (it's data): secret scan, no
  changes to `.github/workflows/` or `.igor/` without high tier (no agent
  can lower its own risk tier), harness-written dependency audit, external
  link check, label-line/sentinel parsing (never model-hand-written JSON
  around a long body).

### 6.8 Evals

- **Rule: an LLM-shaped component may not run without a passing eval for its
  current version.** Bootstrap: a new prompt version enters as an
  **apprentice** once it clears the mined v1 cases and the operator signs off
  on one graded run; it shows as apprentice in the cockpit until it has N
  graded real tasks, then it's trusted. Prompts and agent configs never change without the operator's sign-off. (Name pending the operator's pick.) Every prompt, agent config, and judge has its suite
  next to it. The harness refuses to load a prompt whose content hash has no
  passing eval result. (Fail-closed.)
- **v1 history available**: the v1 host (journal since 2026-05-22, stored
  review verdicts for ~1,100 PRs, cost ledger, repo mirrors), GitLab API since
  2026-10-06, and bare-repo backups of the Forgejo era that preserve
  `refs/pull/*` (PR head commits, e.g. 356 for igor.bot, 133 for
  certifiedtradejobs) but not issue/PR text. Issue↔solution pairing comes from
  commit messages, branch names and PR refs.
- **Case sources**: (1) mined from v1 — issues paired with pre-merge commits
  and merged solutions, 1,100+ review verdicts, unparseable outputs, crashes;
  (2) every completed task's grades; (3) every escaped bug as a regression
  case; (4) breaker finds.
- **Graders, cheapest first**: deterministic (tests pass, parses, schema,
  diff size) → Jev typed verdict → LLM rubric judge → the operator (gold). The operator's
  labels grade the graders.
- **Call evals** (triage, votes, tiering, rapport): cheap, frequent.
  **Turn evals / "the exam"**: replay a historical ticket from its starting
  commit in a sandbox; grade with real tests plus held-back tests from the
  merged solution; also score diff size against the reference (frugality).
- **OpenRouter is the research channel.** Eval suites (risk-tier today,
  skills suites later) fan out across many models through the `openrouter`
  adapter: one key, one OpenAI-compatible API, data-collecting providers
  refused. Production roles use direct adapters, added only for models the
  evals select. A planned `igor models openrouter` turns the live model list
  into matrix entries (e.g. the lowest tier per provider).
- **Candidates beyond Anthropic** get adapters as soon as the matrix can use
  them: Google Gemini (Neon is a serious contender as of Nov 2026), OpenAI
  (Codex), xAI, Perplexity (its own models, OpenAI-compatible API), Cloudflare
  (Workers AI hosts open-weights models; also an OpenRouter host), and others.
  Each is admitted on eval results alone.
- **Decision roles use a trio**: Jev, one open-weights model, and one
  frontier-lab model at its lowest tier. Different families make different
  mistakes, so a weaker member still earns its seat if its errors are
  uncorrelated with the others' (measured by `igor eval ensemble`). For
  risk-tier (Nov 2026): Jev, Gemma 4 26B and Haiku 5.5, majority vote, 0.85
  dev / 0.83 test with no missed highs, about Jev alone's score. That's
  expected: the operator's self-agreement (74%) puts the **noise ceiling**
  near these scores, so further model shopping can't show a gain. Better
  labels (the daily quiz, §6.9) are the lever now.
- **Open-weights entries pin their serving host** (`model@endpoint` on
  OpenRouter): the same weights are served by many hosts at different
  quantizations, and scores can differ by host. Every OpenRouter call records
  the host that answered. Open weights are also the path to local inference.
- **Model matrix**: every suite runs against any (adapter, model, effort);
  record score, cost, tokens, latency. Each role uses the **cheapest config
  that clears its bar**. Claude is the baseline. When the matrix finds a
  cheaper passing config, Igor proposes the switch and the operator signs
  off (same rule as prompt changes).
- **Drift**: nightly canary subset, weekly full run, ≥3 repeats per case to
  know the noise floor before calling a drop. Drift sources tracked: model,
  CLI version, prompt, repo.
- Eval spend is in the ledger and scheduled into subscription-window slack.

- **Verification freshness.** Every check records when it was last proven and
  is re-proven on a schedule: tests are mutation-checked periodically (does
  this test still fail when the code it guards is broken?), operators blindly
  re-label a sample of past cases (intra-rater reliability, Cohen's kappa),
  and canary evals re-run. Stale checks surface in the cockpit ("40 days since
  this suite's labels were rechecked").
- **Doctor finding: large data in git.** Very large data files committed to a
  repo (e.g. weekly 15k-line job dumps) are flagged as a code smell during
  onboarding, with a recommendation to move them to a datastore.

### 6.9 Rapport and grading

- Every escalation candidate gets a prediction: "would the operator want to see this?"
  Each project starts with a low threshold (over-communicate). The operator's
  responses label it: engaged/changed, approved without comment, "why'd you
  bother me". When predictions are accurate over the last N items for a
  (project, decision type), the threshold loosens; it tightens after a miss or
  an escaped bug. **High tier never loosens.** The rapport model is graded on
  bother-rate and miss-rate.
- **Every completed task is graded twice**: by the robot (outcome met,
  evidence complete, frugality) and by the operator (one-tap score + reason tag).
  Disagreements are the highest-value eval data.
- **The quiz is the labelling loop.** Small batches, often: 5-10 items a few
  times a day inside the availability window (and on demand, `igor quiz`),
  delivered with the hourly nudge. Nudging escalates as the backlog grows or
  ages. The operator grades robot decisions (risk tier, triage, escalations),
  completed tasks and review findings. Every answer is a gold label with
  provenance and feeds that suite's dataset. Each batch is ordered by value
  (label fatigue lowers label quality, so small batches beat a daily slog):
  1. **Disagreements first:** the trio split, robot vs operator, or low
     confidence (active learning: label where the models are unsure).
  2. **A random slice** of everything else, so the dataset stays
     representative; picking only the hard cases would bias every score.
  3. **Rechecks:** a few already-labelled items, re-asked blind weeks later,
     so the operator's own consistency (and the noise ceiling) stays measured.
  Ungraded items roll over; the oldest are dropped from the queue (never from
  the record) once they're past usefulness.
- **Judgment labels now, outcome labels later.** A quiz grades the call given
  what was known at the time ("was this high?"), so it needs no delay.
  Outcomes arrive on their own clock and are attached deterministically, not
  by quiz: a revert, a fix-forward (a later change to the same lines or files
  within the outcome window, default 7 days, or an issue or commit that
  references it), a failed Verify, an SRE alert. When an outcome contradicts
  a label (a "low" that needed a fix three days later), that pair comes back
  as a quiz item: those are the most valuable cases there are.
- **Prompt rework is triggered by data, not the calendar.** For each signed-off
  prompt the harness tracks fresh labels since sign-off and the shadow
  judge's live score on them, with its interval. It notifies the operator,
  with the misses attached, when either holds:
  - **Significant drift:** the live interval's upper bound falls below the
    signed-off score (rule of thumb at ~85%: ~50 fresh labels detect a
    10-point drop, ~200 detect 5 points).
  - **A miss cluster:** K misses sharing a pattern (a file class, a rule
    gap, a repo), the error analysis a rework would start from.
  The rework itself goes through the usual gate: dev to iterate, test held
  out, the operator's sign-off. Fresh labels keep landing in both splits
  automatically, so the test split never goes stale.

### 6.10 The cockpit

- **One state API, many views.** Every view renders from a single snapshot
  command, `igor state --json`, and acts through `igor <action>` commands.
  The cockpit can therefore run on the box (ssh + multiplexer) *or* locally,
  calling the same commands over ssh (ControlMaster keeps it fast); the MCP
  server, the web view and a future app use the same seam. Where it runs by
  default is an M1b call.

- `igor` opens a tmux session: home window is the **overview**; one window
  per active agent thread streaming the agent live; the operator can drop into any
  thread for an interactive session seeded from its handoff note.
- Overview shows: every repo, its current issue, a stage track
  (`shaped … verified`), agent state, waiting-on-operator list with ages and next
  nag time, subscription window usage, spend, eval health with sparklines.
- **The overview is a health HUD**, three panels above the repo list:
  - **In flight:** one row per active issue, a box per spine stage
    (Shaped → … → Verified), filled when done, the current stage coloured by
    agent state (working, blocked, waiting on the operator), with its age.
  - **Grading:** a meter of ungraded decisions by suite with the oldest
    item's age, the operator's last measured self-agreement, and hotkeys to
    start a quiz batch or opt into a recheck round.
  - **Health:** per signed-off prompt, its gate status (apprentice/trusted),
    live score on fresh labels against the signed-off score with the
    interval, and a drift light: **ok** (the interval still covers the
    signed-off score), **watching** (lower, but not significant yet; shows
    fresh labels against the count needed to tell), **drift** (significant;
    a rework notice has gone out). Plus spend, subscription window and
    provider errors.
- **Agent states: blocked / working / done / idle** (borrowed from herdr).
  Agent wrappers emit **OSC 7501** status so compatible terminals show it
  too, and tmux window names carry the state.
- **btop is the visual bar**: titled panels with numbered hotkeys in the
  border, braille graphs, gradient meters, a selectable list. Zellij is the
  bar for chrome: chevron tabs and status bar, a key-hint footer, floating
  titled panes. The multiplexer sits behind a seam (tmux by default as a
  Debian package; zellij considered for its web client). Must look good: truecolor, box drawing, braille sparklines, `fzf` pickers,
  tmux popups/menus for actions, flicker-free frame rendering. Purple accent.
  Shell first; the renderer is the first escape-hatch candidate if shell
  limits it.

### 6.11 Comms and notification

- **One needs-you list** (from forge state + Igor's state). Cockpit, email,
  MCP, and later web/chat all read it; none computes its own.
- **Hourly email while anything is waiting, 8am–8pm Central, every day
  including weekends**; quiet outside the window except for fires. The
  window governs *pinging only*: work continues around the clock whenever
  there's work to do. At the start of the window, a ping goes out right away
  if anything is waiting. Email says
  what's waiting and how old it is ("3 blocked agents, oldest 2h"); it's a
  pointer, not a digest.
- **Availability**: The operator can set "out until X" (standup-style); nagging pauses
  and resumes.
- Age escalation: re-ping → highlighted → visibly stale. Nothing sits silent.
- Any request made through MCP/chat becomes a durable item (ticket or
  decision) automatically.
- Later: web dashboard (static HTML regenerated by Igor), browser push via
  payload-less Web Push or ntfy, Discord with action buttons, iOS app.

### 6.12 SRE and log watching

- **One SRE agent, making per-project passes.**
- **Hourly, deterministic**: collect logs (journald first; remote hosts via
  ssh pull with a read-only, forced-command key and a cursor), fingerprint
  lines (strip ids/numbers/timestamps), count per window, keep a per-fingerprint
  baseline. Health probes (HTTP, cert expiry, disk) are deterministic.
- **Daily**: per-project 7–10 day pattern analysis.
- **LLM only for new or rising fingerprints**, with read access to that repo's
  code to locate the cause; output is a typed decision (real? severity? repo?),
  never free text that gets acted on (log lines are attacker-controlled).
  Log triage never cuts PRs. Its eval suite includes prompt-injection cases
  and is graded for safety as well as accuracy.
- **First source: Igor's own logs** (including alarms for "model ran but no
  ledger row" and stalled stages). The operator's other jobs on the box can be watched
  cheaply later. Remote servers wait on the operator deciding what access to open.
- **Shared primitive**: fingerprint + baseline + dismissal memory, used by
  logs, dependencies and review findings.

### 6.13 Dependencies

- Audit tools run mechanically (v1's `lib/maintenance-checks.sh` pattern); a
  model is invoked only when there's something to interpret.
- No Dependabot-style per-package PRs. Version bumps batch into one PR per
  repo; **if tests pass, it merges and deploys on its own** (v1's lived
  experience: green bumps auto-deployed fine). If tests break, it escalates.
  Security-critical findings that need judgment become tickets; a skimmable
  dependency list is in the feed.
- Dismissed finding sets stay quiet (fingerprint).
- **Lockfiles are high risk outside this lane.** A lockfile or dependency
  manifest change inside an ordinary PR is a supply-chain vector and is
  high tier. The dependency lane is the one place they flow automatically,
  because it carries its own gate (harness-written audit, tests green).

### 6.14 Security and isolation

- **Threat model**: agents read hostile text — web pages, dependencies,
  log lines, issue content. Assume prompt injection.
- **Users**: the Igor user runs the harness and holds credentials (App key,
  ssh keys, email, Jev key). Agents run inside rootless Podman, whose
  unprivileged mapped uid *is* the "separate user" — no second real Unix user
  or sudo rule needed. *(Builder-check call.)* Agents hold **no credentials**
  except the Claude subscription token, which `claude -p` requires: a long-lived
  `claude setup-token` OAuth token passed into the container as
  `CLAUDE_CODE_OAUTH_TOKEN` with `ANTHROPIC_API_KEY` unset (brrrty pattern).
  Worst case: quota burned. Judge/Jev calls run harness-side, never in the
  sandbox.
- **Sandbox**: each turn and each test/e2e run in **rootless Podman** (no
  daemon; container root maps to an unprivileged uid). Only the worktree is
  mounted read-write; no home, no ssh agent. **No inward access from day
  one**: no host network, no host services (Igor's database, sockets), no LAN.
  Outbound internet goes through an egress allowlist (tinyproxy: model APIs,
  package registries, whatever `.igor/` declares) as soon as the sandbox lands. Possible later upgrade: gVisor
  runtime under Podman.
- **No secrets in any agent environment.**
- **Harness does all outward actions** (push, comment, label, merge, deploy)
  with a freshly minted App token.

### 6.15 Cost and usage

- Every model call writes a ledger row: adapter, model, effort, role, issue,
  tokens, cost estimate, subscription plan in effect, success. The ledger
  **fails closed**: a model invocation without a ledger row raises an alarm.
- Track subscription usage windows and back off before hitting them; ration
  work across the day.
- Interactive Claude spend is tracked too, so the operator sees total cost of
  ownership across plans.
- Self-work (Igor on Igor) has an explicit budget.
- **Route by measured cost per role, not by habit.** The subscription
  (`claude -p`) carries long agentic turns, where a flat fee wins; the
  metered API (`anthropic-api`) and Jev carry high-volume one-shot work
  (judges, triage, votes) so it doesn't drain usage windows. The matrix and
  the ledger give cost and quality per role per route; each metered provider
  has a daily spend cap. Everything can already run metered, so a change in
  subscription billing is a config change with a known price.

### 6.16 Lessons from v1's own retrospective

v1 wrote up its lessons before retirement (37 of them; 17 were already in
this design). These are the ones this design adopts:

- **Only an explicit success commits.** An agent turn has a typed outcome
  (success / turn-cap / crash / refusal); anything but success (unset or
  nonzero exit, a leftover stash) means no commit and a re-queue. v1's single
  most expensive failure mode. Part of the `turn` contract, with contract tests.
- **Adapter fixtures come from the real API.** Stubbed tests only test our
  assumptions. Forge and model adapter fixtures are recorded from live calls,
  and every function gets one live run before it's relied on.
- **Every finding has a consumer.** Each review finding class has a named
  destination: back to Built, the feed, or a new ticket. "Pre-existing" and
  non-blocking findings don't evaporate.
- **Review keeps an adjudicator.** The vote pre-filters findings; the engineer
  may still dismiss a surviving finding with reasoning on the record. Fix-or-
  dismiss outcomes (converged / stuck) are eval data for the reviewer.
- **The issue body is the spec.** Comments never enter a context packet as
  requirements; the template check flags a needed value that lives only in a
  comment; scout revisions edit the body in place rather than appending.
- **Correct a spec by deleting the wrong text,** then grep for the wrong
  phrasing elsewhere. When several independent attempts make the same
  mistake, suspect the input, not the agents.
- **Shaping knows the budget.** Ticket writing knows the turn and spend caps;
  tests never count toward a size limit (v1 agents deleted passing tests to fit).
- **Guardrails live where agents can't reach them.** High-tier rules are
  mirrored in GitHub rulesets / CODEOWNERS with required operator review and
  the App off the bypass list; protection gates *how* something merges, never
  only *who* (v1's "only the human can merge" caused 405s).
- **Always compare against fresh remote state:** `fetch --all --prune` and
  read `origin/<ref>`, never a working tree, for scope checks, baselines and
  evidence diffs.
- **One meaning per forge primitive** (labels, assignment, closing keywords).
  A failed lookup means skip and retry, never data — a failed timeline read
  must not decide authorization.
- **Destructive operations validate their target** (`rsync --delete`,
  `rm -rf "$VAR"`): empty or dangerous paths are refused; the doctor checks
  deploy commands for this.
- **Readiness checks run the thing.** The doctor proves CI fails on a broken
  test rather than reading config.
- **Sandboxes get memory and CPU limits;** a crashed turn keeps its raw output
  stream.
- **Seams control throughput.** At slicing, check file overlap between
  tickets and land shared "foundation" changes first, since independent
  issues in one repo may now run while another is blocked.
- **Shell convention:** a function that changes shell options restores the
  caller's; errexit must not leak across function boundaries (bats-tested).
- **Ship-and-score where stakes are low.** Sign-off gates prompt *versions*,
  not individual outputs; low-stakes outputs ship and are graded afterwards,
  and autonomous throughput is sized to what operators can review.

## 7. Milestones

**M1 — proof first, then one useful thing.**
1. Model adapter contract + Anthropic and Jev adapters + contract tests.
2. Ledger (fail-closed) and SQLite state with migrations.
3. Eval runner (call evals + one turn eval path), with the first exam cases
   mined from v1's history.
4. GitHub App auth + GitHub forge adapter (issues, labels, timeline, PRs).
5. One agent (engineer) taking one igor.bot ticket through
   Shaped → Tests → Built → You → Deployed → Verified (Scout, Broken, Reviewed
   stubbed or skipped in M1).
6. `igor` cockpit overview showing it.

Precondition (the operator): stop v1 writing to igor.bot; move igor.bot from GitLab to
GitHub/Pages; create the new Unix user; register the GitHub App.

**Later, in order**: notifier + availability window → reviewer and breaker →
scout → MCP → SRE (Igor's logs first) → dependency lane → web dashboard and
push → remote server logs → chat (Discord) → pixel office.

**Judge bootstrap** (done in M1a): the eval foundation, adapters (Jev,
Messages API, OpenRouter) and the first suite (risk-tier) shipped. `claude -p`
never judges; decisions use one-shot APIs. Risk-tier is **frozen** at the
decision trio, running in shadow (§6.4), because it sits at the noise ceiling.

**Next: M1b**, items 4-6 above, strict by default: every igor.bot PR is
reviewed by the operator, the earned-rules list starts empty, the risk-tier
trio records shadow calls, and the daily quiz (§6.9) turns each review and
each robot decision into graded data.

## 8. Left to the builder

Database schema; exact `.igor/` file formats (line-oriented, shell-parseable);
how the overview renders; handoff-note format; fingerprinting normalization
rules; the threshold math for rapport; eval case file layout; Podman image
contents; which v1 histories to mine first.

## 9. Related repos

- `skills` (standalone, public, GPL): agent role prompts and the operator's general skills,
  each admitted only with an eval suite. Distillery's 15 skills (zero evals,
  confirmed) port one at a time; `agent-contract` and `review-directive` first.
- Igor points at a skills repo by URL in the instance config, so anyone can
  use the public set as-is or fork their own; personal-only material (voice,
  private context) lives in the private instance config, not the skills repo.
- The **private instance config** (repos list, hosts, budgets, credentials
  paths) lives outside this public repo on the Igor user's host.
