# Igor

Igor is a self-owned software factory: a harness that takes work its
operators have planned and moves it through shaping, tests, build, review,
deploy and verification, with people making the calls only people should
make. Everything an LLM does is proven with evals before it runs. (Igor is
named for the lab assistant: it does the work, you run the lab.) See
[the design](docs/superpowers/specs/2026-11-27-igor-v2-design.md).

## Configuration

Igor reads `KEY=value` lines from its config file (`$IGOR_CONFIG`, default
`~/.config/igor/igor.conf`). The file holds paths and names, never secrets;
secrets live in their own mode-600 files. Keys for the self-deploying work loop
(`igor tick`):

| Key | Meaning |
| --- | --- |
| `IGOR_SELF_REPO` | The `owner/name` of Igor's own repository. Merging a ticket on this repo arms the self-deploy rollback. When unset, it is derived from the `origin` of the checkout Igor runs from; if that cannot be derived and a project's `DEPLOY_CMD` targets `IGOR_DEPLOY_CHECKOUT`, Igor refuses to deploy (the item is parked with the reason) rather than run with the rollback silently off. |
| `IGOR_DEPLOY_CHECKOUT` | The checkout a `DEPLOY_CMD` updates (default `~/igor`); handed to `DEPLOY_CMD` and `LIVE_SHA_CMD` in the environment, and the directory the rollback resets. |
| `IGOR_HEALTHCHECK_URL_FILE` | A file holding a healthchecks-style ping URL (read at use, never on a command line). A tick pings it on success and `<url>/fail` on failure. |
| `IGOR_ROLLBACK_WINDOW` | How many ticks after a self-deploy a failed tick still triggers the rollback (default 3). |
| `IGOR_TEST_TIMEOUT_S` | Seconds a sandboxed `TEST_CMD`, `VERIFY_CMD` or grading run may take (default 1500). |
| `IGOR_LOCK_WAIT_S` | Seconds an operator command (`igor approve`, `igor unpark`, `igor project`, an exam run) waits for a running tick before giving up (default 60). Ticks themselves never wait: they exit 75 quietly when another holds the lock. |
| `IGOR_ENGINEER` | The engineer config, `adapter:model:effort`, optionally `:burst=N` (the turn cap of one session; `0` is unlimited), the same form as the exam's matrix entry. The sign-off keys on the first three fields. |
| `IGOR_MAX_BURSTS` | How many capped sessions one item may chain before it is parked (default 20). |

## Development

Igor is bash plus Debian packages: `bash` (5.2+), `sqlite3`, `jq`, `curl`,
`git`, `bats`, `shellcheck`. On macOS, install a modern bash with
`brew install bash bats-core shellcheck`.

```bash
make test   # bats suites
make lint   # shellcheck
```

Licensed under the GPL-3.0.
