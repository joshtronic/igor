# Igor

> "Wait, master, it might be dangerous… you go first."
>
> — Igor, *Young Frankenstein* (1974)

Igor takes an idea for one of your repos, builds it with a coding
agent, runs the repo's gates, and opens a PR for you to approve.

## Install

### Requirements

- macOS or Linux, with `curl`, `git`, `tar` and `tmux`
- [`gh`](https://cli.github.com), signed in, or a GitHub App (see
  [GitHub](#github))
- Node 22.19+, for [pi](https://pi.dev), which runs the agents; on
  Linux, bubblewrap for pi's sandbox
- A model provider pi can sign in to

### macOS

```sh
brew install joshtronic/tap/igor
```

### Linux, or macOS without Homebrew

```sh
bash -c "$(curl -fsSL https://raw.githubusercontent.com/joshtronic/igor/main/install.sh)"
```

The installer puts Igor in `~/.local`, installs Bun and pi when they
are missing, and runs `igor doctor` last.

### Server

On Linux, a user account kept for Igor can run it as a service:

```sh
bash -c "$(curl -fsSL https://raw.githubusercontent.com/joshtronic/igor/main/install.sh)" install --server
```

- Sets `igor mode server` and installs the systemd user unit
  `~/.config/systemd/user/igor.service`, which runs `igor work` and
  restarts it whenever it stops.
- `systemctl --user status igor` shows it; `journalctl --user -u igor`
  shows its log.
- The account needs lingering on (`loginctl enable-linger`) to run
  while logged out; `igor doctor` checks it.
- Plain `igor work` and `igor worker start` refuse to run beside the
  service.

macOS always runs in personal mode, interactively.

### Upgrading

`igor upgrade`, or run the installer again; `brew upgrade igor` for a
Homebrew install. An upgrade that fails `igor doctor` goes back to the
release before.

While workers run, Igor checks for a new release every 10 minutes. A
personal machine says so once. A server stops its workers between
steps, upgrades, and restarts the service on the new release.

## Setup

### Models

`igor model <role> <provider/model>` picks a model for each role:
`build`, `review`, `session` and `advise`. Any model pi can reach works;
`default` goes back to pi's own. `pi auth login <provider> --no-browser`
signs pi in on a server. A subscription that runs out holds items until
it resets.

On OpenRouter, Igor refuses to run until pi's `models.json` sends
OpenRouter to its US-only endpoint with fallbacks off, data collection
denied and zero data retention, and the key has a spending limit with
money left. `igor doctor` prints the JSON to add; Igor never writes that
file. The `advise` role must be on OpenRouter.

### GitHub

Igor uses `gh`'s sign-in unless the machine has a GitHub App. With an
App, download its private key, `chmod 600` it, and run `igor github-app
<App ID> <key file>`. Igor then makes the App's 1-hour tokens itself
and commits as `<app>[bot]`, so you can approve its PRs.

### Projects

`igor init [path] --gate <role>=<command>` registers a repo. The gates
(`install`, `fast`, `run`, `lint`, `types`, `tests`) are one command
each and live in `~/.config/igor/projects/<name>/config.json`, or the
repo's `.igor/config.json` with `--rules repo`. Gates in the repo's
AGENTS.md are the starting ones; Igor never writes AGENTS.md.

- A `tests` gate is required unless you pass `--no-tests`.
- Before registering, Igor runs each gate. It also adds a failing test
  next to the repo's first JS/TS or PHP test and runs the tests gate
  again; a gate that still passes isn't running the tests.
- `--into <project>` joins a repo to another project. An item then
  builds across all of its repos and ships their PRs together.

## Usage

| Command | What it does |
| --- | --- |
| `igor` | Opens the board in tmux and starts the background worker |
| `igor demo` | Opens the board on a throwaway demo |
| `igor init [path]` | Registers a repo and its gates |
| `igor idea [--after <id>] <text>` | Adds an item |
| `igor after <id> <other id>` | Makes an item wait for another |
| `igor inbox [-p <projects>]` | Lists the items waiting on you |
| `igor show <id>` | Shows an item's step, history and artifacts |
| `igor approve <id>` | Approves the spec or PR an item waits on |
| `igor go <id>` | Starts an approved item |
| `igor push <id> <note>` | Sends an item back with a note |
| `igor retry <id> <reason>` | Retries a stuck item |
| `igor shelve <id> <reason>` | Pauses an item |
| `igor resume <id>` | Picks a shelved item back up |
| `igor abandon <id> <reason>` | Drops an item; `--delete-branch` drops its branch too |
| `igor restore <id>` | Brings an abandoned item back |
| `igor watch <id>` | Follows the log of an item's run |
| `igor work [--project <name>] [--once]` | Runs the work in the foreground |
| `igor worker [start \| stop]` | Shows, starts or stops the background worker |
| `igor doctor` | Checks the machine and projects and prints the fixes |
| `igor model [<role>] [<provider/model>]` | Shows or sets each role's model |
| `igor mode [personal \| server]` | Shows or sets the machine's mode |
| `igor rules [repo \| local]` | Shows or sets where new projects keep their config |
| `igor github-app [<App ID> <key>]` | Shows or sets the GitHub App |
| `igor advise <project>` | Runs the security and dependency advisor, read-only |
| `igor bench [mine \| run]` | Rebuilds past PRs to compare models, and scores them |
| `igor stats [--days <n>] [--project <name>]` | Reports merges, costs and waits |
| `igor upgrade` | Installs the latest release |
| `igor version` | Prints the version |

## License

GPL-3.0.
