# Igor harness: design

Date: 2026-11-30 · Status: draft for the operator's review · Public, built in the open

Replaces the bash build of `2026-11-27-igor-v2-design.md`. That document
stays as history; its lessons and security decisions still apply unless this
one says otherwise.

## Words used here

- **Item:** one piece of work, from a half-baked idea to a shipped change.
- **Step:** one stage of a workflow (shape, build, review…).
- **Workflow:** the fixed list of steps an item goes through, and which step
  follows which.
- **Role:** a kind of agent, such as `pm` or `builder`.
- **Artifact:** the finished output of a step, checked against a format:
  a spec, a branch, a proof packet. Never a chat transcript.
- **Settle:** hand back an artifact that passes its format check.
- **Engine:** the program that actually runs an agent (`claude` in v1).
- **Gate:** a plain command that must pass, such as lint, types or tests.
- **Check:** a gate added because of a pushback, proven to catch the
  mistake it was added for.
- **Tripwire:** a rule that stops an item and calls the operator when
  something is going wrong.
- **Judge:** a model that grades work. **In the shadow** means its grade is
  recorded but nothing waits on it.

## 1. What Igor is

**Igor: the harness that pushes back.** On agents, which can't skip a step
or write their own proof; and on the operator, whose work can't ship while
a pushback is open, and who gets called when a tripwire fires.

Igor is a harness that enforces a way of working with coding agents and
learns from the operator's corrections. It is not an agent manager: running
several agents and seeing which one needs you is already solved (herdr,
Vespin, Repomon). What Igor adds is the rules for how work gets done:

- every item goes through a fixed workflow that the operator drew, and code,
  never a model, decides which step comes next;
- the operator is called twice per item (approving the plan, approving the
  result) and otherwise left alone;
- when the operator pushes back, the repo gets better: the pushback becomes
  a check proven to catch the original mistake, or a change to the code that
  makes the mistake impossible;
- every approve or reject is recorded as a score for the role that did the
  work, so test sets for agents build up from real use.

It is built in TypeScript, using the same process it enforces, with every
line reviewed. The near-term goal is Igor building Igor.

## 2. Goals, non-goals, anti-goals

**Goals**
- One inbox across all projects (`[owner/repo] #12 spec ready`), drawn from
  the record, never from a chat.
- Small sessions with a purpose: each one belongs to one item and one step,
  and ends by settling an artifact.
- The workflow is a data file, so others can define different processes on
  the same core.
- Every pushback tracked until it is resolved, with proof.
- The riskier the change, the more evidence the operator is shown, and Igor
  gathers that evidence, never the agent that did the work.
- Numbers the operator can quote: checks added, rounds before approval,
  repeat pushbacks, reverts, tripwires.
- Easy for a friend to try on a Mac: `brew install`, `igor init` in a repo,
  their existing `claude` login. No Node, no Bun, nothing else to install.

**Not in v1**
- Web dashboard, phone app, notifications.
- GitHub App, GitHub webhooks, deploys, rollback.
- The podman container sandbox (comes back as a stricter mode for the server).
- Engines other than `claude`.
- Judges that can block work.
- Installing Igor as a background service (launchd/systemd).

**Failures even if it works**
- A chat as the source of truth: work started, tracked or decided in a
  conversation instead of in the record. Chats happen inside one item and
  count only once they settle an artifact.
- An agent choosing the next step, or writing its own proof.
- Feedback that disappears: a pushback with no recorded outcome.
- Markdown nobody asked for, or comments that justify a workaround.
- Dependencies the operator didn't approve.
- The operator's personal Claude setup (plugins, hooks, memory, MCP servers)
  loading into agent runs.
- Reviews that go round forever, or work that silently grinds.

## 3. Constraints

- **Language and runtime:** TypeScript on Bun, which runs `.ts` files
  directly and has the test runner, package manager and SQLite (`bun:sqlite`)
  built in. All database code still lives in one folder (`src/store/`).
- **Dependencies:** none at runtime. Development tools only with the
  operator's approval: `typescript` and `@biomejs/biome` are approved.
  `@types/bun` is needed for type checking and waits on the operator's approval. A check
  fails the build if `package.json` or `bun.lock` lists anything else.
- **Platforms:** macOS first, Debian second, same code. No Windows.
- **Engine and billing:** agents run through the official `claude` command
  on the user's subscription: `claude -p` for agents that run on their own,
  interactive `claude` for the operator's sessions. Other harnesses can't use
  a Claude subscription, so pi and others wait until later.
- **Licence:** GPL-3.0. Plugins are separate programs that talk to Igor by
  piping JSON, so they can use any licence. The operator owns all the
  copyright; before accepting the first outside contribution, decide whether
  to ask contributors to sign an agreement that allows relicensing.
- **The public repo stays generic:** "the operator", no names, hostnames or
  credentials.
- **No root:** never sudo.
- **Install:** `bun build --compile` produces one file with nothing else to
  install, for macOS and Linux. It is published on GitHub releases and as a
  Homebrew formula in the operator's existing tap (which holds casks today;
  a command-line tool is a formula, and formulas work on Linux too). The
  command is `igor`; if it is ever published on npm, the name is
  `igor-harness` (`igor` is taken).
- **Secrets:** never passed as command-line arguments; files are mode 600.

## 4. Approaches considered

**A. Own a small core in TypeScript on Bun; `claude` does the agent work.
Chosen.** Igor holds the items, the workflow, the gates, the proof, the record and the
score. Agents run as `claude -p` processes. Everything else (engines,
GitHub, incoming work, screens) plugs in. Igor owns all the state and the
rules; Claude Code owns the think-then-use-a-tool loop inside each agent run;
the subscription keeps paying for it.

**B. Build on pi.** Pi is MIT-licensed and made for building harnesses, and
MIT code can be used in a GPL project. Not for v1: using Claude through pi
needs a pay-per-use API key, and it ties Igor to someone else's plans. The
most likely second engine.

**C. Use an existing inbox (Vespin, Traycer, Repomon) and add Igor's rules
on top.** Least code for the inbox, but those are desktop apps or products
with their own idea of how work flows; Igor's rules would be fighting them,
and the operator wants to own the data.

**D. LangGraph.** Its ideas fit and Igor borrows them: steps, branches
chosen by conditions, saved progress, pausing for a human. Not used as a
library: its steps are quick model calls inside one program; Igor's are
agent runs lasting minutes to hours, with state in SQLite.

**What already exists, each covering one piece:** worktree and session
managers (workmux, herdr, Rex); spec-first workflows with review stops (Spec
Kit, Kiro, BMAD, Traycer); review feedback turned into lint rules
(codemyrules, Qodo Rule Miner, Factory's "linters direct agents" practice).
None found makes shipping wait on a pushback being resolved, or scores each
role from the operator's decisions. Borrow freely: codemyrules' rule writing
could become the builder's skill for writing checks.

Node 26 was considered instead of Bun: it has a long support window, but a
friend would need Node 26.13 or newer installed, and its SQLite isn't final.
Bun won because Igor ships as one file with nothing to install (the way
Claude Code ships), and its SQLite is stable. The TypeScript is the same
either way.

## 5. Design

### 5.1 The pieces

- **Item:** belongs to one project, is at one step of its workflow, and is
  with exactly one actor: the operator or a role.
- **Inbox:** there is one, the operator's. It holds every item across all
  projects that is with the operator, plus items with nowhere else to go,
  and can be filtered by project. Items with a role are shown as "with pm",
  "building" and so on; roles have no inbox of their own, `igor work` simply
  runs whatever is with a role.
- **Role:** a prompt, what it may touch, the artifact format it must return,
  and which engine and model run it. v1 roles: `pm` and `builder`.
- **Agent run:** one run of a role on one item at one step.
- **Artifact:** JSON that passes the step's format check, plus files.
- **Job:** work that starts without the operator, on a schedule or a
  trigger. A job can only create items or attach artifacts; it never skips
  the workflow.
- **Pushback:** the operator's rejection of an artifact, tracked until it
  is resolved (5.6).

### 5.2 The workflow

A workflow file lists the steps, who does each one (a role, `operator`,
`gates`, `proof` or `ship`), the artifact format each produces, and which
step follows depending on the result. v1 ships one workflow, `change`:

```
idea (operator writes a few lines)
  → shape      pm         artifact: spec (goal, what counts as done, proposed tests
                          and the mistake each one catches, risk tier,
                          optional throwaway builds: one quick try, or the
                          smallest, biggest and just-right versions)
  → approve    operator   approve → build · push back → shape · open session
  → build      builder    artifact: branch + summary, in its own worktree
  → gates      gates      lint, types, tests, the project's checks; fail → build
  → proof      proof      Igor gathers the evidence for the tier (5.7)
  → review     operator   approve → ship · push back → build · open session
  → ship       ship       local merge, or `gh pr create` if the project wants PRs
```

`change` is the default and the only workflow v1 documents. Projects can
write their own workflows from the same kinds of steps, but these rules hold
in every workflow and can't be configured:

- code picks the next step, never a model;
- Igor gathers the proof, never the role being reviewed;
- a pushback is resolved only as 5.6 says, and shipping waits for it;
- every operator decision is recorded against the role it scores;
- personal config never loads into agent runs.

Igor is opinionated: the shape of a workflow is configurable, the rules of
the game are not.

Retries and tripwires (5.8) are built into the code that moves items, not
into the workflow file.

The pm may do throwaway builds while shaping: it gets its own disposable
worktree with the same sandbox as the builder, and only its spec survives.
*(My call after review.)* `igor work` runs one agent at a time in v1. *(My
call after review.)*

### 5.3 What the operator can do

On any item in their inbox, from any role, the operator can:

1. **Approve:** the item moves to the next step.
2. **Push back:** a note goes back to the role that sent it (5.6).
3. **Open a session:** starts interactive `claude` in the item's worktree,
   already loaded with the item, its artifacts and open pushbacks, and told
   which artifact the session has to settle. `igor settle <id> <file>`
   checks and records it. Leaving without settling leaves the item where it
   was, and the session can be picked up again later (5.11).

The operator's sessions run as the operator: their own `claude` login, their
plugins, skills and memory, no sandbox. Agent runs use the instance's
long-lived token (from `claude setup-token`, stored mode 600, passed in an
environment variable) with all personal setup stripped (5.4). On the server,
sessions run on the server, so the Igor user there has both: a normal login
for sessions and the token for agents. An artifact settled in a session is
recorded as the operator's, and the artifact it replaced is marked
"rewritten by operator" against its role.

### 5.4 Engines

Igor hands an engine a request and gets back one of a fixed set of results.

- In: the role's prompt, the item's context, the folder to work in, the
  artifact format, and limits (time and number of turns).
- Out: `success`, `turn_limit`, `timeout`, `crash` or `refusal`; the
  checked artifact on success; usage; and the path to the run's full log.

Only `success` with an artifact that passes its format check moves the item
on. Anything else is recorded and counts toward the tripwires. Every run's
full log is kept.

The `claude` engine runs `claude -p`, logging every event
(`--output-format stream-json`), asking for the artifact in its format
(`--json-schema`), and adding the role's prompt. The user's personal setup
must not load: no plugins, hooks, skills, memory or MCP servers
(`--setting-sources`, `--strict-mcp-config`, `--disable-slash-commands` and
a generated `--settings`). Claude Code's own sandbox is on, using the
operating system's built-in sandboxing (Seatbelt on macOS, bubblewrap on
Linux): it can only write inside the item's worktree, can only reach
listed hosts, and refuses to start if the sandbox isn't available. That
sandbox covers shell commands, not the whole `claude` process; it is the v1
default, not the server's security boundary.

### 5.5 What an agent or session sees

Every agent run and every operator session belongs to one item and one
step. Igor builds what it sees from the record: the item, its artifacts so
far, open pushbacks, and the project's rules. The spec is the requirement;
comments and chat are not.

### 5.6 Pushback

Every pushback gets two fixes, and both must land before the item ships:

1. **Fix the work.** Always.
2. **Stop the mistake happening again,** using the strongest of these that
   works:
   - **Make it impossible:** change the code so the mistake can't be written
     at all. For example, a function that only accepts a file path, so
     nobody can pass a large value on the command line; or a type that won't
     compile if a case is missed.
   - **Catch it automatically:** add a check. A lint rule, a banned pattern
     (a code smell flat out forbidden), a type rule, an import ban, a new
     static checker, or a test. A check counts only once Igor has run it on
     the rejected work (it must fail) and on the fix (it must pass).
   - **Watch for it:** only when neither of the above is possible yet. The
     builder writes down why, and the operator must accept that reason at
     review; accepting it is a recorded decision like any other. Some pushbacks
     are judgment ("this name is confusing", "wrong approach") and no honest
     check exists. The mistake is still fixed in the work and recorded under its
     name; if it happens again on the same project, watching is no longer
     allowed and the builder must make it impossible or add a check before the
     item ships.

```
open → work fixed + (impossible: change landed
                     | check: added and proven
                     | watch: reason recorded)              → resolved
```

- **Who does it:** the builder, in the next build round. It fixes the repo
  first (the change or the check), then fixes the work against it, and says
  which kind it chose and why.
- **Who confirms it:** the operator, at the next review, where each
  pushback shows how it was resolved (`#3 argv-limit · check
  no-large-argv · proven ✓`). Disagreeing is another pushback.
- **Decide first, talk if needed:** the builder decides how to prevent the
  mistake without asking, and the operator judges the result. A pushback
  can also be written in a session (5.3) when the operator wants to talk it
  through first; the session settles the pushback note. How often the
  operator rejects the builder's choice is tracked; if it is often, this
  rule gets revisited.
- **Naming:** each pushback gets a short name for the mistake
  (`argv-limit`, `comment-justifies-hack`). The builder proposes it, reusing
  one the project already has where it fits; the operator confirms it.
- **Repeats:** a pushback with the same name as an earlier resolved one on
  the same project is a repeat. It trips a tripwire (5.8), and it can't be
  resolved by watching.
- **Where checks live:** a check is a command listed by name in the
  project's `.igor/` config, run against a commit, so Igor sees which check
  was added from the config change.
- **Pushbacks on a spec:** the "work" is the spec; making it impossible
  means changing the pm's prompt or the spec format, and checks can test a
  spec's JSON too.

Every pushback keeps the rejected work, the operator's note and the fix.
Each one is a future test case for agents, and a before/after pair showing
what the operator prefers.

### 5.7 Proof by risk tier

The pm suggests a tier in the spec; the operator confirms it when approving.
Igor gathers the evidence; the builder never writes it.

| Tier | Evidence shown |
|---|---|
| low | gates passed, files and lines changed, names of tests added or changed |
| medium | low, plus each new test failing before the change and passing after it, plus the full diff |
| high | medium, plus each mistake the spec worried about matched to the test that covers it, and anything the gates skipped |

The judge from the bash build that set risk tiers is not brought over in
v1. The operator sets the tier, and those decisions become the data to
grade a future judge against.

### 5.8 Tripwires

Plain rules with default values. When one trips, the item stops and lands in
the operator's inbox with the evidence. They never fire when things go well.

- a step runs longer than its time or turn limit;
- an item goes from build to review and back more than 3 times;
- a repeat pushback (5.6);
- a gate passes and then fails on the same commit (a flaky gate).

### 5.9 Judges

Judges run in the shadow only: their grade is recorded beside the
operator's decision, and nothing waits on it. Igor measures how often each
judge agrees with the operator, per role and tier. A judge can only start
blocking work by a later decision based on that data. No judge ships in v1;
the record is designed so one can be added without changing the database.

### 5.10 The record and the score

Everything lives in one SQLite database in the user's state folder
(`~/.local/state/igor-harness` on both platforms), shared by all projects.
Artifacts and run logs are files next to it, pointed to from the database.
History is never edited: every step change, run, decision and pushback is
added as a new event, and the current status is worked out from the events.

`igor score` shows, per project and overall: checks added, pushbacks per
item, rounds before approval, repeat pushbacks, reverts, tripwires fired.

### 5.11 The command center and commands (v1)

`igor` on its own opens the command center: one full-screen view, like an
app. A status strip across the top is always visible; below it, `tab`
switches between sections (Inbox, Running, All, Score). It is drawn with
plain terminal codes, no libraries, and works in any terminal; its keys and
attaching should feel familiar to tmux users.

```
 IGOR · personal   needs you 2 · running 1 · checks +14 · rounds 1.3↓ · tripwires 0
 ──────────────────────────────────────────────────────────────────────────────
 [Inbox 2]  Running 1  All  Score                              filter: igor,igor.bot
 ──────────────────────────────────────────────────────────────────────────────
 ▸ [owner/repo]   #12  shape ready      tier: low
   [owner/site]    #9  review ready     tier: high  ⚠ 3 rounds
 ──────────────────────────────────────────────────────────────────────────────
 tab section · enter open · a approve · p push back · r retry · / filter · q quit
```

Operator sessions keep running when the operator leaves them, and Igor
owns the keys for leaving. Enter on an item starts its `claude` session in
the background, bound to the item by a session id Igor chooses (`claude
--bg --session-id`), and shows it by running `claude attach` inside a
terminal Igor controls (Bun's built-in `Bun.Terminal`, no dependency). Igor
passes every key through to `claude` except one reserved key, which returns
to the command center; the session keeps running and the item shows
"session open". A one-line bar at the bottom of the session shows that key,
the way Zellij always shows its keys instead of hiding them behind a prefix.
Ctrl+Z keeps its normal meaning. If the session has ended, Enter resumes the
same conversation (`claude --resume`). *(To settle with a spike: which key is
free in `claude`, how resizing behaves, and that `claude attach` behaves
inside Igor's terminal.)*

Inside tmux, Enter opens the session in a new tmux window named after the
item (`#12 shape`) instead, and the command center stays where it was. Other
terminals that can open windows (Rex, herdr) can get the same treatment
later.

`igor init` runs once per repo and registers it; the record and the command
center are shared across every registered project. Narrow the list with `/`
(type to filter) or `igor -p <name>[,<name>]`.

One instance per account (one Unix user on one machine), with its own
projects, record and token. A work laptop and a personal server are
separate instances, and nothing crosses between them. `igor --host <host>`
opens a remote instance over ssh.

Item numbers are unique across the whole instance, so `#12` means one item
wherever it is typed; the project is shown beside it (`[igor] #12`).

Everything the operator does is a key in the command center, with the keys
always shown on screen. The same actions exist as commands for scripts and
remote use; nobody needs to remember them:

```
igor                         the command center
igor init [path]             onboard a repo (writes .igor/ config), once per repo
igor doctor [path]           check the machine and the repo by running things
igor -p <names>              the command center, only those projects
igor idea "<text>"           new item in this project
igor inbox                   the operator's inbox, all projects
igor show <id>               an item, its artifacts, pushbacks, proof
igor approve <id>
igor push <id> "<note>"      push back
igor open <id> / igor settle <id> <file>
igor work                    runs agents for whatever is with a role
igor score
```

Each repo's `.igor/` config says which workflow it uses, the gate commands,
which hosts agents may reach, and whether shipping opens a PR.

### 5.12 Onboarding a repo and `igor doctor`

`igor init` is onboarding. It looks at the repo for its existing commands
(package scripts, a Makefile, common lint and test tools), proposes the gate
commands, writes `.igor/` once the operator confirms them, and ends by
running `igor doctor`.

`igor doctor` checks by running things, not by reading config:

- **The machine:** `claude` installed and logged in, the agent token
  present and mode 600, git, the sandbox available (on Linux, `bubblewrap`
  and `socat`), `gh` if the repo ships through PRs.
- **The repo:** each gate runs and passes on the current `main`; then, in a
  throwaway worktree, Igor breaks something on purpose (a failing test, a
  lint error) and confirms the gates catch it. A gate that can't fail is
  reported as broken.

A repo with no gates can still be registered, but nothing in it can ship;
Igor offers to file the missing gates as the repo's first items. Doctor runs
again whenever the gate config changes.

### 5.13 Plugins

Later, engines, GitHub, incoming work and other screens are separate
programs that talk to Igor by piping JSON, one message per line each way.
In v1 the `claude` engine and the ship step are built in, but their requests
and responses are already plain JSON, so moving them out into separate
programs later changes how messages travel, not what they say. Starting and
finding plugin programs comes later. *(My call after review.)*

### 5.14 Remote use

The server runs the same `igor`. `igor --host <host>` runs it there over
ssh, command center included. No background service, open port or login in
v1.

## 6. How it gets built

- **Using its own process, by hand.** Until `igor` can run its own `change`
  workflow, the operator and Claude follow it manually: an idea, a spec the
  operator approves, a build, gates, review with pushbacks fixed and
  prevented. Whatever manual step feels like busywork is the next thing to
  automate.
- **Every line is reviewed, critically.** We pause at the end of each
  module. No PRs while building together; commits go straight to `main`.
- **Every correction is fixed and prevented,** as 5.6 says. The first
  checks: strict TypeScript; Biome for lint and formatting; no comments in
  code or tests; no new markdown outside `docs/superpowers/` and the README;
  the approved-dependencies list; feature folders may only use each other
  through one entry file.
- **The folders explain the code.** One folder per feature under `src/`
  (`item`, `workflow`, `inbox`, `engine`, `gates`, `proof`, `pushback`,
  `session`, `store`, `cli`), each with one entry file that the others
  import.
- **TLA+** (a tool that checks every possible order of events) gets used
  on items, pushbacks and the runner's lock and retries once their rules
  settle, not before the first version works. The checker is `everystate`
  (MIT, a single binary, no Java).
- **Igor builds Igor:** the goal is Igor taking an idea for its own repo
  through `change`, with the operator approving twice.

## 7. Starting over

Done by Claude with the operator before the plan's first task; the plan
starts from a cleaned `main`.

- Tag `bash-final` on the current `main` and on the M1b branch; close PR #35
  without merging, with a note pointing at the tag.
- One commit on `main` deletes the bash build (`bin`, `lib`, `tests`,
  `containers`, `contrib`, `evals`, `migrations`, `Makefile`,
  `docs/overnight`, `docs/concepts.md`, `docs/evals.md`), keeps `LICENSE`,
  `docs/superpowers/` and `docs/backlog.md`, and replaces the README with a
  short placeholder.
- On the server: the private datasets and the database are archived to a
  dated folder; the bash checkouts are removed; the Igor user, podman
  images, outbound proxy and GitHub App key stay.
- Lessons kept, not code:
  - an agent run ends with one of a fixed set of results, and only success
    commits;
  - test data for outside services is recorded from real calls, not made up;
  - the spec is the requirement;
  - anything that deletes checks its target first;
  - large values never go on the command line (Linux limits each argument
    to 128KB);
  - for agent test sets, the real answer must pass its own grading, on the
    same tool versions, before a test case counts.

## 8. Left to the builder

The database tables and event formats; the workflow file format; artifact
formats beyond the fields named here; how the inbox looks; the exact
`claude` flags and generated settings; where worktrees live; the plugin
message format; how each check is written.

## 9. Later

- Web dashboard and phone access.
- Background service.
- GitHub App and GitHub as a source of work.
- Sentry and scheduled jobs.
- pi and other engines.
- Shadow judges, including the risk-tier judge.
- The stricter podman mode.
- The test set from the operator's work repos.
- TLA+ models.
- **Find the state machines nobody drew.** A job that asks an agent to find
  the implicit state machines in a project, write each as a TLA+ model and
  let `everystate` try every order of events; each counterexample becomes
  an item.
- **Silent friction tracking.** A job reads every run's log for things that
  went wrong but didn't stop the agent: failed commands, wrong runtime
  versions, retries, slow searches for information. Each gets a short name
  and a count, never an interruption. Once a week the most frequent ones
  become items. v1 already keeps every run's full log, so this needs no
  change to v1.
