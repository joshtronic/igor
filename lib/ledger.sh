#!/usr/bin/env bash
# lib/ledger.sh -- one row per model invocation, opened before the call and
# finished after it. The ledger fails closed: an open row past its timeout
# means a call ran without being accounted for, and ledger_check says so.

_ledger_now() { date -u +%Y-%m-%dT%H:%M:%SZ; }

# ledger_start ADAPTER MODEL EFFORT ROLE REF TIMEOUT_S -- echo the row id.
ledger_start() {
  [[ "$6" =~ ^[0-9]+$ ]] || die "ledger_start: timeout must be whole seconds, got '$6'"
  db_query "INSERT INTO ledger(started_at,adapter,model,effort,role,ref,pid,timeout_s)
    VALUES ($(db_quote "$(_ledger_now)"),$(db_quote "$1"),$(db_quote "$2"),$(db_quote "$3"),
            $(db_quote "$4"),$(db_quote "$5"),$$,$6);
    SELECT last_insert_rowid() AS id;" | jq '.[0].id'
}

# ledger_finish ID META_FILE -- close the row with the adapter's meta.json.
ledger_finish() {
  local id="$1" m="$2" n
  [[ "$id" =~ ^[0-9]+$ ]] || die "ledger_finish: bad id '$id'"
  _num() { jq -r --arg k "$1" 'if (.[$k] | type) == "number" then .[$k] else "NULL" end' "$m"; }
  n=$(db_query "UPDATE ledger SET finished_at=$(db_quote "$(_ledger_now)"),
    ok=$(jq 'if .ok == true then 1 else 0 end' "$m"),
    kind=$(db_quote "$(jq -r '.kind // "other"' "$m")"),
    cost_usd=$(_num cost_usd), input_tokens=$(_num input_tokens),
    output_tokens=$(_num output_tokens), latency_ms=$(_num latency_ms),
    model_resolved=$(v=$(jq -r 'if (.model_resolved | type) == "string" then .model_resolved else "" end' "$m"); [ -n "$v" ] && db_quote "$v" || echo NULL),
    detail=$(v=$(jq -r '.detail // "" | tostring | .[0:2000]' "$m"); [ -n "$v" ] && db_quote "$v" || echo NULL)
    WHERE id=$id AND finished_at IS NULL;
    SELECT changes() AS n;" | jq '.[0].n')
  [ "$n" = 1 ] || die "ledger_finish: no open ledger row $id"
}

# ledger_check -- report rows still open past timeout+60s; exit 1 if any.
ledger_check() {
  local rows
  rows=$(db_query "SELECT id, role, adapter, model, started_at FROM ledger
    WHERE finished_at IS NULL
      AND (julianday('now') - julianday(started_at)) * 86400 > timeout_s + 60")
  [ "$(jq length <<<"$rows")" -eq 0 ] && return 0
  jq -r '.[] | "OPEN \(.id) \(.role) \(.adapter)/\(.model) started \(.started_at)"' <<<"$rows"
  return 1
}

cmd_ledger() {
  case "${1:-}" in
    check) ledger_check ;;
    *) die "usage: igor ledger check" ;;
  esac
}
