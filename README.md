# Igor

> "Wait, master, it might be dangerous… you go first."
>
> — Igor, *Young Frankenstein* (1974)

## Prerequisites

- Linux or macOS with `curl`, `gh` (signed in), `git`, `tar`, `tmux`
  and Node 22.19+. On Linux, bubblewrap.
- A model provider [pi](https://pi.dev) can sign in to, and an
  OpenRouter key with a spending limit for the `advise` role.
- A dedicated GitHub account or a GitHub App ID and private key.

The installer adds Bun and pi when they're missing.

## Install

On your own machine:

```sh
bash -c "$(curl -fsSL https://raw.githubusercontent.com/joshtronic/igor/main/install.sh)"
```

On a server, as a Linux account kept for Igor:

```sh
bash -c "$(curl -fsSL https://raw.githubusercontent.com/joshtronic/igor/main/install.sh)" install --server
```

The server install runs `igor work` as the systemd user service
`igor`, which needs lingering on, and upgrades itself between steps.
On your own machine, `igor upgrade` upgrades and goes back if
`igor doctor` fails.

## Setup

The first install runs `igor setup`. It asks for a model for each role
(build, review, session, advise). On a fresh installation, enter
`gh` at the GitHub prompt to use the account signed in through
`gh auth login`. Check the login Igor prints. Configure Git identity
and signing separately under the same Linux user. Verify a signed
pilot commit on GitHub before dispatching real work.

For an App, enter its ID or press Enter for the creation link.
Setup checks its permissions and installations. Run `igor doctor`
to check the environment.

`advise` must use OpenRouter's US-only endpoint with zero data
retention. Doctor prints the `models.json` to add; Igor never writes
it.

## Projects

```sh
igor init               # outside a repo: pick one the App can reach
igor init owner/repo    # clone into ~/.local/share/igor/repos
igor init path/to/repo  # a repo you already have
```

For a new project, init asks Pi to propose gates. Review the commands
before accepting them. Igor verifies them against the default branch
and checks that the tests gate catches a deliberately failing test.
Project configuration lives on the operator's machine.

Init can group repos into one project; a change across them ships as
one PR per repo, together.

## TypeScript style

To reuse these rules, copy `biome.typescript.json` into your project and
extend the local copy from `biome.json`. Set `files.includes` to match
your layout. The preset contains only formatting and lint rules.

## Usage

- `igor`: the board, in tmux, with the worker.
- `igor idea <text>`: add an item.
- `igor go <id>`: start it. `igor approve <id>`: approve a spec.
- `igor merge <id>`: authorize the worker to merge a reviewed PR.
  In the board, use `a` for specs and `m` for merge authorization.
- `igor push <id> <note>`: send it back.
- `igor inbox`: what waits on you.
- `igor show <id>`, `igor watch <id>`: print or follow an item.
- `igor advise <project>`: a read-only audit of the code.
- `igor stats`: the last week's records.

`igor help` lists the rest.

## Product specification and delivery checklist

Igor runs under a dedicated Linux account. An operator connects to
tmux to plan and review work. A systemd user service continues while
the operator is offline. Pi supplies interactive and headless sessions.
Igor owns the ticket history, execution policy and Git operations.

Unchecked items describe target behavior. Check an item only when the
behavior ships, with a link to the implementing PR or a pilot record.
Keep these IDs stable when splitting the specification into documents.

### M1. Identity and execution

- [x] M1.1 Store project configuration outside managed repositories
  and propose gates through Pi ([#344](https://github.com/joshtronic/igor/pull/344)).
- [ ] M1.2 Use a dedicated GitHub account through Git and gh, with
  App authentication still available. Doctor checks the expected account,
  repository access and signing. Prove a signed commit on a pilot branch
  displays as verified and the operator can review its PR.
- [ ] M1.3 Generate commit messages in Igor for builds, slices, groups
  and revisions. Reject attribution trailers and unexpected commits.
  A failed signer or hook stops publication with a diagnostic.
- [ ] M1.4 Read gates exclusively from approved external configuration.
  Repository instructions cannot override gates or suppress verification.

### M2. Server operation

- [ ] M2.1 Offer stable and experimental during installation and setup.
  Experimental follows successful CI on main by default. Allow a named
  branch, record its resolved commit and show the active version.
- [ ] M2.2 Upgrade between jobs. Check state compatibility, retain the
  previous installation and recover from a failed activation. Surface
  failures in the inbox. Preserve state across upgrades and restarts.
- [ ] M2.3 On a fresh account, guide Pi authentication and list usable
  providers and role assignments. Diagnose missing credentials, tools,
  service environment, lingering and sandbox support.
- [ ] M2.4 Verify one worker survives disconnect, reconnect and reboot.
  An interrupted job resumes or requests intervention without duplicate
  commits, PRs or lost work.

### M3. Review and delivery

The forge adapter imports PR state, review submissions, conversation
and inline threads. Start with GitHub. Keep the operator, worker and
automated reviewer identities distinct. Show project, URL, age, reviewed
commit, round, CI and evidence in the inbox detail view.

- [ ] M3.1 Move from Needs review to In review when the operator starts.
  Offer evidence, terminal diff and a forge link. Permit pause and resume.
- [ ] M3.2 Comments contribute context. A formal request for changes
  moves the item to Needs discussion, once per submitted review. Repeated
  polling and restarts preserve thread locations without duplicate rounds.
- [ ] M3.3 Enter opens In discussion with Pi, the spec, diff, evidence,
  prior findings and feedback. Only explicit dispatch starts Reworking.
  Update the same PR with new evidence and request a fresh review.
- [ ] M3.4 Approval waits for a separate merge decision. Apply this to
  slices, integration, cleanup and multi-repository work. Bind approvals
  to the reviewed commit. A changed head, stale approval, failed lookup
  or missing required check prevents Igor from merging.
- [ ] M3.5 Recognize an external merge, reconcile each linked PR and
  clean up once. A closed, unmerged PR needs operator attention.

### M4. Human review records

- [ ] M4.1 Every completed review records evidence only, spot check or
  full review. Queue unresolved classifications immediately in the inbox.
  One key records the answer and advances. Preserve it after merge.
  Missing activity never implies evidence only.
- [ ] M4.2 Measure queue, active review, discussion and rework separately.
  Exclude pauses and report unknown durations honestly. Separate human
  rounds from gate failures and automated reviewer revisions.
- [ ] M4.3 Classify pushback reasons from the discussion, preserving
  original notes, model version and corrections. Report by project, PR
  size and model. Track first-pass acceptance and human time per ticket.

### M5. Planning and slices

- [ ] M5.1 Prefer independently releasable tickets. A planning session
  can propose several with dependencies, acceptance criteria and likely
  review bottlenecks. The operator selects and authorizes work. Avoid a
  speculative full build to estimate scope.
- [ ] M5.2 For dependent work, cut reviewable PRs into a feature branch.
  Warn above 300 lines and enforce the 400-line cap. Each slice has CI,
  evidence and a human decision. Preserve published branch history.
- [ ] M5.3 Bound active builders, local drafts, dependency depth and
  open reviews. At capacity, select independent eligible work. Exercise
  feedback on an early slice while later work is pending.
- [ ] M5.4 Final acceptance shows approved slices and any integration
  changes since review. Require explicit authorization to land on main.

### M6. Evidence and project policy

- [ ] M6.1 Discover project-specific critical paths during onboarding.
  Propose rules for operator approval. Recheck added, moved and changed
  files and audit drift periodically. Flag possible new critical areas
  on the current PR. Downgrades require operator approval.
- [ ] M6.2 Require inspection for billing and authentication (highest
  priority), migrations, database first uses and customer-facing changes.
  Surface tests that passed before a fix, abnormal output, unusual file
  counts, repeated reviewer objections and code smells with locations.
- [ ] M6.3 Generate baseline evidence per commit. Support project-specific
  generators and validators. Block missing required proof. Separate
  expected fixture failures from unexplained errors.
- [ ] M6.4 For visible changes capture before/after views with configured
  data and viewports. Record interactions as GIF or video. Link artifacts
  to the revision and surface capture failures.

### M7. Models and evaluation

- [ ] M7.1 Configure session, build, correctness, fit, security, classify
  and advise roles. Inherit machine defaults with project overrides.
  Enforce provider restrictions before sending any project data.
- [ ] M7.2 Replay public, versioned cases from
  [igor-benchmarks](https://github.com/joshtronic/igor-benchmarks).
  Keep private cases local. Isolate attempts, logs and withheld solutions.
  Compare multiple models under identical task budgets with bounded
  concurrency. Record provider, routing, prompt and harness revisions.
- [ ] M7.3 Grade builds against acceptance and regression gates, reviewers
  against known defects and clean controls, classifiers against labels,
  and plans against required outcomes. Show cost, latency, repeatability
  and changes from baseline before offering reassignment.

### M8. Scheduled operations

- [ ] M8.1 Schedule opt-in project audits with a budget, last-run status
  and deduplicated findings. Surface failures and proposals in the inbox.

### Pilot acceptance

Use a disposable project first. Plan and ship one ticket, then request
changes on another, reconnect, discuss, revise and merge on GitHub.
Deliver a three-slice feature and inspect the integration delta. Verify
signatures, CI evidence, classification, review counts, restart recovery
and rollback. Record the installed version and unresolved findings.

## License

GPL-3.0.
