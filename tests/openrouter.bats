#!/usr/bin/env bats
load helpers

setup() {
  setup_igor
  source "$IGOR_ROOT/lib/core.sh"
  source "$IGOR_ROOT/lib/adapters/model/openrouter.sh"
  C="$IGOR_ROOT/tests/fixtures/contract"
  OUT="$BATS_TEST_TMPDIR/out"; mkdir -p "$OUT"
  export FAKE_CURL_DIR="$IGOR_ROOT/tests/fixtures/openrouter" FAKE_CURL_LOG="$BATS_TEST_TMPDIR/curl.log"
  printf 'sk-or-test\n' > "$BATS_TEST_TMPDIR/or-key"
  export IGOR_OPENROUTER_KEY_FILE="$BATS_TEST_TMPDIR/or-key"
}

judge() { openrouter_judge "${1:-openai/gpt-6-luna}" "${2:--}" "$C/question.json" "$C/state.json" "$OUT"; }

@test "judge maps choice, confidence, tokens, cost and the answering model" {
  export FAKE_CURL_SEQ=200:judge_ok.json
  judge
  [ "$(cat "$OUT/result.txt")" = low ]
  jq -e '.ok and .confidence==0.77 and .input_tokens==900 and .output_tokens==20
         and .cost_usd==0.0001 and .model_resolved=="openai/gpt-6-luna"' "$OUT/meta.json"
}

@test "request: structured output with an enum, no-data-collection routing, effort as reasoning" {
  export FAKE_CURL_SEQ=200:judge_ok.json
  judge x-ai/grok-4.3 low
  grep -q 'openrouter.ai/api/v1/chat/completions' "$FAKE_CURL_LOG"
  jq -e '.model=="x-ai/grok-4.3"
         and .response_format.type=="json_schema"
         and .response_format.json_schema.schema.properties.choice.enum==["low","high"]
         and .provider.data_collection=="deny" and .provider.require_parameters==true
         and .reasoning.effort=="low"
         and .messages[0].role=="system" and .messages[1].role=="user"' "$FAKE_CURL_LOG.req"
}

@test "IGOR_OPENROUTER_ZDR routes to zero-data-retention endpoints only" {
  export FAKE_CURL_SEQ=200:judge_ok.json IGOR_OPENROUTER_ZDR=1
  judge
  jq -e '.provider.zdr==true' "$FAKE_CURL_LOG.req"
}

@test "missing cost is unknown, not zero" {
  export FAKE_CURL_SEQ=200:call_nocost.json
  openrouter_call google/gemini-3.1-flash-lite - "$C/system.txt" "$C/user.txt" "$OUT"
  [ "$(cat "$OUT/result.txt")" = "hi there" ]
  jq -e '.ok and .cost_usd==null' "$OUT/meta.json"
}

@test "a refusal or content filter is the refusal outcome" {
  export FAKE_CURL_SEQ=200:refusal.json
  run judge x-ai/grok-4.3
  [ "$status" -eq 1 ]
  jq -e '.kind=="refusal"' "$OUT/meta.json"
}

@test "401 is auth; 402 (out of credits) is limit" {
  export FAKE_CURL_SEQ=401:401.txt
  run judge
  jq -e '.kind=="auth"' "$OUT/meta.json"
  command rm -f "$FAKE_CURL_LOG.n"
  export FAKE_CURL_SEQ=402:402.txt
  run judge
  jq -e '.kind=="limit"' "$OUT/meta.json"
}

@test "key goes to curl on stdin, never argv" {
  export FAKE_CURL_SEQ=200:judge_ok.json
  judge
  ! grep -q sk-or-test "$FAKE_CURL_LOG" || false
  grep -q 'Bearer sk-or-test' "$FAKE_CURL_LOG.stdin"
}

@test "a pinned host (model@endpoint) routes only to that endpoint, with no fallbacks" {
  export FAKE_CURL_SEQ=200:judge_ok_host.json
  judge openai/gpt-oss-120b@deepinfra/bf16
  jq -e '.model=="openai/gpt-oss-120b"
         and .provider.only==["deepinfra/bf16"] and .provider.allow_fallbacks==false
         and .provider.data_collection=="deny" and .provider.require_parameters==true' "$FAKE_CURL_LOG.req"
}

@test "an unpinned model sends no host restriction" {
  export FAKE_CURL_SEQ=200:judge_ok.json
  judge
  jq -e '.provider | has("only") | not' "$FAKE_CURL_LOG.req"
}

@test "the answering host is recorded with the model" {
  export FAKE_CURL_SEQ=200:judge_ok_host.json
  judge openai/gpt-oss-120b@deepinfra/bf16
  jq -e '.model_resolved=="openai/gpt-oss-120b via DeepInfra"' "$OUT/meta.json"
}
