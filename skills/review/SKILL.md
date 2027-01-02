---
name: review
description: Review a specific revision for correctness, risk and missing proof.
---

# Review a change

Identify the base and head, then inspect the actual diff. Include staged
and unstaged work when reviewing a checkout. Identify untracked files
separately. Preserve the working tree during review.

Follow one changed path from input to observable result. Check a failure
path and an edge case. Look for broken callers, inconsistent state after
interruption, lost data, unexpected network access and changed permissions.

Prioritize billing and authentication. Flag migrations, first database
uses, unusual file counts, unexplained test output and changes to what
customers see. For visible behavior, compare before and after evidence
at the same viewport and with equivalent data. Identify evidence tied
to a different revision.

Lead with actionable findings in order of impact. For each, give a file
and line, the triggering condition, the consequence and a verification
step. Separate observed failures from hypotheses. If nothing warrants a
change, say so and identify remaining coverage gaps.

Do not infer approval from a clean review or publish comments, change
code or merge solely because a review was requested.
