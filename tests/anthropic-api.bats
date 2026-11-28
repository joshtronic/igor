#!/usr/bin/env bats
load helpers

setup() {
  setup_igor
  source "$IGOR_ROOT/lib/core.sh"
  source "$IGOR_ROOT/lib/adapters/model/anthropic-api.sh"
  C="$IGOR_ROOT/tests/fixtures/contract"
  OUT="$BATS_TEST_TMPDIR/out"; mkdir -p "$OUT"
  export FAKE_CURL_DIR="$IGOR_ROOT/tests/fixtures/anthropic-api"
  export FAKE_CURL_LOG="$BATS_TEST_TMPDIR/curl.log"
  printf 'sk-ant-test\n' > "$BATS_TEST_TMPDIR/api-key"
  export IGOR_ANTHROPIC_API_KEY_FILE="$BATS_TEST_TMPDIR/api-key"
}

judge() { anthropic_api_judge "${1:-claude-haiku-5-5}" "${2:--}" "$C/question.json" "$C/state.json" "$OUT"; }

@test "judge maps choice, confidence, tokens and priced cost" {
  export FAKE_CURL_SEQ=200:judge_ok.json
  judge
  [ "$(cat "$OUT/result.txt")" = low ]
  # haiku 5.5: 1000 in x $0.10/M + 200 out x $0.50/M = $0.0002
  jq -e '.ok and .confidence==0.82 and .input_tokens==1000 and .output_tokens==200
         and ((.cost_usd - 0.0002) | fabs) < 1e-12' "$OUT/meta.json"
}

@test "judge request is one-shot structured output with an enum of the criteria" {
  export FAKE_CURL_SEQ=200:judge_ok.json
  judge claude-sonnet-5-5 low
  grep -q 'api.anthropic.com/v1/messages' "$FAKE_CURL_LOG"
  jq -e '.model=="claude-sonnet-5-5" and .output_config.effort=="low"
         and .output_config.format.type=="json_schema"
         and .output_config.format.schema.properties.choice.enum==["low","high"]
         and (.messages|length)==1 and (has("tools")|not)' "$FAKE_CURL_LOG.req"
}

@test "no effort means no effort field" {
  export FAKE_CURL_SEQ=200:judge_ok.json
  judge
  jq -e '(.output_config|has("effort"))|not' "$FAKE_CURL_LOG.req"
}

@test "call returns the text and prices it" {
  export FAKE_CURL_SEQ=200:call_ok.json
  anthropic_api_call claude-haiku-5-5 - "$C/system.txt" "$C/user.txt" "$OUT"
  [ "$(cat "$OUT/result.txt")" = "hello there" ]
  jq -e '.ok and .cost_usd != null' "$OUT/meta.json"
}

@test "a refusal is its own outcome with the category" {
  export FAKE_CURL_SEQ=200:refusal.json
  run judge claude-sonnet-5-5
  [ "$status" -eq 1 ]
  jq -e '.ok==false and .kind=="refusal" and (.detail|test("frontier_llm")) and .input_tokens==900' "$OUT/meta.json"
}

@test "a choice outside the criteria is rejected" {
  export FAKE_CURL_SEQ=200:judge_bad.json
  run judge
  [ "$status" -eq 1 ]
  jq -e '.kind=="other"' "$OUT/meta.json"
}

@test "unknown model prices as unknown, not zero" {
  export FAKE_CURL_SEQ=200:judge_ok.json
  judge claude-made-up-9
  jq -e '.ok and .cost_usd==null' "$OUT/meta.json"
}

@test "401 is auth; persistent 429 is limit" {
  export FAKE_CURL_SEQ=401:401.txt
  run judge
  jq -e '.kind=="auth"' "$OUT/meta.json"
  command rm -f "$FAKE_CURL_LOG.n"
  export FAKE_CURL_SEQ=429:429.txt,429:429.txt,429:429.txt,429:429.txt IGOR_ANTHROPIC_RETRY_CAP_S=0
  run judge
  jq -e '.kind=="limit"' "$OUT/meta.json"
}

@test "missing key file is auth and sends nothing; key never on argv" {
  export FAKE_CURL_SEQ=200:judge_ok.json IGOR_ANTHROPIC_API_KEY_FILE="$BATS_TEST_TMPDIR/nope"
  run judge
  jq -e '.kind=="auth"' "$OUT/meta.json"
  [ ! -e "$FAKE_CURL_LOG" ]
  export IGOR_ANTHROPIC_API_KEY_FILE="$BATS_TEST_TMPDIR/api-key"
  judge
  ! grep -q sk-ant-test "$FAKE_CURL_LOG" || false
  grep -q sk-ant-test "$FAKE_CURL_LOG.stdin"
}

@test "records the model that actually answered" {
  export FAKE_CURL_SEQ=200:judge_ok.json
  judge
  jq -e '.model_resolved == "claude-haiku-5-5"' "$OUT/meta.json"
}
