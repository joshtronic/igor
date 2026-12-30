# Igor

> "Wait, master, it might be dangerous… you go first."
>
> — Igor, *Young Frankenstein* (1974)

## Prerequisites

- Linux or macOS with `curl`, `gh` (signed in), `git`, `tar` and `tmux`.
  The installer adds Bun, and [pi](https://pi.dev) with npm into
  `~/.local`, when they're missing.
- Node 22.19+ for pi and, on Linux, bubblewrap for pi's sandbox.
- A model provider pi can sign in to. The `advise` role needs an
  OpenRouter key with a spending limit.
- A GitHub App: its App ID and its private key. On a server, keep the
  key file on the machine you browse from and paste its text in when
  `igor setup` asks; Igor reads the key only from that paste. With no
  App yet, `igor setup` links to GitHub's form for one.

## Install

### On your own machine

```sh
bash -c "$(curl -fsSL https://raw.githubusercontent.com/joshtronic/igor/main/install.sh)"
```

A first install runs `igor setup`, then `igor doctor`. Igor runs in
personal mode, interactively, as you. macOS always runs this way.

To upgrade, run `igor upgrade`. It installs the latest release when it
is newer, runs `igor doctor` on it, and goes back to the release before
when doctor fails. While workers run, Igor checks for a new release
every 10 minutes with `gh` and says so once.

### On a server

A server is a Linux user account kept for Igor, apart from your own.
Igor and its agents can reach only what that account can, and pi
sandboxes each agent inside it, in userspace. Install as that account:

```sh
bash -c "$(curl -fsSL https://raw.githubusercontent.com/joshtronic/igor/main/install.sh)" install --server
```

It runs `igor setup`, marks the machine a server, and writes the
systemd user unit `~/.config/systemd/user/igor.service` running
`igor work` (restarted whenever it stops), then enables and restarts
it. `systemctl --user status igor` shows it and `journalctl --user -u
igor` its log. The account needs lingering on to run while logged out.
Plain `igor work` and `igor worker start` refuse to run beside the
service, and `igor doctor` checks that the service is enabled and
running and that the account lingers.

Upgrades happen on their own: when a new release is out, the workers
stop between steps, `igor upgrade` runs once they are idle, and the
service restarts on the new release. When the upgrade fails, the
workers carry on and Igor waits for the next release. `igor upgrade`
also works by hand and restarts the service.

## Setup

`igor setup` asks for a model for each role (build, review, session,
advise), showing the one set now; enter keeps it. Any model pi lists
works. It checks that pi is signed in for each one and names the `pi
auth login <provider> --no-browser` command for any that isn't.
`igor model <role> <provider/model>` changes one role later (`default`
goes back to pi's own). A subscription allowance that runs out holds
items until it resets.

The `advise` role must use an OpenRouter model. Setup and `igor doctor`
fail until pi's `models.json` sends OpenRouter to its US-only endpoint
with fallbacks off, data collection denied and zero data retention;
doctor prints the JSON to add. Igor never writes that file. Any build,
review, planning session or onboarding on an OpenRouter model makes the
same checks, and that the key has a spending limit with money left,
before it starts. A spent key holds the item for an hour; anything else
stops it with the fix.

Then setup asks for the GitHub App's ID and has you paste its private
key, which it keeps in Igor's config folder, readable by you only. It
checks that the App signs in, has the access Igor needs and is
installed somewhere, and says what to change where when it isn't.
Press enter at the ID for a link to GitHub's new-App form with that
access filled in and webhooks off. Igor makes the App's 1-hour tokens
itself, for whichever owner the App is installed on, and commits as
`<app>[bot]`. Run setup again to change anything; it asks before
replacing the App.

`igor doctor` checks the rest of the machine and prints the command for
anything missing.

## Projects

`igor init [path | owner/repo]` registers a repo. Given `owner/repo`
or a GitHub URL, it first clones the repo into
`~/.local/share/igor/repos/<owner>/<repo>` with the App's token, and
removes the clone if the repo isn't registered in the end. Run
outside a repo with no argument, it lists the repos the App is
installed on that aren't registered yet, and clones the one you pick.
Given a
path, it asks which forge the repo is on. Either way it starts from
the gates in AGENTS.md (`install`, `fast`, `run`, `lint`, `types`,
`tests`: one command each) and runs them on main; nothing is
registered until they pass. A repo already registered from another
folder is refused. A project needs a `tests` gate,
and a tests gate that passes runs again with a failing test Igor adds
next to the repo's first JS/TS test file (`*.test.*`, `*.spec.*`) or PHP
test (`tests/…Test.php`), outside `node_modules` and `vendor`; a tests
gate that still passes does not run the tests.

The gates then live in Igor's config for the project,
`~/.config/igor/projects/<name>/config.json`. Igor runs only those and
never writes AGENTS.md. A project registered before reads AGENTS.md's
gates until `igor init <path>` copies them in. `igor doctor` warns,
without failing, when AGENTS.md's gates differ from the config's, the
config has no tests gate, or AGENTS.md is over 200 lines; an item notes
the same warnings once in `igor show` when it starts.

For a change that spans repos, `igor init` asks which project to group
the repo with. An item in any of them then builds in all of them at
once, runs each repo's gates, opens a PR in each repo it changed, and
ships those PRs together once you approve.

## Usage

- `igor` opens Igor's board in tmux and starts the worker.
- `igor idea <text>` adds an item; `igor after <id> <other id>` makes
  one wait for another.
- `igor inbox` lists what waits on you, across every project.
- `igor show <id>` prints an item; `igor watch <id>` follows it.
- `igor go <id>` starts an item; `igor approve <id>` passes the step
  waiting on you, such as the merge.
- `igor push <id> <note>` sends it back with a note;
  `igor retry <id> <reason>` runs a stuck item's step again.
- `igor shelve <id> <reason>` and `igor resume <id>` pause and resume
  it; `igor abandon <id> <reason>` drops it and keeps its branch, and
  `igor restore <id>` brings it back.
- `igor work` runs a worker per project in the foreground;
  `igor worker [start | stop]` runs them in the background, and plain
  `igor worker` says whether it is up.
- `igor advise <project>` runs the advisor once, read-only. It runs
  the package audit for each lockfile (bun, npm, composer), then has
  the advise model read the code with pi's read, grep, find and ls
  tools only. The report goes to `advice/<project>-<date>.md` in Igor's
  state folder, with confirmed findings apart from suspected ones; an
  advisory ID the audits did not report is removed and listed.
- `igor bench mine` picks a repo's latest merged feat and fix PRs that
  have tests, `igor bench run [--model <provider/model>]` builds each
  one again from its spec and grades it with the PR's own tests, and
  `igor bench` prints the scores.
- `igor stats` reads the last week of Igor's records: items merged
  without going back, who sent work back, builds and tokens per merged
  item, how long items waited on you, runs stopped on a usage limit, a
  sign-in, a missing model or an outage, cost by provider (as pi counts
  it), how each build model did, and your latest push-back notes.
- `igor model`, `igor setup`, `igor doctor`, `igor upgrade` and
  `igor version` look after the machine.

## License

GPL-3.0.
