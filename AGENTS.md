# Working on Igor

## Review feedback

- Feedback is fixed in the PR under review. Then merge that branch up
  through every PR stacked on it. Never answer feedback with a new PR on
  top of the stack: every PR below it keeps the smell until it merges.
- A new guard (a check, a hook, a log) goes into the PR under review,
  with the fix that prompted it, and merges up through the PRs above.
  Never open a separate PR for it. The one exception is tooling that
  produces a PR's evidence: it never lives inside that PR.
- No "later" fixes and no "candidates". A gap found while working is
  fixed in the same change, and the PR says why.

## Stacks

- Work one PR at a time: the one under review. Fix it, push it,
  regenerate its evidence and description, then stop.
- Merge a fix into the next PR only when review reaches that PR, never
  ahead of it. Merge upward; never rebase or force-push a pushed branch.
- The pre-push hook gates each pushed commit in its own worktree.

## Fixtures

- `checks/fixtures/` holds files that break the rules on purpose, next to
  ones that follow them, so each check can show what it refuses. Never
  use a fixture as an example of how to write code, except for another
  fixture. The file checks skip the folder.

## Evidence

- Evidence is generated, never written: run
  `bun checks/cli.ts evidence <base> <ref>` from the bottom branch's
  checkout, not from the branch being described.
- `bun checks/cli.ts pr-body <body> <sha>` must pass before a PR
  description is published. It refuses a PR over 400 changed lines
  (lock files and pure renames left out): slice the work before
  building, so a PR never has to be split after.
- The intro is the only prose. Every claim in it must be true of the
  code; re-read it against the evidence before publishing.
