#!/usr/bin/env bash
# lib/gate.sh -- no prompt runs without a passing eval for its exact content
# hash and the scientist's sign-off. States: unproven -> apprentice -> trusted.

# gate_status SUITE_DIR -- unproven | apprentice | trusted (for the current hash).
gate_status() {
  local hash
  hash=$(eval_prompt_hash "$1")
  db_query "SELECT state FROM prompt_versions WHERE hash=$(db_quote "$hash")" \
    | jq -r '.[0].state // "unproven"'
}

# gate_signoff SUITE_DIR -- show the passing test-split run and ask the scientist.
gate_signoff() {
  local dir="$1" suite hash run answer now
  suite=$(basename "$dir"); hash=$(eval_prompt_hash "$dir")
  run=$(db_query "SELECT id FROM eval_runs WHERE suite=$(db_quote "$suite")
    AND prompt_hash=$(db_quote "$hash") AND split='test' AND passed=1
    ORDER BY id DESC LIMIT 1" | jq -r '.[0].id // empty')
  [ -n "$run" ] || die "no passing test-split run for $suite @ ${hash:0:12}"
  if [ "$(gate_status "$dir")" != unproven ]; then
    log "$suite @ ${hash:0:12} is already signed off"
    return 0
  fi
  eval_report "$dir" >&2
  printf 'Sign off %s @ %s? [y/N] ' "$suite" "${hash:0:12}" >&2
  read -r answer || answer=""
  if [ "$answer" != y ] && [ "$answer" != Y ]; then
    log "not signed off"
    return 1
  fi
  now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  db_exec "INSERT INTO prompt_versions(hash,suite,path,state,signed_off_at,created_at)
    VALUES ($(db_quote "$hash"),$(db_quote "$suite"),$(db_quote "$dir"),'apprentice',$(db_quote "$now"),$(db_quote "$now"))"
  log "$suite @ ${hash:0:12} is now an apprentice"
}

# gate_require SUITE_DIR -- 0 when signed off, else 3 with the reason.
gate_require() {
  local state hash
  state=$(gate_status "$1"); hash=$(eval_prompt_hash "$1")
  case "$state" in
    apprentice|trusted) return 0 ;;
    *) log "prompt $(basename "$1") @ ${hash:0:12} is $state: run evals and sign off"; return 3 ;;
  esac
}

# gate_record_graded SUITE_DIR -- count a graded real task; promote at IGOR_TRUST_AFTER.
gate_record_graded() {
  local hash n
  hash=$(eval_prompt_hash "$1")
  db_exec "UPDATE prompt_versions SET graded_tasks = graded_tasks + 1 WHERE hash=$(db_quote "$hash")"
  n=$(db_query "SELECT graded_tasks AS n FROM prompt_versions WHERE hash=$(db_quote "$hash")" | jq '.[0].n // 0')
  if [ "$n" -ge "${IGOR_TRUST_AFTER:-10}" ]; then
    db_exec "UPDATE prompt_versions SET state='trusted' WHERE hash=$(db_quote "$hash") AND state='apprentice'"
  fi
}
