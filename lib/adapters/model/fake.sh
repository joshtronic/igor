#!/usr/bin/env bash
# lib/adapters/model/fake.sh -- deterministic adapter for tests.
#   FAKE_RESULT   text returned by call (default "fake result")
#   FAKE_CHOICE   label returned by judge (default: first criteria key)
#   FAKE_FAIL     limit|auth|other -- fail with that kind
#   FAKE_COST     cost_usd reported (default 0)
#   FAKE_NO_META  return 1 without writing meta.json (a crashed adapter)

fake_capabilities() { echo "call judge cost tokens"; }

fake_version() { echo "fake-1"; }

_fake_finish() {
  local out="$1"
  if [ -n "${FAKE_FAIL:-}" ]; then
    model_meta_write "$out" false "$FAKE_FAIL" null null null 0 "fake failure: $FAKE_FAIL"
    return 1
  fi
  model_meta_write "$out" true ok "${FAKE_COST:-0}" 10 2 1 "fake" "${2:-null}"
}

fake_call() {
  local out="$5"
  [ -n "${FAKE_NO_META:-}" ] && return 1
  mkdir -p "$out"
  printf '%s\n' "${FAKE_RESULT:-fake result}" > "$out/result.txt"
  _fake_finish "$out"
}

fake_judge() {
  local question="$2" out="$4" choice
  mkdir -p "$out"
  choice="${FAKE_CHOICE:-$(jq -r '.criteria | keys_unsorted[0]' "$question")}"
  printf '%s\n' "$choice" > "$out/result.txt"
  _fake_finish "$out" 0.9
}
