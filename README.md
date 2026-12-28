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
missing; the installer runs it last. Claude is the default engine;
`igor engine pi` switches the machine to pi, which also needs Node
22.19+, pi itself and, on Linux, bubblewrap for its sandbox.

To compare engines and models on a registered repo, `igor bench mine`
picks its latest merged feat and fix PRs that have tests, `igor bench
run [--engine pi] [--model <provider/model>]` builds each one again from
its spec and grades it with the PR's own tests, and `igor bench` prints
the scores.

For a change that spans repos, register each one, adding the others
with `igor init [path] --into <project>`. An item in any of them then
builds in all of them at once, runs each repo's gates, opens a PR in
each repo it changed, and ships those PRs together once you approve.

GPL-3.0.
