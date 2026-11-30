#!/usr/bin/env bash
# lib/items.sh -- spine state: work items, their append-only event log, handoffs.
# Values go through db_quote; item_set field names come only from the allowlist.

ITEM_STAGES="shaped tests_built pr_open you merged deployed verified done parked"
ITEM_FIELDS="stage branch pr head_sha rounds spend_usd"

_item_id() { [[ "$1" =~ ^[0-9]+$ ]] || die "bad item id: $1"; }

# item_claim REPO ISSUE [ORIGIN] -- echo the item id, creating it if new (idempotent).
item_claim() {
  local repo="$1" issue="$2" origin="${3:-started}"
  [[ "$issue" =~ ^[0-9]+$ ]] || die "bad issue number: $issue"
  db_exec "INSERT OR IGNORE INTO items(repo,issue,origin) VALUES ($(db_quote "$repo"),$issue,$(db_quote "$origin"))"
  db_query "SELECT id FROM items WHERE repo=$(db_quote "$repo") AND issue=$issue" | jq -r '.[0].id'
}

# item_get ID -- the row as a JSON object.
item_get() {
  _item_id "$1"
  db_query "SELECT * FROM items WHERE id=$1" | jq '.[0]'
}

# item_set ID FIELD VALUE -- FIELD must be on the allowlist.
item_set() {
  local id="$1" field="$2" value="$3" f ok=
  _item_id "$id"
  for f in $ITEM_FIELDS; do [ "$f" = "$field" ] && ok=1; done
  [ -n "$ok" ] || die "item_set: field not allowed: $field"
  if [ "$field" = stage ]; then
    [[ " $ITEM_STAGES " == *" $value "* ]] || die "item_set: unknown stage: $value"
  fi
  db_exec "UPDATE items SET $field=$(db_quote "$value"), updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id=$id"
}

# item_event ID KIND DETAIL [SOURCE] -- append to the log (source igor|github).
item_event() {
  _item_id "$1"
  printf '%s' "INSERT INTO item_events(item_id,kind,detail,source) VALUES ($1,$(db_quote "$2"),$(db_quote "${3:-}"),$(db_quote "${4:-igor}"));" | db_exec_stdin
}

# item_active REPO -- id of the repo's item not done/parked, or empty.
item_active() {
  db_query "SELECT id FROM items WHERE repo=$(db_quote "$1") AND stage NOT IN ('done','parked') ORDER BY id LIMIT 1" | jq -r '.[0].id // empty'
}

# handoff_save ID STAGE STATUS SUMMARY BODY_FILE
handoff_save() {
  local body=
  _item_id "$1"
  [ -z "${5:-}" ] || body=$(cat "$5") || die "handoff_save: cannot read $5"
  printf '%s' "INSERT INTO handoffs(item_id,stage,status,summary,body) VALUES ($1,$(db_quote "$2"),$(db_quote "$3"),$(db_quote "$4"),$(db_quote "$body"));" | db_exec_stdin
}

# handoff_last ID -- the newest handoff as JSON ({} when none).
handoff_last() {
  _item_id "$1"
  db_query "SELECT * FROM handoffs WHERE item_id=$1 ORDER BY id DESC LIMIT 1" | jq '.[0] // {}'
}
