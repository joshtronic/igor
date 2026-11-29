#!/usr/bin/env bats
load helpers

setup() {
  setup_igor
  for f in core db items; do source "$IGOR_ROOT/lib/$f.sh"; done
  igor_load_config
  db_migrate 2>/dev/null
}

@test "an adopted item records origin adopted and github-sourced events" {
  id=$(item_claim o/r 7 adopted)
  item_event "$id" opened "issue filed" github
  item_get "$id" | jq -e '.origin=="adopted"'
  db_query "SELECT source FROM item_events WHERE item_id=$id" | jq -e '.[0].source=="github"'
}

@test "a plain claim defaults to origin started and igor-sourced events" {
  id=$(item_claim o/r 8)
  item_event "$id" shaped "ok"
  item_get "$id" | jq -e '.origin=="started"'
  db_query "SELECT source FROM item_events WHERE item_id=$id" | jq -e '.[0].source=="igor"'
}

@test "item_claim is idempotent" {
  a=$(item_claim o/r 5)
  b=$(item_claim o/r 5)
  [ "$a" = "$b" ]
  [ "$(db_query "SELECT COUNT(*) AS n FROM items" | jq '.[0].n')" -eq 1 ]
  [ "$(item_get "$a" | jq -r .stage)" = shaped ]
}

@test "item_events is append-only" {
  id=$(item_claim o/r 5)
  item_event "$id" k d
  run db_exec "UPDATE item_events SET kind='x'"
  [ "$status" -ne 0 ]
  run db_exec "DELETE FROM item_events"
  [ "$status" -ne 0 ]
}

@test "item_active ignores done and parked" {
  id=$(item_claim o/r 5)
  [ "$(item_active o/r)" = "$id" ]
  item_set "$id" stage done
  [ -z "$(item_active o/r)" ]
  item_set "$id" stage parked
  [ -z "$(item_active o/r)" ]
}

@test "item_set refuses an unknown field" {
  id=$(item_claim o/r 5)
  run item_set "$id" repo evil
  [ "$status" -ne 0 ]
  run item_set "$id" "stage='x' --" shaped
  [ "$status" -ne 0 ]
}

@test "item_set stores allowlisted fields, quoting values" {
  id=$(item_claim o/r 5)
  item_set "$id" branch "it's"
  item_set "$id" pr 12
  item_get "$id" | jq -e '.branch=="it'"'"'s" and .pr==12'
}

@test "item_set refuses an unknown stage" {
  id=$(item_claim o/r 5)
  run item_set "$id" stage bogus
  [ "$status" -ne 0 ]
}

@test "handoff_last returns the newest handoff" {
  id=$(item_claim o/r 5)
  printf 'first body\n' >"$BATS_TEST_TMPDIR/b1"
  printf 'second body\n' >"$BATS_TEST_TMPDIR/b2"
  handoff_save "$id" shaped ok "one" "$BATS_TEST_TMPDIR/b1"
  handoff_save "$id" tests_built ok "two" "$BATS_TEST_TMPDIR/b2"
  handoff_last "$id" | jq -e '.summary=="two" and .stage=="tests_built" and (.body|startswith("second"))'
}

@test "shadow_decisions and approvals tables exist" {
  id=$(item_claim o/r 5)
  db_exec "INSERT INTO shadow_decisions(repo,pr,head_sha,suite,member,choice,confidence,at) VALUES ('o/r',1,'abc','s','m','merge',0.9,'t')"
  db_exec "INSERT INTO approvals(item_id,sha,channel,at) VALUES ($id,'abc','github','t')"
  db_exec "INSERT INTO projects(repo,onboarded_at,default_branch) VALUES ('o/r','t','main')"
}
