#!/usr/bin/env bash
# lib/ledger.sh -- one row per model invocation, opened before the call and
# finished after it. The ledger fails closed: an open row past its timeout
# means a call ran without being accounted for, and ledger_check says so.

_ledger_now() { date -u +%Y-%m-%dT%H:%M:%SZ; }

# ledger_start ADAPTER MODEL EFFORT ROLE REF TIMEOUT_S -- echo the row id.
ledger_start() {
  db_query "INSERT INTO ledger(started_at,adapter,model,effort,role,ref,pid,timeout_s)
    VALUES ($(db_quote "$(_ledger_now)"),$(db_quote "$1"),$(db_quote "$2"),$(db_quote "$3"),
            $(db_quote "$4"),$(db_quote "$5"),$$,$(( $6 )));
    SELECT last_insert_rowid() AS id;" | jq '.[0].id'
}

# ledger_finish ID META_FILE -- close the row with the adapter's meta.json.
ledger_finish() {
  local id=$(( $1 )) m="$2"
  db_exec "UPDATE ledger SET finished_at=$(db_quote "$(_ledger_now)"),
    ok=$(jq 'if .ok then 1 else 0 end' "$m"),
    kind=$(db_quote "$(jq -r '.kind' "$m")"),
    cost_usd=$(jq '.cost_usd // "NULL"' -r "$m"),
    input_tokens=$(jq '.input_tokens // "NULL"' -r "$m"),
    output_tokens=$(jq '.output_tokens // "NULL"' -r "$m"),
    latency_ms=$(jq '.latency_ms // "NULL"' -r "$m")
    WHERE id=$id"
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
