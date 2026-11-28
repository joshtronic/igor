# Evals

Nothing LLM-shaped runs in Igor until it has passed an eval and the scientist
has signed it off. This page covers how a suite is built, run, read and
approved.

## A suite

A suite has a public **definition** in this repo and private **data**.

| Where | File | What |
|---|---|---|
| `evals/<suite>/` | `suite.conf` | `KIND=judge\|call`, `ROLE`, `PASS_SCORE`, `REPEATS` (default 3), and one `MATRIX=adapter:model:effort` line per config to grade |
| | `prompt.md` | The prompt. For judge suites it's put in front of the question's instructions. |
| | `question.json` | Judge suites: `{"type":"choice","instructions":...,"criteria":{label: description}}` |
| `$IGOR_EVAL_DATA_DIR/<suite>/` | `cases.jsonl` | `{"id", "state": {...}, "source": {...}}`. `state` is all the model sees. |
| | `labels.jsonl` | `{"id", "split": "dev\|test", "labeler", "answer"}`: the scientist's gold answers |

Case data comes from private repositories, and the labels encode the
scientist's judgment, so both live in a private datasets checkout.
`IGOR_EVAL_DATA_DIR` must be set; Igor refuses to fall back to this repo.

## Build the data

```bash
igor mine prs <git-dir> <name> --into <suite>      # repos with refs/pull/* (Forgejo backups)
igor mine commits <git-dir> <name> --into <suite>  # everything else
igor label <suite> --labeler scientist             # 1/2/3 to answer, s skip, q quit
```

Each case gets a dev or test split, decided by its id and fixed forever.
Tune on **dev**; touch **test** once per prompt version.

## Run and read

```bash
igor eval run <suite> --split dev      # every MATRIX config, REPEATS times per case
igor eval report <suite>
```

The report has one row per config: score, pass/fail, cost (`?` when the
provider doesn't report it), tokens, and median latency. Within each split,
`◀ cheapest passing` marks the cheapest config that cleared `PASS_SCORE`
with no failed calls. Reruns with nothing changed come from cache and cost
nothing. Changing `suite.conf`, `prompt.md`, `question.json`, an adapter's
code or the CLI version busts the cache.

## Sign off

```bash
igor eval run <suite> --split test
igor eval signoff <suite>      # signs off the cheapest passing test config
igor eval status <suite>       # unproven | apprentice | trusted
```

A sign-off covers one prompt hash and one exact config. Editing any byte of
the definition makes it unproven again. After `IGOR_TRUST_AFTER` (default 10)
graded real tasks, an apprentice becomes trusted.
