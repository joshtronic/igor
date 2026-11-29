#!/usr/bin/env bats
load helpers

setup() {
  setup_igor
  for f in core models; do source "$IGOR_ROOT/lib/$f.sh"; done
  export FAKE_CURL_DIR="$IGOR_ROOT/tests/fixtures/openrouter" FAKE_CURL_LOG="$BATS_TEST_TMPDIR/curl.log"
  export FAKE_CURL_SEQ=200:models.json
}

@test "cheapest model per provider as MATRIX lines, adapter chosen by structured-output support" {
  run --separate-stderr models_openrouter_lowest openai,amazon,google 2024-01-01
  [ "$status" -eq 0 ]
  [[ "$output" == *"MATRIX=openrouter:openai/gpt-6-luna:-"* ]]
  [[ "$output" == *"MATRIX=openrouter-plain:amazon/nova-micro-v1:-"* ]]
  [[ "$output" == *"MATRIX=openrouter:google/gemini-3.1-flash-lite:-"* ]]
}

@test "skips batch variants, free/zero-priced and non-text models" {
  run --separate-stderr models_openrouter_lowest openai,google 2024-01-01
  [[ "$output" != *":batch"* ]]
  [[ "$output" != *lyria* ]]
}

@test "a since-date filters out older releases" {
  run --separate-stderr models_openrouter_lowest amazon 2025-06-01
  [[ "$output" == *"amazon/nova-2-lite-v1"* ]]
  [[ "$output" != *"nova-micro"* ]]
}
