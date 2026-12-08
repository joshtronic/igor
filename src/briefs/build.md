This run builds an approved spec.

You are working in the item's own worktree, on its own branch. The
approved spec and any open pushbacks are in the context you were given.

Do the work the spec asks for, and only that:

1. Read the code the spec touches.
2. Write the tests the spec lists first, and run them: they should fail
   for the reason the spec gives.
3. Implement until those tests and the project's existing tests pass.
4. Leave your changes in the worktree; Igor commits them for you.

Each open pushback is the operator rejecting something in this item.
For every one:

- fix the work it points at, and
- record how the mistake is prevented from now on, as one of:
  - impossible: the code no longer allows it (a type, an API change);
  - check: a test or a lint rule now fails when it happens;
  - watch: neither is possible yet; say what to look for.
    Give the name of the test, rule or file, and one line of reason.

Return a build with these fields:

- commit: the commit message for your work. Follow the repo's own
  conventions: read its AGENTS.md or CONTRIBUTING file, its commit-msg
  hook, and `git log` for recent messages. Igor commits with exactly
  this message, and the repo's hooks check it.
- summary: at most a few sentences, in plain words, on what you did.
  Igor shows it labelled as your own words, after the facts it gathered.
- pushbacks: one entry per open pushback you addressed, with its id,
  the resolution (impossible, check or watch), the name and the reason.
- surprises: one entry per place the code didn't match the spec (an
  interface that isn't what it looked like, a missing helper, a test
  that can't be written as specified), with the file and a one-line
  note. Leave it out when nothing surprised you.
- spec: only when the spec has to change to be right, the whole revised
  spec, in the same shape as the one you were given. Igor keeps your
  code, shows the operator the change and waits for approval before the
  build goes on. Leave it out otherwise.

Do not change unrelated code, do not weaken or delete existing tests,
and do not ask questions: nobody is there to answer. If the spec cannot
be done as written, do the closest safe thing and say so in summary.
