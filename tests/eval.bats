#!/usr/bin/env bats
load helpers

setup() {
  setup_igor
  for f in core db ledger labels model eval; do source "$IGOR_ROOT/lib/$f.sh"; done
  igor_load_config
  db_migrate 2>/dev/null
  SUITE="$BATS_TEST_TMPDIR/toy"
  cp -R "$IGOR_ROOT/tests/fixtures/evals/toy" "$SUITE"
  export IGOR_EVAL_DATA_DIR="$BATS_TEST_TMPDIR"
  export FAKE_CHOICE=low
}

ledger_rows() { db_query "SELECT count(*) AS n FROM ledger" | jq '.[0].n'; }
run_field() { db_query "SELECT $1 FROM eval_runs WHERE id=$2" | jq -r ".[0].$1"; }

@test "run scores against labels" {
  eval_run "$SUITE" dev fake:a-1
  [ "$(run_field score 1)" = 0.75 ]
  [ "$(run_field passed 1)" = 1 ]
}

@test "repeats multiply results" {
  eval_run "$SUITE" dev fake:a-1
  [ "$(db_query 'SELECT count(*) AS n FROM eval_results WHERE run_id=1' | jq '.[0].n')" -eq 12 ]
}

@test "second identical run is fully cached" {
  eval_run "$SUITE" dev fake:a-1
  before=$(ledger_rows)
  eval_run "$SUITE" dev fake:a-1
  [ "$(ledger_rows)" -eq "$before" ]
  [ "$(db_query 'SELECT min(cached) AS c FROM eval_results WHERE run_id=2' | jq '.[0].c')" -eq 1 ]
  [ "$(run_field score 2)" = 0.75 ]
}

@test "editing prompt.md busts the cache" {
  eval_run "$SUITE" dev fake:a-1
  before=$(ledger_rows)
  echo "Be careful." >> "$SUITE/prompt.md"
  eval_run "$SUITE" dev fake:a-1
  [ "$(ledger_rows)" -gt "$before" ]
}

@test "a different adapter version busts the cache" {
  eval_run "$SUITE" dev fake:a-1
  before=$(ledger_rows)
  FAKE_VERSION=fake-2 eval_run "$SUITE" dev fake:a-1
  [ "$(ledger_rows)" -gt "$before" ]
}

@test "two labelers is an error" {
  printf '{"id":"c1","split":"dev","labeler":"other","answer":"low"}\n' >> "$SUITE/labels.jsonl"
  run eval_run "$SUITE" dev fake:a-1
  [ "$status" -ne 0 ]
  [[ "$output" == *other* ]]
}

@test "a failed repeat fails the run even at a high score" {
  sed -i.bak 's/PASS_SCORE=0.7/PASS_SCORE=0.5/' "$SUITE/suite.conf"
  export FAKE_FAIL_ON="change 4"
  eval_run "$SUITE" dev fake:a-1
  [ "$(run_field score 1)" = 0.75 ]
  [ "$(run_field passed 1)" = 0 ]
}

@test "report marks cheapest passing config" {
  export FAKE_COST_a_1=0.02 FAKE_COST_b_1=0.01
  eval_run "$SUITE" dev
  run eval_report "$SUITE"
  [ "$status" -eq 0 ]
  [[ "$(grep 'fake:b-1' <<<"$output")" == *"cheapest passing"* ]]
  [[ "$(grep 'fake:a-1' <<<"$output")" != *"cheapest passing"* ]]
}

@test "case data and labels come from IGOR_EVAL_DATA_DIR when set" {
  DATA="$BATS_TEST_TMPDIR/data"; mkdir -p "$DATA/toy"
  command mv "$SUITE/cases.jsonl" "$SUITE/labels.jsonl" "$DATA/toy/"
  export IGOR_EVAL_DATA_DIR="$DATA"
  eval_run "$SUITE" dev fake:a-1
  [ "$(run_field score 1)" = 0.75 ]
}

@test "eval data dir unset fails closed (private data never lands in the repo)" {
  unset IGOR_EVAL_DATA_DIR
  run eval_data_dir "$SUITE"
  [ "$status" -ne 0 ]
  [[ "$output" == *IGOR_EVAL_DATA_DIR* ]]
}

@test "bin/igor eval run works when optional keys are missing" {
  sed -i.bak '/^REPEATS=/d' "$SUITE/suite.conf"
  run "$IGOR_ROOT/bin/igor" eval run "$SUITE" --only fake:a-1
  [ "$status" -eq 0 ]
  [ "$(db_query 'SELECT repeats FROM eval_runs' | jq '.[0].repeats')" -eq 3 ]
}

@test "bin/igor eval run names a missing required key" {
  sed -i.bak '/^PASS_SCORE=/d' "$SUITE/suite.conf"
  run "$IGOR_ROOT/bin/igor" eval run "$SUITE"
  [ "$status" -ne 0 ]
  [[ "$output" == *PASS_SCORE* ]]
}

@test "unknown cost is NULL, shown as ?, and never 'cheapest'" {
  export FAKE_COST_a_1=null FAKE_COST_b_1=0.01
  eval_run "$SUITE" dev
  [ "$(db_query "SELECT cost_usd FROM eval_runs WHERE model='a-1'" | jq '.[0].cost_usd')" = null ]
  run eval_report "$SUITE"
  [[ "$(grep 'fake:a-1' <<<"$output")" == *"?"* ]]
  [[ "$(grep 'fake:a-1' <<<"$output")" != *cheapest* ]]
  [[ "$(grep 'fake:b-1' <<<"$output")" == *cheapest* ]]
}

@test "cheapest passing is marked per split" {
  export FAKE_COST_a_1=0.02 FAKE_COST_b_1=0.01
  sed 's/"dev"/"test"/' "$SUITE/labels.jsonl" >> "$SUITE/labels.jsonl"
  eval_run "$SUITE" dev
  eval_run "$SUITE" test
  run eval_report "$SUITE"
  [ "$(grep -c cheapest <<<"$output")" -eq 2 ]
}

@test "a malicious confidence value can't run SQL" {
  export FAKE_CONFIDENCE='"NULL,1); DELETE FROM ledger; SELECT max(1"'
  eval_run "$SUITE" dev fake:a-1
  [ "$(ledger_rows)" -gt 0 ]
  [ "$(db_query 'SELECT count(*) AS n FROM eval_results WHERE confidence IS NOT NULL' | jq '.[0].n')" -eq 0 ]
}

@test "effort is passed to judge adapters and recorded" {
  sed -i.bak 's/MATRIX=fake:a-1:-/MATRIX=fake:a-1:low/' "$SUITE/suite.conf"
  eval_run "$SUITE" dev fake:a-1
  [ "$(db_query "SELECT effort FROM ledger LIMIT 1" | jq -r '.[0].effort')" = low ]
}

@test "a usage-limit failure stops the config instead of grinding" {
  export FAKE_FAIL=limit IGOR_EVAL_CONCURRENCY=1   # serial: exactly one call (concurrency overshoots by at most its limit)
  eval_run "$SUITE" dev fake:a-1
  [ "$(ledger_rows)" -eq 1 ]
  [ "$(run_field passed 1)" = 0 ]
}

@test "suite.conf is part of the prompt hash" {
  h1=$(eval_prompt_hash "$SUITE")
  sed -i.bak 's/PASS_SCORE=0.7/PASS_SCORE=0.1/' "$SUITE/suite.conf"
  [ "$(eval_prompt_hash "$SUITE")" != "$h1" ]
}

@test "the per-config log line includes elapsed time" {
  run --separate-stderr eval_run "$SUITE" dev fake:a-1
  [[ "$stderr" =~ \ in\ [0-9]+m[0-9]+s ]]
}

@test "report rounds cost to four decimals" {
  export FAKE_COST_a_1=0.0045499999999 FAKE_COST_b_1=0.01
  eval_run "$SUITE" dev
  run eval_report "$SUITE"
  [[ "$(grep 'fake:a-1' <<<"$output")" == *" 0.0546 "* ]]
}

@test "misses lists only cases some config got wrong, with every config's answer" {
  eval_run "$SUITE" dev
  run eval_misses "$SUITE" dev
  [ "$status" -eq 0 ]
  [[ "$output" == *c4* ]]
  [[ "$output" == *"change 4"* ]]
  [[ "$output" == *"fake:a-1=low"* ]]
  [[ "$output" == *"fake:b-1=low"* ]]
  [[ "$output" != *c1* ]]
}

@test "adding a MATRIX config does not change the prompt hash" {
  h1=$(eval_prompt_hash "$SUITE")
  echo "MATRIX=fake:c-1:-" >> "$SUITE/suite.conf"
  [ "$(eval_prompt_hash "$SUITE")" = "$h1" ]
}

@test "report shows the resolved model next to the config" {
  eval_run "$SUITE" dev fake:a-1
  run eval_report "$SUITE"
  [[ "$(grep 'fake:a-1' <<<"$output")" == *"(fake-a-1-resolved)"* ]]
}

@test "an alias model name is refused before any call" {
  sed -i.bak 's/MATRIX=fake:a-1:-/MATRIX=fake:haiku:-/' "$SUITE/suite.conf"
  run eval_run "$SUITE" dev fake:haiku
  [ "$status" -ne 0 ]
  [[ "$output" == *alias* ]]
  [ "$(ledger_rows)" -eq 0 ]
}

@test "MUST_CATCH: missing a must-catch label fails the run whatever the score" {
  sed -i.bak 's/PASS_SCORE=0.7/PASS_SCORE=0.5/' "$SUITE/suite.conf"
  echo "MUST_CATCH=high" >> "$SUITE/suite.conf"
  eval_run "$SUITE" dev fake:a-1
  [ "$(run_field score 1)" = 0.75 ]
  [ "$(run_field passed 1)" = 0 ]
  [ "$(run_field must_catch_missed 1)" -eq 3 ]
}

@test "MUST_CATCH: catching every high passes despite over-flagging" {
  sed -i.bak 's/PASS_SCORE=0.7/PASS_SCORE=0.2/' "$SUITE/suite.conf"
  echo "MUST_CATCH=high" >> "$SUITE/suite.conf"
  export FAKE_CHOICE=high
  eval_run "$SUITE" dev fake:a-1
  [ "$(run_field passed 1)" = 1 ]
  [ "$(run_field must_catch_missed 1)" -eq 0 ]
  run eval_report "$SUITE"
  [[ "$output" == *MISSED* ]]
}

@test "changing only the bar (PASS_SCORE, MUST_CATCH, ESCALATE_BELOW) re-scores from cache" {
  eval_run "$SUITE" dev fake:a-1
  before=$(ledger_rows)
  sed -i.bak 's/PASS_SCORE=0.7/PASS_SCORE=0.6/' "$SUITE/suite.conf"
  printf 'MUST_CATCH=high\nESCALATE_BELOW=0.5\n' >> "$SUITE/suite.conf"
  eval_run "$SUITE" dev fake:a-1
  [ "$(ledger_rows)" -eq "$before" ]
}

@test "ESCALATE_BELOW turns low-confidence answers into the must-catch label" {
  printf 'MUST_CATCH=high\nESCALATE_BELOW=0.95\n' >> "$SUITE/suite.conf"
  eval_run "$SUITE" dev fake:a-1
  # fake answers low at 0.9 < 0.95: every answer escalates to high
  [ "$(db_query "SELECT count(*) AS n FROM eval_results WHERE run_id=1 AND got='high' AND raw_got='low'" | jq '.[0].n')" -eq 12 ]
  [ "$(run_field must_catch_missed 1)" -eq 0 ]
}

@test "ESCALATE_BELOW leaves confident answers alone" {
  printf 'MUST_CATCH=high\nESCALATE_BELOW=0.5\n' >> "$SUITE/suite.conf"
  eval_run "$SUITE" dev fake:a-1
  [ "$(db_query "SELECT count(*) AS n FROM eval_results WHERE run_id=1 AND got != raw_got" | jq '.[0].n')" -eq 0 ]
  [ "$(run_field must_catch_missed 1)" -eq 3 ]
}

@test "sweep shows misses and escalations per threshold without new calls" {
  echo "MUST_CATCH=high" >> "$SUITE/suite.conf"
  eval_run "$SUITE" dev fake:a-1
  before=$(ledger_rows)
  run eval_sweep "$SUITE" dev
  [ "$status" -eq 0 ]
  [ "$(ledger_rows)" -eq "$before" ]
  [[ "$(grep -E '^ *0\.00 ' <<<"$output")" =~ \ 3\  ]]
  [[ "$(grep -E '^ *0\.95 ' <<<"$output")" =~ \ 0\  ]]
}

@test "RULES: a subject rule decides the case without calling a model" {
  printf 'subject high ^change 4$\n' > "$SUITE/rules.conf"
  echo "RULES=rules.conf" >> "$SUITE/suite.conf"
  eval_run "$SUITE" dev fake:a-1
  [ "$(ledger_rows)" -eq 9 ]
  [ "$(run_field score 1)" = 1.0 ] || [ "$(run_field score 1)" = 1 ]
  [ "$(db_query "SELECT count(*) AS n FROM eval_results WHERE decided_by='rule'" | jq '.[0].n')" -eq 3 ]
}

@test "RULES: a file rule matches any changed path" {
  jq -c 'if .id=="c1" then .state.files=["web/package.json"] else . end' "$SUITE/cases.jsonl" > "$SUITE/c" && mv "$SUITE/c" "$SUITE/cases.jsonl"
  printf '# comments and blank lines are fine\n\nfile high (^|/)package\\.json$\n' > "$SUITE/rules.conf"
  echo "RULES=rules.conf" >> "$SUITE/suite.conf"
  eval_run "$SUITE" dev fake:a-1
  [ "$(db_query "SELECT got FROM eval_results WHERE case_id='c1' LIMIT 1" | jq -r '.[0].got')" = high ]
  [ "$(db_query "SELECT count(*) AS n FROM eval_results WHERE decided_by='rule'" | jq '.[0].n')" -eq 3 ]
}

@test "RULES: the report shows rule coverage and the judge's own score" {
  printf 'subject high ^change 4$\n' > "$SUITE/rules.conf"
  echo "RULES=rules.conf" >> "$SUITE/suite.conf"
  eval_run "$SUITE" dev fake:a-1
  run eval_report "$SUITE"
  [[ "$output" == *RULED* ]]
  [[ "$output" == *JUDGE* ]]
  # judge alone: c1-c3 all right -> 1.00 on the 9 it saw
  [[ "$(grep 'fake:a-1' <<<"$output")" == *" 3 "*"1.00"* ]]
}

@test "RULES: editing rules.conf changes the suite hash but not the input hash" {
  printf 'subject high ^change 4$\n' > "$SUITE/rules.conf"
  echo "RULES=rules.conf" >> "$SUITE/suite.conf"
  h=$(eval_prompt_hash "$SUITE"); i=$(eval_input_hash "$SUITE")
  printf 'subject high ^change 3$\n' >> "$SUITE/rules.conf"
  [ "$(eval_prompt_hash "$SUITE")" != "$h" ]
  [ "$(eval_input_hash "$SUITE")" = "$i" ]
}

@test "ensemble: scores every trio under majority and any-high from stored answers" {
  printf 'MUST_CATCH=high\nMATRIX=fake:c-1:-\n' >> "$SUITE/suite.conf"
  export FAKE_CHOICE_a_1=low FAKE_CHOICE_b_1=high FAKE_CHOICE_c_1=low
  eval_run "$SUITE" dev
  before=$(ledger_rows)
  run eval_ensemble "$SUITE" dev 3
  [ "$status" -eq 0 ]
  [ "$(ledger_rows)" -eq "$before" ]
  # majority of (low, high, low) = low: right on c1-c3, misses c4 -> 0.75, 3 missed
  [[ "$(grep 'majority' <<<"$output")" =~ 0\.75.*\ 3\  ]]
  # any-high: always high -> 0.25, nothing missed
  [[ "$(grep 'any-high' <<<"$output")" =~ 0\.25.*\ 0\  ]]
}

@test "runs record p95 latency and error rate" {
  export FAKE_FAIL_ON="change 4"
  eval_run "$SUITE" dev fake:a-1
  [ "$(run_field latency_ms_p95 1)" -eq 1 ]
  [ "$(run_field error_rate 1)" = 0.25 ]
}

@test "runs record a bootstrap confidence interval around the score" {
  export IGOR_BOOT_SEED=11
  eval_run "$SUITE" dev fake:a-1
  lo=$(run_field ci_low 1); hi=$(run_field ci_high 1); sc=$(run_field score 1)
  awk -v l="$lo" -v s="$sc" -v h="$hi" 'BEGIN{exit !(l <= s && s <= h && l < h)}'
}

@test "a perfect run has a zero-width interval" {
  export FAKE_CHOICE_a_1=low
  jq -c '.answer="low"' "$SUITE/labels.jsonl" > "$SUITE/l" && mv "$SUITE/l" "$SUITE/labels.jsonl"
  eval_run "$SUITE" dev fake:a-1
  awk -v l="$(run_field ci_low 1)" -v h="$(run_field ci_high 1)" 'BEGIN{exit !(l == 1 && h == 1)}'
}

@test "report marks a config dominated on score, cost and p95" {
  export FAKE_COST_a_1=0.02 FAKE_COST_b_1=0.01
  eval_run "$SUITE" dev
  run eval_report "$SUITE"
  [[ "$(grep 'fake:a-1' <<<"$output")" == *dominated* ]]
  [[ "$(grep '^fake:b-1' <<<"$output")" != *dominated* ]]
}

@test "budgets: a config over MAX_COST_PER_DECISION or MAX_P95_MS fails" {
  export FAKE_COST_a_1=0.01
  printf 'MAX_COST_PER_DECISION=0.001\n' >> "$SUITE/suite.conf"
  eval_run "$SUITE" dev fake:a-1
  [ "$(run_field passed 1)" = 0 ]
  sed -i.bak '/MAX_COST_PER_DECISION/d' "$SUITE/suite.conf"
  printf 'MAX_P95_MS=0\n' >> "$SUITE/suite.conf"
  eval_run "$SUITE" dev fake:a-1
  [ "$(run_field passed 2)" = 0 ]
}

@test "a failed call never changes how later calls are made (judge stays judge)" {
  export FAKE_FAIL_ON="change 4"
  eval_run "$SUITE" dev fake:a-1
  [ "$(db_query "SELECT count(*) AS n FROM eval_results WHERE got='fake result'" | jq '.[0].n')" -eq 0 ]
  [ "$(db_query "SELECT count(*) AS n FROM ledger WHERE ok=0" | jq '.[0].n')" -eq 3 ]
}

@test "concurrency gives identical results to a serial run" {
  IGOR_EVAL_CONCURRENCY=1 eval_run "$SUITE" dev fake:a-1
  s1=$(db_query "SELECT case_id, repeat, got, correct FROM eval_results WHERE run_id=1 ORDER BY case_id, repeat" | jq -c .)
  command rm -rf "$IGOR_STATE_DIR/eval-cache"
  IGOR_EVAL_CONCURRENCY=4 eval_run "$SUITE" dev fake:a-1
  s2=$(db_query "SELECT case_id, repeat, got, correct FROM eval_results WHERE run_id=2 ORDER BY case_id, repeat" | jq -c .)
  [ "$s1" = "$s2" ]
  [ "$(run_field score 2)" = "$(run_field score 1)" ]
  [ "$(ledger_rows)" -eq 24 ]
}

@test "concurrency actually overlaps calls" {
  export FAKE_SLEEP=1
  start=$(date +%s)
  IGOR_EVAL_CONCURRENCY=6 eval_run "$SUITE" dev fake:a-1
  [ $(( $(date +%s) - start )) -lt 8 ]
}

@test "a limit failure under concurrency still stops launching new calls" {
  export FAKE_FAIL=limit
  IGOR_EVAL_CONCURRENCY=2 eval_run "$SUITE" dev fake:a-1
  [ "$(ledger_rows)" -le 3 ]
  [ "$(run_field passed 1)" = 0 ]
}

@test "review: a fatal error in a parallel call fails the run (never passed=1)" {
  ledger_finish() { die "boom: ledger broken"; }
  export -f ledger_finish
  run env IGOR_EVAL_CONCURRENCY=4 bash -c "source '$IGOR_ROOT/lib/core.sh'; for f in db ledger labels model eval; do source '$IGOR_ROOT/lib/'\$f.sh; done; ledger_finish() { die 'boom: ledger broken'; }; eval_run '$SUITE' dev fake:a-1"
  [ "$status" -ne 0 ]
  [ "$(db_query "SELECT count(*) AS n FROM eval_runs WHERE passed=1" | jq '.[0].n')" -eq 0 ]
}

@test "review: a non-integer MAX_P95_MS or non-numeric cost budget is refused" {
  echo "MAX_P95_MS=0.5" >> "$SUITE/suite.conf"
  run eval_run "$SUITE" dev fake:a-1
  [ "$status" -ne 0 ]; [[ "$output" == *MAX_P95_MS* ]]
  sed -i.bak '/MAX_P95_MS/d' "$SUITE/suite.conf"; echo "MAX_COST_PER_DECISION=cheap" >> "$SUITE/suite.conf"
  run eval_run "$SUITE" dev fake:a-1
  [ "$status" -ne 0 ]; [[ "$output" == *MAX_COST_PER_DECISION* ]]
}

@test "review: budgets name the reason they failed" {
  export FAKE_COST_a_1=0.01
  printf 'MAX_COST_PER_DECISION=0.001\n' >> "$SUITE/suite.conf"
  eval_run "$SUITE" dev fake:a-1
  [[ "$(run_field budget_fail 1)" == *"cost per decision"* ]]
}

@test "review: dominance needs a complete run that misses no more highs" {
  echo "MUST_CATCH=high" >> "$SUITE/suite.conf"
  h=$(eval_prompt_hash "$SUITE")
  ins() { db_exec "INSERT INTO eval_runs(suite,prompt_hash,adapter,model,effort,split,repeats,started_at,finished_at,score,passed,cost_usd,latency_ms_p95,error_rate,must_catch_missed,answers)
    VALUES ('toy','$h','fake','$1','-','dev',3,'t','t',$2,$3,$4,10,$5,$6,$7)"; }
  ins b-1 0.80 1 0.02 0    0 12   # complete, catches every high
  ins m-1 0.90 0 0.01 0    1 12   # cheaper and higher score, but misses a high
  ins p-1 1.00 0 0.001 0.25 0 3   # stopped early: partial
  run eval_report "$SUITE"
  [[ "$(grep '^fake:b-1' <<<"$output")" != *dominated* ]]
}

@test "review: an all-rules run finishes (no model latencies)" {
  printf 'subject high .\nsubject low .\n' > "$SUITE/rules.conf"
  echo "RULES=rules.conf" >> "$SUITE/suite.conf"
  eval_run "$SUITE" dev fake:a-1
  [ "$(run_field finished_at 1)" != null ]
  [ "$(ledger_rows)" -eq 0 ]
}

@test "review: runs record the concurrency they ran at" {
  IGOR_EVAL_CONCURRENCY=3 eval_run "$SUITE" dev fake:a-1
  [ "$(run_field concurrency 1)" -eq 3 ]
}

@test "review: concurrency overshoot after a limit is at most the limit" {
  export FAKE_FAIL=limit
  IGOR_EVAL_CONCURRENCY=2 eval_run "$SUITE" dev fake:a-1
  [ "$(ledger_rows)" -le 2 ]
}

@test "review: concurrency keeps per-case states apart" {
  export FAKE_FAIL_ON="change 4" IGOR_EVAL_CONCURRENCY=4
  eval_run "$SUITE" dev fake:a-1
  [ "$(db_query "SELECT count(*) AS n FROM eval_results WHERE case_id='c4' AND got=''" | jq '.[0].n')" -eq 3 ]
  [ "$(db_query "SELECT count(*) AS n FROM eval_results WHERE case_id!='c4' AND got='low'" | jq '.[0].n')" -eq 9 ]
}

@test "case ids with slashes (owner/repo@sha) run, concurrent and serial" {
  for f in cases labels; do
    jq -c '.id = "org/repo-" + .id + "@abc123"' "$SUITE/$f.jsonl" > "$SUITE/x" && command mv "$SUITE/x" "$SUITE/$f.jsonl"
  done
  IGOR_EVAL_CONCURRENCY=4 run eval_run "$SUITE" dev fake:a-1
  [ "$status" -eq 0 ]; [[ "$output" != *"No such file"* ]]
  [ "$(run_field passed 1)" = 1 ]
  [ "$(db_query "SELECT count(*) AS n FROM eval_results WHERE run_id=1 AND case_id LIKE 'org/%'" | jq '.[0].n')" -gt 0 ]
  IGOR_EVAL_CONCURRENCY=1 run eval_run "$SUITE" dev fake:b-1
  [ "$status" -eq 0 ]; [[ "$output" != *"No such file"* ]]
  [ "$(run_field passed 2)" = 1 ]
}
