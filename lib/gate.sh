#!/usr/bin/env bash
# lib/gate.sh -- no prompt runs without a passing eval for its exact content
# hash and the scientist's sign-off of the exact config that passed.
# States per (suite, hash): unproven -> apprentice -> trusted.

_gate_where() { printf 'suite=%s AND hash=%s' "$(db_quote "$1")" "$(db_quote "$2")"; }

# gate_status SUITE_DIR -- unproven | apprentice | trusted (for the current hash).
gate_status() {
  local suite hash
  suite=$(basename "$1"); hash=$(eval_prompt_hash "$1")
  db_query "SELECT state FROM prompt_versions WHERE $(_gate_where "$suite" "$hash")" \
    | jq -r '.[0].state // "unproven"'
}

# gate_signoff SUITE_DIR -- show the cheapest passing test-split run for the
# current hash and ask the scientist to sign off that exact config.
gate_signoff() {
  local dir="$1" suite hash run adapter model effort answer now
  suite=$(basename "$dir"); hash=$(eval_prompt_hash "$dir")
  run=$(db_query "SELECT id, adapter, model, effort FROM eval_runs
    WHERE suite=$(db_quote "$suite") AND prompt_hash=$(db_quote "$hash")
      AND split='test' AND passed=1
    ORDER BY cost_usd IS NULL, cost_usd, id DESC LIMIT 1")
  [ "$(jq length <<<"$run")" -eq 1 ] || die "no passing test-split run for $suite @ ${hash:0:12}"
  adapter=$(jq -r '.[0].adapter' <<<"$run"); model=$(jq -r '.[0].model' <<<"$run")
  effort=$(jq -r '.[0].effort' <<<"$run")
  if [ "$(db_query "SELECT count(*) AS n FROM prompt_signoffs WHERE $(_gate_where "$suite" "$hash")
      AND adapter=$(db_quote "$adapter") AND model=$(db_quote "$model") AND effort=$(db_quote "$effort")" | jq '.[0].n')" -gt 0 ]; then
    log "$suite @ ${hash:0:12} ($adapter:$model:$effort) is already signed off"
    return 0
  fi
  eval_report "$dir" >&2
  printf 'Sign off %s @ %s with %s:%s:%s? [y/N] ' "$suite" "${hash:0:12}" "$adapter" "$model" "$effort" >&2
  read -r answer || answer=""
  if [ "$answer" != y ] && [ "$answer" != Y ]; then
    log "not signed off"
    return 1
  fi
  now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  db_exec "INSERT OR IGNORE INTO prompt_versions(suite,hash,path,state,signed_off_at,created_at)
      VALUES ($(db_quote "$suite"),$(db_quote "$hash"),$(db_quote "$dir"),'apprentice',$(db_quote "$now"),$(db_quote "$now"));
    INSERT INTO prompt_signoffs(suite,hash,adapter,model,effort,run_id,signed_off_at)
      VALUES ($(db_quote "$suite"),$(db_quote "$hash"),$(db_quote "$adapter"),$(db_quote "$model"),
              $(db_quote "$effort"),$(jq '.[0].id' <<<"$run"),$(db_quote "$now"))"
  log "$suite @ ${hash:0:12} is now an apprentice with $adapter:$model:$effort"
}

# gate_require SUITE_DIR [ADAPTER:MODEL:EFFORT] -- 0 when signed off (for that
# exact config, when given), else 3 with the reason.
gate_require() {
  local dir="$1" cfg="${2:-}" suite hash state a m e
  suite=$(basename "$dir"); hash=$(eval_prompt_hash "$dir"); state=$(gate_status "$dir")
  case "$state" in
    apprentice|trusted) ;;
    *) log "prompt $suite @ ${hash:0:12} is $state: run evals and sign off"; return 3 ;;
  esac
  [ -z "$cfg" ] && return 0
  IFS=: read -r a m e <<<"$cfg"
  if [ "$(db_query "SELECT count(*) AS n FROM prompt_signoffs WHERE $(_gate_where "$suite" "$hash")
      AND adapter=$(db_quote "$a") AND model=$(db_quote "$m") AND effort=$(db_quote "${e:--}")" | jq '.[0].n')" -eq 0 ]; then
    log "prompt $suite @ ${hash:0:12} was not signed off for $cfg"
    return 3
  fi
}

# gate_record_graded SUITE_DIR -- count a graded real task; promote at IGOR_TRUST_AFTER.
gate_record_graded() {
  local suite hash n
  suite=$(basename "$1"); hash=$(eval_prompt_hash "$1")
  n=$(db_query "SELECT graded_tasks AS n FROM prompt_versions WHERE $(_gate_where "$suite" "$hash")" | jq '.[0].n // empty')
  [ -n "$n" ] || { log "gate: $suite @ ${hash:0:12} is not signed off; can't record a graded task"; return 1; }
  db_exec "UPDATE prompt_versions SET graded_tasks = graded_tasks + 1 WHERE $(_gate_where "$suite" "$hash");
    UPDATE prompt_versions SET state='trusted'
      WHERE $(_gate_where "$suite" "$hash") AND state='apprentice' AND graded_tasks >= $(( ${IGOR_TRUST_AFTER:-10} ))"
}
