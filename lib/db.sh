#!/usr/bin/env bash
# lib/db.sh -- the one SQLite database and its migrations.
# Values interpolated into SQL must go through db_quote.

db_path() { printf '%s/igor.db\n' "$IGOR_STATE_DIR"; }

# _db [-json] SQL -- sqlite3 on the state db. The foreign_keys pragma rides
# inside the SQL: passing it via -cmd suppresses -json output (sqlite 3.4x).
_db() {
  local mode=()
  [ "$1" = -json ] && { mode=(-json); shift; }
  mkdir -p "$IGOR_STATE_DIR"
  sqlite3 -bail "${mode[@]}" -cmd '.timeout 5000' "$(db_path)" "PRAGMA foreign_keys=ON; $1"
}

# db_quote STR -- STR as a single-quoted SQL literal.
db_quote() { printf "'%s'" "${1//\'/\'\'}"; }

# db_exec SQL -- run statements; die on error.
db_exec() { _db "$1" || die "db_exec failed: ${1:0:120}"; }

# db_exec_stdin -- run the SQL on stdin (statements of any size: nothing goes on
# argv, which is bounded). Use it for writes that carry untrusted long text.
db_exec_stdin() {
  mkdir -p "$IGOR_STATE_DIR"
  { printf 'PRAGMA foreign_keys=ON;\n'; cat; } | sqlite3 -bail -cmd '.timeout 5000' "$(db_path)" || die "db_exec_stdin failed"
}

# db_query SQL -- results as a JSON array ([] when empty); die on error.
db_query() {
  local out
  out=$(_db -json "$1") || die "db_query failed: ${1:0:120}"
  printf '%s\n' "${out:-[]}"
}

# db_migrate -- apply migrations/NNN_*.sql newer than schema_version, each atomically.
db_migrate() {
  local dir="${IGOR_ROOT:-$(igor_root)}/migrations" f n cur
  db_exec "CREATE TABLE IF NOT EXISTS schema_version(version INTEGER NOT NULL)"
  cur=$(db_query "SELECT COALESCE(MAX(version),0) AS v FROM schema_version" | jq '.[0].v')
  for f in "$dir"/[0-9][0-9][0-9]_*.sql; do
    [ -e "$f" ] || continue
    n=$((10#$(basename "$f" | cut -c1-3)))
    [ "$n" -gt "$cur" ] || continue
    db_exec "BEGIN; $(cat "$f"); DELETE FROM schema_version; INSERT INTO schema_version VALUES ($n); COMMIT;"
    log "migrated to $n ($(basename "$f"))"
  done
}

cmd_db() {
  case "${1:-}" in
    migrate) db_migrate ;;
    *) die "usage: igor db migrate" ;;
  esac
}
