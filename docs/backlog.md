# Backlog

Work queued for after M1b. Once Igor works on its own repo, each item here
becomes an issue, gets shaped, and goes through the pipeline like anything
else. Delete the line when its issue exists.

## From M1b (deferred by plan)

- **`igor state --json` and the HUD.** Health, drift light, labelling backlog.
  Planned as the first ticket.
- **The quiz loop.** Small, regular grading batches with nudging that ramps up
  as the backlog grows.
- **`igor project new`.** Create a repo through the App.

## Borrowed from a self-hosted agent factory

Source: [Self-hosted software development factory](https://kudmitry.com/articles/self-hosted-software-development-factory/).
It's the same problem approached from the infrastructure side, and these ideas
are better than what Igor does today.

- **Credential-injecting egress proxy.** Agents never hold the model token.
  The egress proxy adds it to outbound requests to the model API, so a
  prompt-injected agent has nothing to leak. This replaces the mounted podman
  secret, and the pre-push credential scan becomes defence in depth instead of
  the main control.
- **Safe outputs with per-run quotas.** Agents already only *ask* for forge
  actions, and the harness checks the request and performs it. Add per-run
  limits (for example at most 1 PR and 3 issues), especially once Igor files
  its own issues or runs scheduled jobs.
- **Deploys unreachable from CI.** For repos with CI, make sure nothing an
  agent can write (workflow files) can reach deploy credentials. A deploy runs
  only from Igor's pinned merge, never from a workflow.
- **Error-tracker intake adapter.** Poll an error tracker (Sentry first) and
  open an issue per new error. Each one then goes through the normal pipeline,
  so errors go through shaping and approval like any other ticket and nothing
  bypasses them. Polling, because the host isn't reachable from the internet.
- **Phone-friendly control.** Everything the operator does (approve, unpark,
  grade) works from a forge mobile app or the HUD, with push notifications
  when something needs them.

## Small fixes found in review

- A merge refused for a transient reason (CI still pending, a 5xx) counts
  toward parking. Count only consecutive refusals, and treat "checks pending"
  as a wait.
- A GitHub 403 rate limit parks the item. Retry it when there's a retry-after
  header or the remaining rate limit is 0.
- A revoked approval leaves the `igor/approval` status green and the "will
  merge this commit" comment up. Flip the status and edit the comment.
- The exam's cache key and recorded version read the host `claude`, not the
  pinned binary.
- The non-flock lock path replaces any existing EXIT trap (macOS only).
- Check that the healthcheck is pinged when a tick exits 75 because an exam
  holds the lock.
- `make test-debian`: run the suite in a Debian container locally, to catch
  Linux-only issues (argv limits, shellcheck versions) before the box does.
- The real-claude tests need `IGOR_CLAUDE_*` from the operator's config, but
  bats doesn't load it, so they fail with "token file unreadable: unset".
  Load the config when `IGOR_TEST_CLAUDE=1`, or skip with a clear message.
