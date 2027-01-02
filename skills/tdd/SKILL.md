---
name: tdd
description: Drive one behavior through a failing example, a minimal fix and a clean review.
---

# Work test first

Check the branch, index and working tree before touching files. Identify
which changes belong to the operator. If the baseline is broken, record
the existing failure and isolate it from the behavior under test.

Use the agreed examples as the test plan. Lead with the failure the
operator most wants to prevent. If the expected result is ambiguous, ask
what the caller should observe before writing the assertion. When scope
changes, reconcile the spec and examples before changing the tests.

1. Exercise the public behavior with the smallest realistic input. Assert
   the outcome a caller needs. Avoid assertions on internal call order
   unless that order is the contract.
2. Run the focused test. Read the failure. Confirm the expected difference
   and rule out missing imports, setup problems and unrelated failures.
   If the test already passes, revisit the premise before changing code.
3. When commits are authorized, keep the test in its own commit. Use only
   the project's documented test-first path. If its hooks reject that
   commit, preserve the test and explain the constraint.
4. Make the smallest change that passes the example. Repeat the focused
   command, then run the wider gates. Cover the nearest boundary case.
5. Review the diff for accidental changes. Commit the implementation
   separately when authorized. Preserve signing, hooks and user identity.
   Never add agent attribution or publish a failing tip.

Report what failed first, what passed afterwards and what remains untested.
