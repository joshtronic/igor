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

GPL-3.0.
