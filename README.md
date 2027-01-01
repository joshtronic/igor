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

Init runs the gates in AGENTS.md (`install`, `fast`, `run`, `lint`,
`types`, `tests`: one command each) on main and registers the repo
only when they pass. The `tests` gate must fail on a failing test
Igor adds. Igor keeps the gates in its own config and never writes
AGENTS.md.

Init can group repos into one project; a change across them ships as
one PR per repo, together.

## Usage

- `igor`: the board, in tmux, with the worker.
- `igor idea <text>`: add an item.
- `igor go <id>`: start it. `igor approve <id>`: pass the step
  waiting on you, such as the merge.
- `igor push <id> <note>`: send it back.
- `igor inbox`: what waits on you.
- `igor show <id>`, `igor watch <id>`: print or follow an item.
- `igor advise <project>`: a read-only audit of the code.
- `igor stats`: the last week's records.

`igor help` lists the rest.

## License

GPL-3.0.
