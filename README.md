# Igor

Igor is a lab assistant for software: a self-owned factory that works
across one scientist's projects. Henchmen shape, build, break, review,
deploy and verify the work; the scientist makes the calls only a human can.
Everything LLM-shaped is proven with evals before it runs. See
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
