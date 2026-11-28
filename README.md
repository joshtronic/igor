# Igor

Igor is a self-owned software factory: a harness that takes work its
operators have planned and moves it through shaping, tests, build, review,
deploy and verification, with people making the calls only people should
make. Everything an LLM does is proven with evals before it runs. (Igor is
named for the lab assistant: it does the work, you run the lab.) See
[the design](docs/superpowers/specs/2026-11-27-igor-v2-design.md).

## Development

Igor is bash plus Debian packages: `bash` (5.2+), `sqlite3`, `jq`, `curl`,
`git`, `bats`, `shellcheck`. On macOS, install a modern bash with
`brew install bash bats-core shellcheck`.

```bash
make test   # bats suites
make lint   # shellcheck
```

Licensed under the GPL-3.0.
