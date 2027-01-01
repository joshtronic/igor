# Igor

> "Wait, master, it might be dangerous… you go first."
>
> — Igor, *Young Frankenstein* (1974)

## Prerequisites

- Linux or macOS with `curl`, `gh` (signed in), `git`, `tar`, `tmux`
  and Node 22.19+. On Linux, bubblewrap.
- A model provider [pi](https://pi.dev) can sign in to, and an
  OpenRouter key with a spending limit for the `advise` role.
- A GitHub App's ID and private key. On a server, keep the key on the
  machine you browse from; setup has you paste it.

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
(build, review, session, advise) and for the GitHub App, and checks
both. With no App yet, it links to GitHub's form with the access
filled in. `igor doctor` checks the rest and prints each fix.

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

## TypeScript style

To reuse Igor's Biome rules, extend `biome.typescript.json` from a pinned
Igor checkout in your project's `biome.json`. Set `files.includes` locally
to match your layout. The preset contains only formatting and lint rules.

## License

GPL-3.0.
