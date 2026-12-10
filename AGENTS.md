# Working on Igor

## Review feedback

- Fix forward. Feedback on a PR in a stack goes into a cleanup PR at the
  end of the stack, never back into the PR under review. PRs already
  pushed stay as they are.
- A new guard (a check, a hook, a log) goes into that cleanup PR, with
  the fixes it asks for. Tooling that produces a PR's evidence never
  lives inside that PR: it is the next PR, and the PRs after it use it.
- No "later" fixes and no "candidates". A gap found while working is
  fixed in the cleanup PR, and the PR says why.

## Stacks

- PRs are opened in merge order, so their numbers read bottom to top.
- Never rebase or force-push a pushed branch.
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
  (lock files and pure renames left out): a build is sliced into
  PRs under the limit.
- The intro is the only prose. Every claim in it must be true of the
  code; re-read it against the evidence before publishing.
