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
installs Bun and Claude Code when they're missing). Run it again to
upgrade:

```sh
bash -c "$(curl -fsSL https://raw.githubusercontent.com/joshtronic/igor/main/install.sh)"
```

`igor doctor` checks the machine and prints the command for anything
missing; the installer runs it last. `IGOR_ENGINE=pi` before the
installer sets the machine to pi and installs pi (with npm, into
`~/.local`) instead of Claude Code. Claude is the default engine;
`igor engine pi` switches the machine to pi, which also needs Node
22.19+, pi itself and, on Linux, bubblewrap for its sandbox.
`igor model <build|review|session> <provider/model>` picks the model
for each role on the machine (`default` goes back to the engine's own);
any model pi can reach works, local ones in Ollama included.
On pi, `igor doctor` checks that pi is signed in for each model Igor
uses (`pi auth login <provider> --no-browser` signs in on a server), and
a subscription allowance that runs out holds items until it resets.

Igor works on GitHub as `gh` is signed in, unless the machine has a
GitHub App: download the App's private key, `chmod 600` it, and run
`igor github-app <App ID> <key file>`. Igor then makes the App's
1-hour tokens itself, for whichever owner the App is installed on, and
commits as `<app>[bot]`.

To compare engines and models on a registered repo, `igor bench mine`
picks its latest merged feat and fix PRs that have tests, `igor bench
run [--engine pi] [--model <provider/model>]` builds each one again from
its spec and grades it with the PR's own tests, and `igor bench` prints
the scores.

`igor stats [--days <n>] [--project <name>]` reads the last week (or
`n` days) of Igor's own records: how many items merged without going
back, who sent work back, the builds and tokens per merged item, how
long items waited on you, how each build model did (its runs and how
many of the items it last built merged first time), and your latest
push-back notes. Past 7 days it adds a line per week.

For a change that spans repos, register each one, adding the others
with `igor init [path] --into <project>`. An item in any of them then
builds in all of them at once, runs each repo's gates, opens a PR in
each repo it changed, and ships those PRs together once you approve.

GPL-3.0.
