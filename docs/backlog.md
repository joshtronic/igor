# Backlog

Ideas queued for later. Once Igor runs its own workflow, each one becomes an
item and goes through it like anything else. Delete the line when its item
exists. Items from the bash build's backlog are preserved at the
`bash-final` tag.

## Borrowed from a self-hosted agent factory

Source: [Self-hosted software development factory](https://kudmitry.com/articles/self-hosted-software-development-factory/).

- **Credential-injecting outbound proxy.** Agents never hold the model
  token; the proxy adds it to requests to the model API, so a prompt-injected
  agent has nothing to leak.
- **Per-run limits on outward actions.** For example at most 1 PR and 3
  issues per run, especially once Igor files its own items or runs jobs.
- **Deploys unreachable from CI.** Nothing an agent can write (workflow
  files) can reach deploy credentials.
- **Error-tracker intake.** Poll an error tracker (Sentry first) and create
  an item per new error, through the normal workflow.
- **Phone-friendly control.** Approve, push back and check status from a
  phone, with a push notification when something needs the operator.

## Harness rebuild: later

- **Pick between throwaway builds.** When the pm makes throwaway builds
  while shaping (one quick try, or smallest / biggest / just-right), show
  them to the operator side by side: what each changed, its size, what it
  proved or broke, and a way to try each one. The operator picks the
  approach, and the pick becomes part of the approved spec (and a recorded
  decision, like any other).
- **Pinned skills per role.** Ship a chosen, versioned set of skills to a
  role on purpose (for example a specific superpowers version for the pm),
  never the operator's personal setup. The operator's decisions on that
  role's work then show whether the skills help.
- **A report card for a new repo.** `igor init` (and `igor doctor`) grades
  the repo it joins: duplicated code as a share of all code, file and
  function length spread, test coverage, lint and type errors, and
  dependency count. Each failing grade becomes an item ("these 6 files are
  over 500 lines", "this clone appears in 4 places"), and each fixed one
  becomes a ratchet so the grade can only improve.
