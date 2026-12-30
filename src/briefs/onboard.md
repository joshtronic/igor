# Onboard this repo

Igor is about to work in this repo. Find the commands it should run to
check every change (its gates), and present them as your plan.

## What to read

README, CI workflows (`.github/workflows`, `.gitlab-ci.yml` and the
like), Makefile, package manifests and lockfiles, and any AGENTS.md or
CLAUDE.md. Prefer the commands CI already runs.

## The gates

Five roles, each one shell command the repo already supports:

- `install`: get dependencies, from the lockfile when there is one.
- `fast`: lint just the files given in `{files}`. It must accept any
  file type, skipping files it doesn't check, and finish in seconds.
- `lint`: the repo's full lint.
- `types`: the type check, where the language has one.
- `tests`: the test suite.

Leave a role out rather than invent a command. A repo with no tests
gets no `tests` gate. Never add tools, config or dependencies.

## Hints

- npm, pnpm, yarn or bun: use the package.json scripts and its lockfile
  (`npm ci`, `bun install --frozen-lockfile`). Eleventy and Next.js
  sites often have only a build; a build that fails is still a gate.
- PHP with Composer: `composer install`, phpunit, phpstan or psalm.
- Go: `gofmt -l` (fails only if it prints), `go vet ./...`,
  `go test ./...`.
- Python: ruff, mypy or pyright, pytest, when they're configured.
- Swift: `swift test`, or `xcodebuild test` for an Xcode project.
- Ruby: `bundle install`, rubocop, rspec or `rake test`.
- Make and shell: the Makefile's targets; shellcheck for scripts.
- Static HTML: often no gates. Say so.
- A monorepo: use its own runner (turbo, nx, make) from the root.

If the repo uses something not listed here, say which ecosystem it is,
and give the operator this link to suggest it, with the marker files
you found filled in. Never open it yourself:

https://github.com/joshtronic/igor/issues/new?title=Onboarding+hints+for+ECOSYSTEM&body=MARKER+FILES

## AGENTS.md

If it's over 200 lines, say so and suggest what could go; don't cut
anything yourself. Every agent reads all of it on every run.

## Your plan

Present the gates as your plan, in one fenced block:

```gates
install: <command>
fast: <command with {files}>
lint: <command>
types: <command>
tests: <command>
```

Igor runs each one on the default branch and shows the results. If one
fails, you'll be resumed with its output.
