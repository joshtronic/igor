# Igor

> "Wait, master, it might be dangerous… you go first."
>
> — Igor, *Young Frankenstein* (1974)

## Install

macOS, with Homebrew:

```sh
brew install joshtronic/tap/igor
```

Linux or macOS, without it (needs `curl`, `gh`, `git`, `tar` and `tmux`;
installs Bun, and pi with npm into `~/.local`, when they're missing).
Run it again, or `igor upgrade`, to upgrade:

```sh
bash -c "$(curl -fsSL https://raw.githubusercontent.com/joshtronic/igor/main/install.sh)"
```

A first install runs `igor setup`. A machine runs Igor in personal
mode, interactively, unless it was installed as a server: a Linux user
account kept for Igor. macOS stays in personal mode.

On a server, install with `--server` as that account:

```sh
bash -c "$(curl -fsSL https://raw.githubusercontent.com/joshtronic/igor/main/install.sh)" install --server
```

It runs `igor setup`, marks the machine a server, writes the systemd user unit
`~/.config/systemd/user/igor.service` running `igor work` (restarted
whenever it stops), enables it and restarts it. `systemctl --user
status igor` shows it and `journalctl --user -u igor` its log; the
account needs lingering on to run while logged out. On a server, plain
`igor work` and `igor worker start` refuse to run beside the service,
and `igor doctor` checks that the service is enabled and running and
the account lingers.

`igor upgrade` installs the latest release when it is newer, runs
`igor doctor` on it and goes back to the release before when doctor
fails; on a server it then restarts the service. A Homebrew install
upgrades with `brew upgrade igor`.

While workers run, Igor checks for a new release every 10 minutes with
`gh`. On a personal machine it says so once. On a server the workers
stop between steps, `igor upgrade` runs once they are idle, and the
service restarts on the new release; when the upgrade fails, the
workers carry on and Igor waits for the next release.

`igor doctor` checks the machine and prints the command for anything
missing; the installer runs it last. Igor runs its agents through
[pi](https://pi.dev), which needs Node 22.19+ and, on Linux, bubblewrap
for its sandbox. `igor model <build|review|session> <provider/model>`
picks the model for each role on the machine (`default` goes back to
pi's own); any model pi can reach works. `igor doctor` checks that pi
is signed in for each model Igor uses (`pi auth login <provider>
--no-browser` signs in on a server), and a subscription allowance that
runs out holds items until it resets.

The `advise` role is for the security and dependency advisor. Its model
must be an OpenRouter one, and `igor doctor` fails until pi's
`models.json` sends OpenRouter to its US-only endpoint with fallbacks
off, data collection denied and zero data retention; it prints the JSON
to add. Igor never writes that file.

A build or review on an OpenRouter model checks the same routing, and
that the key has a spending limit with money left, before it starts. A
spent key holds the item for an hour; anything else stops it with the
fix.
A planning session or onboarding on an OpenRouter session model makes
the same checks and does not open until they pass.
`igor doctor` checks the routing for each role on OpenRouter, and the
key once.

`igor advise <project>` runs the advisor once, read-only. It checks the
routing and that the OpenRouter key has a spending limit with money
left, runs the package audit for each lockfile (bun, npm, composer),
then asks the advise model to read the code with pi's read, grep, find
and ls tools only. The report goes to `advice/<project>-<date>.md` in
Igor's state folder, with confirmed findings apart from suspected ones;
an advisory ID the audits did not report is removed and listed.

Igor works on GitHub as `gh` is signed in, unless the machine has a
GitHub App: `igor setup` asks for the App's ID and has you paste its
private key, which it keeps in Igor's config folder, readable by you
only. It checks that the App signs in, has the access Igor needs and is
installed somewhere. With no App yet, press enter at the ID: setup
links to GitHub's form for a new App with that access filled in and
webhooks off. Igor then makes the App's 1-hour tokens itself,
for whichever owner the App is installed on, and commits as
`<app>[bot]`.

To compare models on a registered repo, `igor bench mine` picks its
latest merged feat and fix PRs that have tests, `igor bench run
[--model <provider/model>]` builds each one again from
its spec and grades it with the PR's own tests, and `igor bench` prints
the scores.

`igor stats [--days <n>] [--project <name>]` reads the last week (or
`n` days) of Igor's own records: how many items merged without going
back, who sent work back, the builds and tokens per merged item, how
long items waited on you, which runs stopped on a usage limit, a
sign-in, a missing model or an outage, what the runs cost by provider
(as pi counts it), how each build model did (its
runs and how many of the items it last built merged first time), and
your latest push-back notes. Past 7 days it adds a line per week.

A project's gates (`install`, `fast`, `run`, `lint`, `types`, `tests`:
one command each) live in Igor's config for it:
`~/.config/igor/projects/<name>/config.json`. Igor runs only those, and
never writes AGENTS.md: when a project is registered, gates already in
its AGENTS.md are the starting ones. A project registered before reads
AGENTS.md's gates until `igor init <path>` copies them in. A project
needs a `tests` gate: `igor init` and onboarding refuse gates without
one. `igor doctor` warns, without failing, when AGENTS.md's gates
differ from the config's, the config has no tests gate, or AGENTS.md is
over 200 lines; an item notes the same warnings once in `igor show` when
it starts.

When `igor init` or onboarding checks the gates, a tests gate that
passes runs again with a failing test Igor adds next to the repo's
first JS/TS test file (`*.test.*`, `*.spec.*`) or PHP test
(`tests/…Test.php`), outside `node_modules` and `vendor`. A tests gate
that still passes does not run the tests, and nothing is registered.

For a change that spans repos, register each one with `igor init`,
which asks which project to group it with. An item in any of them then
builds in all of them at once, runs each repo's gates, opens a PR in
each repo it changed, and ships those PRs together once you approve.

GPL-3.0.
