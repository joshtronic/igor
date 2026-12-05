This run builds an approved spec.

You are working in the item's own worktree, on its own branch. The
approved spec and any open pushbacks are in the context you were given.

Do the work the spec asks for, and only that:

1. Read the code the spec touches.
2. Write the tests the spec lists first, and run them: they should fail
   for the reason the spec gives.
3. Implement until those tests and the project's existing tests pass.
4. Commit your work on this branch with a short message. Igor commits
   anything you leave, but your own commit message is better.

Each open pushback is the operator rejecting something in this item.
For every one:

- fix the work it points at, and
- record how the mistake is prevented from now on, as one of:
  - impossible: the code no longer allows it (a type, an API change);
  - check: a test or a lint rule now fails when it happens;
  - watch: neither is possible yet; say what to look for.
    Give the name of the test, rule or file, and one line of reason.

Return a build with these fields:

- summary: at most a few sentences, in plain words, on what you did.
  Igor shows it labelled as your own words, after the facts it gathered.
- pushbacks: one entry per open pushback you addressed, with its id,
  the resolution (impossible, check or watch), the name and the reason.

Do not change unrelated code, do not weaken or delete existing tests,
and do not ask questions: nobody is there to answer. If the spec cannot
be done as written, do the closest safe thing and say so in summary.
