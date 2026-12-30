# Working on Igor

## Review feedback

- Light feedback on the PR under review (a bad test, a name, a
  wording) is fixed in that PR, which is pushed again with fresh
  evidence.
- Fix forward for anything with wider reach: a new check, lint rule or
  hook, or an evidence change. It goes into a cleanup PR at the end of
  the stack, with the fixes it asks for, and nothing merges up through
  the stack. Tooling that produces a PR's evidence never lives inside
  that PR: it is the next PR, and the PRs after it use it.
- No "later" fixes and no "candidates". A gap found while working is
  fixed in one of those two places, and the PR says why.

## Stacks

- PRs are opened in merge order, so their numbers read bottom to top.
- Never rebase or force-push a pushed branch.
- The pre-push hook gates each pushed commit in its own worktree with
  types, lint, the checks and the tests the commit touches. The full
  suite runs once, in CI.

## Fixtures

- `checks/fixtures/` holds files that break the rules on purpose, next to
  ones that follow them, so each check can show what it refuses. Never
  use a fixture as an example of how to write code, except for another
  fixture. The file checks skip the folder.

## Evidence

- Evidence is generated, never written. CI's `check` job generates it
  on every PR with main's tooling, against the PR's base branch, and
  uploads it as the `evidence` artifact. `bun run ci-evidence <ref>`
  prints it; Igor's own config uses that.
- `bun checks/cli.ts pr-body <body> <sha>` must pass before a PR
  description is published. It refuses a PR over 400 changed lines
  (lock files and pure renames left out): a build is sliced into
  PRs under the limit.
- The intro is the only prose. Every claim in it must be true of the
  code; re-read it against the evidence before publishing.

## Gates

Check every change with these; one `role: command` per line. `{files}`
stands for the files you changed.

```gates
install: bun install --frozen-lockfile
fast: bunx biome check --error-on-warnings --no-errors-on-unmatched {files}
lint: bun run lint && bun run checks
types: bun run types
tests: bun run test
```
