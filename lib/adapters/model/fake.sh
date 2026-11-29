#!/usr/bin/env bash
# lib/adapters/model/fake.sh -- deterministic adapter for tests.
#   FAKE_RESULT   text returned by call (default "fake result")
#   FAKE_CHOICE   label returned by judge (default: first criteria key);
#                 FAKE_CHOICE_<model> overrides it per model
#   FAKE_FAIL     limit|auth|other -- fail with that kind
#   FAKE_COST     cost_usd reported (default 0)
#   FAKE_NO_META  return 1 without writing meta.json (a crashed adapter)
#   FAKE_COST_<model>  per-model cost override
#   FAKE_FAIL_ON  judge fails (kind other) when the state file contains this text
#   FAKE_VERSION  version string (default fake-1)
#   FAKE_CONFIDENCE  raw JSON confidence for judge (default 0.9)
#   FAKE_SLEEP    seconds each judge call takes (default 0)

fake_capabilities() { echo "call judge cost tokens"; }

fake_version() { echo "${FAKE_VERSION:-fake-1}"; }

# _fake_finish OUT MODEL [CONFIDENCE]
_fake_finish() {
  local out="$1" cost_var="FAKE_COST_${2//[^A-Za-z0-9_]/_}"
  if [ -n "${FAKE_FAIL:-}" ]; then
    model_meta_write "$out" false "$FAKE_FAIL" null null null 0 "fake failure: $FAKE_FAIL"
    return 1
  fi
  model_meta_write "$out" true ok "${!cost_var:-${FAKE_COST:-0}}" 10 2 1 "fake" "${3:-null}"
  model_meta_set "$out" model_resolved "\"fake-$2-resolved\""
}

fake_call() {
  local out="$5"
  [ -n "${FAKE_NO_META:-}" ] && return 1
  mkdir -p "$out"
  printf '%s\n' "${FAKE_RESULT:-fake result}" > "$out/result.txt"
  _fake_finish "$out" "$1"
}

# fake_judge MODEL EFFORT QUESTION_FILE STATE_FILE OUT_DIR
fake_judge() {
  local question="$3" out="$5" choice
  mkdir -p "$out"
  if [ -n "${FAKE_FAIL_ON:-}" ] && grep -qF "$FAKE_FAIL_ON" "$4"; then
    model_meta_write "$out" false other null null null 0 "fake failure on matching state"
    return 1
  fi
  [ -n "${FAKE_SLEEP:-}" ] && sleep "$FAKE_SLEEP"
  local per="FAKE_CHOICE_${1//[^A-Za-z0-9_]/_}"
  choice="${!per:-${FAKE_CHOICE:-$(jq -r '.criteria | keys_unsorted[0]' "$question")}}"
  printf '%s\n' "$choice" > "$out/result.txt"
  _fake_finish "$out" "$1" "${FAKE_CONFIDENCE:-0.9}"
}
