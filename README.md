# Igor

> "Wait, master, it might be dangerous… you go first."
>
> — Igor, *Young Frankenstein* (1974)

## Local discussion

Run `igor chat` in any directory with Pi installed and authenticated.
From a source checkout use `bun src/cli/main.ts chat`. No project
registration, GitHub account, tmux session or background service is needed.
Igor uses the session model when configured and otherwise lets Pi choose.

Chat resumes the latest discussion for this Git checkout, or the current
directory outside Git. Use `igor chat --new` to start fresh or
`igor chat --temporary` to avoid reading or saving history. Transcripts
live under Igor's state directory in `chat/`, separated by configured
session model. If you use Pi defaults, start fresh when changing providers.

Chat uses the bundled planning skill. Model tools and automatic
project instructions are disabled.
With the bundled source extension, type `/source src/index.ts` to send
one text file from HEAD to your model. Check it for secrets first.
Only regular files up to 64 KiB are accepted. Local edits stay private.
The bundled retry extension continues the conversation after a usage
limit while the session stays open. New input cancels the pending retry.
Bare `igor` still opens the dashboard.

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

## Build benchmarks

Run `bun benchmarks/verify.ts` offline. Each starter must pass its baseline
and fail acceptance. Each reference solution must pass both.

`bun benchmarks/compare.ts provider/model-a provider/model-b` spends provider
usage for every task and model. Authenticate Pi first. Live comparisons
are disabled in CI. Use an isolated account for generated code. Temporary
directories alone provide no sandbox. Keep provider logs private.

The runner prints JSON lines with model, case, result, pass status,
elapsed seconds and tokens when available. Record the Git revision when
comparing runs. Public smoke tests cannot establish blind performance.

## Development

Run `bun install --frozen-lockfile`, then `bun run check`. See the
[delivery checklist](TODO.md) and [personal workflow](docs/workflow.md)
for implementation status and design decisions.

### Reviewer benchmarks

Run `bun benchmarks/review/grade.ts` to print the prompt. Give each model
only that prompt in a fresh session without tools. Save its raw JSON
outside the repository. Grade one or more responses locally with
`bun benchmarks/review/grade.ts /tmp/a.json /tmp/b.json`.

The 12 public cases measure classification against explicit contracts.
Each lens has two defects and two clean controls. Always answering clean
scores 6/12. Reports separate missed defects, false alarms and wrong
categories. Record invalid outputs separately and keep retries distinct.
Record the Git revision, model, provider, settings, cost and duration.
Keep the answer key, credentials and private logs out of model context.

## License

GPL-3.0.
