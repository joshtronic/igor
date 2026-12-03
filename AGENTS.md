# Working on Igor

## Review feedback

- Feedback is fixed in the PR under review. Then merge that branch up
  through every PR stacked on it. Never answer feedback with a new PR on
  top of the stack: every PR below it keeps the smell until it merges.
- A new guard (a check, a hook, an evidence-tool fix) goes at the bottom
  of an open stack, under the first PR, and merges up. Tooling that
  produces a PR's evidence never lives inside that PR.
- No "later" fixes and no "candidates". A gap found while working is
  fixed in the same change, and the PR says why.

## Stacks

- Merge upward. Never rebase or force-push a pushed branch.
- After merging up, push every branch. The pre-push hook gates each
  pushed commit in its own worktree.
- Then regenerate every PR's evidence and description, bottom first.

## Evidence

- Evidence is generated, never written: run
  `bun checks/cli.ts evidence <base> <ref>` from the bottom branch's
  checkout, not from the branch being described.
- `bun checks/cli.ts pr-body <body> <sha>` must pass before a PR
  description is published.
- The intro is the only prose. Every claim in it must be true of the
  code; re-read it against the evidence before publishing.
