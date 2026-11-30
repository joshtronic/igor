#!/usr/bin/env bats
# The spine runner: igor tick, against a fake GitHub (tests/fakes/github.bash,
# real git remotes), fake podman and the fake turn script.
load helpers

setup() {
  setup_igor
  for f in "$IGOR_ROOT"/lib/*.sh; do source "$f"; done
  # shellcheck source=tests/fakes/github.bash
  source "$IGOR_ROOT/tests/fakes/github.bash"
  igor_load_config
  db_migrate 2>/dev/null
  export IGOR_GIT_NAME="igor-bot" IGOR_GIT_EMAIL="bot@example.com"
  export IGOR_CLAUDE_VERSION=2.1.326 FAKE_CLAUDE_VERSION=2.1.326
  export IGOR_CLAUDE_BIN="$IGOR_ROOT/tests/fakes/claude"
  mkdir -p "$HOME/.local/share/claude/versions"; printf 'bin' > "$HOME/.local/share/claude/versions/2.1.326"
  printf 'sk-oauth-SECRETVALUE\n' > "$BATS_TEST_TMPDIR/tok"; export IGOR_CLAUDE_TOKEN_FILE="$BATS_TEST_TMPDIR/tok"
  export FAKE_PODMAN_LOG="$BATS_TEST_TMPDIR/podman.log"
  export FAKE_PODMAN_TURN_SCRIPT="$IGOR_ROOT/tests/fakes/turn-script.sh"
  export FAKE_PODMAN_GRADE_EXEC=1
  export FAKE_PODMAN_TURN_EVENTS="$IGOR_ROOT/tests/fixtures/claude/turn-ok.jsonl" FAKE_PODMAN_TURN_COMMIT=1
  export IGOR_ENGINEER=anthropic:claude-sonnet-5-5:medium
  gh_init octo/app
}

sign_engineer() {
  local dir="$IGOR_ROOT/evals/engineer" h
  h=$(eval_prompt_hash "$dir")
  db_exec "INSERT INTO eval_runs(suite,prompt_hash,adapter,model,effort,split,repeats,started_at)
      VALUES ('engineer','$h','anthropic','claude-sonnet-5-5','medium','test',1,'now');
    INSERT INTO prompt_versions(suite,hash,path,state,signed_off_at,created_at)
      VALUES ('engineer','$h','$dir','apprentice','now','now');
    INSERT INTO prompt_signoffs(suite,hash,adapter,model,effort,run_id,signed_off_at)
      VALUES ('engineer','$h','anthropic','claude-sonnet-5-5','medium',last_insert_rowid(),'now')"
}

proj_add() { cmd_project add octo/app --yes >/dev/null 2>&1; }
item_stage() { db_query "SELECT stage FROM items WHERE issue=$1" | jq -r '.[0].stage // empty'; }
turns_run() { [ -f "$FAKE_PODMAN_LOG" ] || { echo 0; return; }; grep -c "^igor-turn$" "$FAKE_PODMAN_LOG" || true; }

# --- slice 1: the loop, the lock, project add, claim, the gate ---------------

@test "a second tick exits immediately while one holds the lock" {
  mkdir -p "$IGOR_STATE_DIR"
  ( spine_lock_try && sleep 4 ) 3>&- &
  holder=$!
  sleep 1
  run "$IGOR_ROOT/bin/igor" tick
  kill "$holder" 2>/dev/null || true
  [ "$status" -eq 0 ]
  [ ! -s "$FAKE_GH/log" ]
}

@test "project add needs the repo in the installation" {
  FAKE_GH_NOT_INSTALLED=1 run cmd_project add octo/app --yes
  [ "$status" -ne 0 ]
  [[ "$output" == *installation* ]]
  [ "$(db_query 'SELECT count(*) AS n FROM projects' | jq '.[0].n')" -eq 0 ]
}

@test "project add needs .igor/config on the default branch" {
  git -C "$FAKE_GH_REMOTE" update-ref -d refs/heads/main
  w="$BATS_TEST_TMPDIR/noconf"; git init -q -b main "$w"; echo x > "$w/a"
  git -C "$w" add -A; git -C "$w" -c user.name=t -c user.email=t@e.c commit -qm init
  git -C "$w" push -q "$FAKE_GH_REMOTE" main
  run cmd_project add octo/app --yes
  [ "$status" -ne 0 ]
  [[ "$output" == *".igor/config"* ]]
}

@test "project add records the project and project list shows it" {
  run cmd_project add octo/app --yes
  [ "$status" -eq 0 ]
  [ "$(db_query "SELECT default_branch FROM projects WHERE repo='octo/app'" | jq -r '.[0].default_branch')" = main ]
  run cmd_project list
  [[ "$output" == *octo/app* ]]
}

@test "an issue labelled by someone else is never claimed" {
  proj_add
  gh_issue 7 "Add hello" op stranger
  gh_issue 8 "Authored by a stranger" stranger op
  spine_tick
  [ "$(db_query 'SELECT count(*) AS n FROM items' | jq '.[0].n')" -eq 0 ]
  [ "$(gh_comment_count 7)" -eq 0 ]
}

@test "tick claims a ready issue as shaped with one status comment, and a re-run adds none" {
  proj_add; sign_engineer
  gh_issue 7 "Add hello"
  spine_tick
  [ "$(item_stage 7)" = shaped ]
  [ "$(gh_comment_count 7)" -eq 1 ]
  gh_comments 7 | grep -q '<!-- igor:status -->'
  gh_comments 7 | grep -q '<!-- igor:state '
  [ "$(turns_run)" -eq 0 ]
}

@test "an unsigned engineer prompt parks the item with a status comment and makes no turn" {
  proj_add
  gh_issue 7 "Add hello"
  spine_tick
  spine_tick
  [ "$(item_stage 7)" = parked ]
  [ "$(gh_comment_count 7)" -eq 1 ]
  gh_comments 7 | grep -qi 'not signed off'
  [ "$(turns_run)" -eq 0 ]
  [ "$(db_query "SELECT count(*) AS n FROM item_events WHERE kind='parked'" | jq '.[0].n')" -eq 1 ]
}

# --- slice 2: the build stage -------------------------------------------------

tick_n() { local i; for ((i = 0; i < $1; i++)); do spine_tick || return 1; done; }
turn_seq() { # N -- every turn commits something new; per-turn packets land in $SEEN
  SEQ="$BATS_TEST_TMPDIR/seq"; SEEN="$BATS_TEST_TMPDIR/seen"; mkdir -p "$SEQ" "$SEEN"
  cp "$IGOR_ROOT/tests/fixtures/claude/turn-ok.jsonl" "$SEQ/1.jsonl"
  export FAKE_PODMAN_TURN_SEQ="$SEQ" FAKE_PODMAN_TURN_SEEN_TO="$SEEN"
}

@test "the build turn imports a bundle to an igor/ branch, tests it in the sandbox and reaches tests_built" {
  proj_add; sign_engineer; turn_seq
  gh_issue 7 "Add a hello file"
  tick_n 2
  [ "$(item_stage 7)" = tests_built ]
  branch=$(db_query "SELECT branch FROM items WHERE issue=7" | jq -r '.[0].branch')
  [ "$branch" = "igor/7-add-a-hello-file" ]
  m="$IGOR_STATE_DIR/mirrors/octo__app.git"
  git -C "$m" cat-file -e "refs/heads/$branch^{commit}"
  [ "$(git -C "$m" show "refs/heads/$branch:hello.txt")" = "hi 1" ]
  [ "$(turns_run)" -eq 1 ]
  # the ledger carries the turn against this item, and the spend is summed from it
  db_query "SELECT spend_usd FROM items WHERE issue=7" | jq -e '.[0].spend_usd > 0.04'
  [ "$(handoff_last "$(db_query 'SELECT id FROM items' | jq -r '.[0].id')" | jq -r .summary)" = "added hello.txt" ]
}

@test "the packet is stable-first: repo guidance, then the ticket, then handoff and feedback" {
  proj_add; sign_engineer; turn_seq
  gh_remote_commit main AGENTS.md "Use tabs. House style rules." "docs: agents"
  gh_issue 7 "Add a hello file"
  tick_n 2
  p="$SEEN/packet.1"
  grep -q 'House style rules' "$p"
  grep -q 'Add a hello file' "$p"
  a=$(grep -n 'House style rules' "$p" | head -1 | cut -d: -f1)
  t=$(grep -n 'Add a hello file' "$p" | head -1 | cut -d: -f1)
  [ "$a" -lt "$t" ]
}

@test "the sandbox egress list comes from .igor/config on the default branch" {
  gh_init octo/app "TEST_CMD=true
EGRESS_HOSTS=registry.example.org"
  proj_add; sign_engineer; turn_seq
  gh_issue 7 "Add a hello file"
  tick_n 2
  grep -qF 'registry\.example\.org' "$IGOR_STATE_DIR/egress/filter"
}

@test "failing TEST_CMD reworks up to 3 rounds with the failure in the packet, then parks" {
  gh_init octo/app "TEST_CMD=echo BOOM-MARKER-123; false"
  proj_add; sign_engineer; turn_seq
  gh_issue 7 "Add a hello file"
  tick_n 6
  [ "$(item_stage 7)" = parked ]
  [ "$(turns_run)" -eq 3 ]
  grep -q 'BOOM-MARKER-123' "$SEEN/packet.2"
  grep -q 'BOOM-MARKER-123' "$SEEN/packet.3"
  gh_comments 7 | grep -qi 'reconsider the approach'
  [ "$(db_query 'SELECT rounds FROM items' | jq '.[0].rounds')" -eq 3 ]
}

@test "an item over its budget is parked before another turn" {
  gh_init octo/app "TEST_CMD=false"
  proj_add; sign_engineer; turn_seq
  export IGOR_ITEM_MAX_USD=0.01
  gh_issue 7 "Add a hello file"
  tick_n 4
  [ "$(item_stage 7)" = parked ]
  [ "$(turns_run)" -eq 1 ]
  gh_comments 7 | grep -qi 'budget'
}

@test "an engineer that reports blocked parks the item with its summary" {
  proj_add; sign_engineer; turn_seq
  jq -c 'if .type=="result" then .result="STATUS: blocked\nSUMMARY: needs a decision\n===BODY===\nstuck" else . end' \
    "$IGOR_ROOT/tests/fixtures/claude/turn-ok.jsonl" > "$SEQ/1.jsonl"
  gh_issue 7 "Add a hello file"
  tick_n 2
  [ "$(item_stage 7)" = parked ]
  gh_comments 7 | grep -q 'needs a decision'
}

# --- slice 3: the PR, approvals as Igor decisions, the pinned merge ---------------

to_you() { proj_add; sign_engineer; turn_seq; gh_issue 7 "Add a hello file"; tick_n 4; PR=$(db_query "SELECT pr FROM items WHERE issue=7" | jq -r '.[0].pr'); BR=$(db_query "SELECT branch FROM items WHERE issue=7" | jq -r '.[0].branch'); }
pr_merged() { jq -r --argjson n "$PR" '.[] | select(.number==$n) | .merged' "$FAKE_GH/pulls.json"; }

@test "a happy path reaches pr_open with one PR and one status comment, and a re-run creates no duplicates" {
  to_you
  [ "$(item_stage 7)" = you ]
  [ "$(gh_prs)" -eq 1 ]
  tick_n 2
  [ "$(gh_prs)" -eq 1 ]
  [ "$(gh_comment_count 7)" -eq 1 ]
  body=$(jq -r '.[0].body' "$FAKE_GH/pulls.json")
  [[ "$body" == *"octo/app#7"* && "$body" == *"added hello.txt"* && "$body" == *"Created hello.txt"* ]]
  [[ "$body" == *"1 file"* ]]
  [[ "$body" == *"Tests"* ]]
  [ "$(db_query "SELECT head_sha FROM items WHERE issue=7" | jq -r '.[0].head_sha')" = "$(gh_head "$BR")" ]
  [ "$(pr_merged)" = false ]
}

@test "the You stage is never skipped: without an approval nothing merges" {
  to_you
  tick_n 4
  [ "$(pr_merged)" = false ]
  [ "$(db_query 'SELECT count(*) AS n FROM approvals' | jq '.[0].n')" -eq 0 ]
}

@test "igor approve records a harness approval for the head SHA, posts the status and comment, and the next tick merges" {
  to_you
  head=$(gh_head "$BR")
  run cmd_approve "octo/app#$PR" <<<y
  [ "$status" -eq 0 ]
  [[ "$output" == *"pull/$PR"* ]]
  [ "$(db_query "SELECT channel FROM approvals WHERE sha='$head'" | jq -r '.[0].channel')" = harness ]
  gh_statuses "$head" | grep -qx 'igor/approval success'
  gh_comments "$PR" | grep -q "harness"
  [ "$(pr_merged)" = false ]
  spine_tick
  [ "$(pr_merged)" = true ]
  [ "$(item_stage 7)" = merged ]
  [ -n "$(db_query "SELECT detail FROM item_events WHERE kind='merge_sha'" | jq -r '.[0].detail')" ]
}

@test "igor approve declined records nothing" {
  to_you
  run cmd_approve "octo/app#$PR" <<<n
  [ "$(db_query 'SELECT count(*) AS n FROM approvals' | jq '.[0].n')" -eq 0 ]
}

@test "a push after a harness approval invalidates it" {
  to_you
  cmd_approve "octo/app#$PR" <<<y >/dev/null
  gh_remote_commit "$BR" extra.txt more "feat: sneaky push"
  spine_tick
  [ "$(pr_merged)" = false ]
  [ "$(item_stage 7)" = you ]
  new=$(gh_head "$BR")
  [ "$(db_query "SELECT count(*) AS n FROM approvals WHERE sha='$new'" | jq '.[0].n')" -eq 0 ]
}

@test "a GitHub approval on an older head does not merge" {
  to_you
  old=$(gh_head "$BR")
  gh_remote_commit "$BR" extra.txt more "feat: later push"
  gh_review "$PR" APPROVED "$old"
  tick_n 2
  [ "$(pr_merged)" = false ]
}

@test "the igor/approval status alone is not an approval" {
  to_you
  head=$(gh_head "$BR")
  mkdir -p "$FAKE_GH/statuses"; echo '[{"context":"igor/approval","state":"success","description":"forged"}]' > "$FAKE_GH/statuses/$head.json"
  tick_n 2
  [ "$(pr_merged)" = false ]
}

@test "an operator APPROVED review on the head records a github approval and merges" {
  to_you
  head=$(gh_head "$BR")
  gh_review "$PR" APPROVED "$head"
  spine_tick
  [ "$(db_query "SELECT channel FROM approvals WHERE sha='$head'" | jq -r '.[0].channel')" = github ]
  gh_statuses "$head" | grep -qx 'igor/approval success'
  gh_comments "$PR" | grep -q "github"
  [ "$(pr_merged)" = true ]
}

@test "changes requested sends the operator's feedback into the next packet and re-pushes the same PR" {
  to_you
  gh_review "$PR" CHANGES_REQUESTED "" "Please rename the greeting."
  gh_inline "$PR" hello.txt "" "Inline: use a capital H."
  spine_tick
  [ "$(item_stage 7)" = shaped ]
  [ "$(db_query 'SELECT rounds FROM items' | jq '.[0].rounds')" -eq 1 ]
  old=$(gh_head "$BR")
  tick_n 2
  grep -q 'Please rename the greeting' "$SEEN/packet.2"
  grep -q 'use a capital H' "$SEEN/packet.2"
  [ "$(gh_head "$BR")" != "$old" ]
  [ "$(gh_prs)" -eq 1 ]
  [ "$(item_stage 7)" = pr_open ] || [ "$(item_stage 7)" = you ]
  # the same stale feedback does not send the item around again
  tick_n 3
  [ "$(turns_run)" -eq 2 ]
  [ "$(item_stage 7)" = you ]
}

# --- slice 4: deployed, verified, done -----------------------------------------------

# deploy_cfg -- DEPLOY_CMD pulls the remote main into $LIVE; LIVE_SHA_CMD reads it.
deploy_cfg() {
  LIVE="$BATS_TEST_TMPDIR/live"
  gh_init octo/app "TEST_CMD=test -f hello.txt
DEPLOY_CMD=git -C $LIVE fetch -q origin main && git -C $LIVE reset -q --hard FETCH_HEAD
LIVE_SHA_CMD=git -C $LIVE rev-parse HEAD
VERIFY_CMD=${1:-test -f hello.txt}"
  git clone -q "$FAKE_GH_REMOTE" "$LIVE"
}
to_merged() { to_you; cmd_approve "octo/app#$PR" <<<y >/dev/null; spine_tick; }
merge_sha() { db_query "SELECT detail FROM item_events WHERE kind='merge_sha'" | jq -r '.[0].detail'; }

@test "merged deploys, verifies in a sandbox at the merge sha, and closes the issue" {
  deploy_cfg
  to_merged
  [ "$(item_stage 7)" = merged ]
  spine_tick
  [ "$(item_stage 7)" = deployed ]
  [ "$(git -C "$LIVE" rev-parse HEAD)" = "$(merge_sha)" ]
  spine_tick
  [ "$(item_stage 7)" = verified ]
  spine_tick
  [ "$(item_stage 7)" = done ]
  jq -e '.[] | select(.number==7) | .state=="closed"' "$FAKE_GH/issues.json" >/dev/null
  gh_comments 7 | grep -q '"stage":"done"'
  [ "$(gh_comment_count 7)" -eq 1 ]
}

@test "deployed requires LIVE_SHA to equal the merge sha" {
  deploy_cfg
  gh_init octo/app "TEST_CMD=test -f hello.txt
DEPLOY_CMD=true
LIVE_SHA_CMD=echo 0000000000000000000000000000000000000000
VERIFY_CMD=true"
  to_merged
  spine_tick
  [ "$(item_stage 7)" = merged ]
  [ "$(db_query "SELECT count(*) AS n FROM item_events WHERE kind='deploy_mismatch'" | jq '.[0].n')" -eq 1 ]
  tick_n 2
  [ "$(item_stage 7)" = parked ]
}

@test "a failing VERIFY_CMD parks the item and leaves the issue open" {
  deploy_cfg "test -f nope.txt"
  to_merged
  spine_tick
  [ "$(item_stage 7)" = deployed ]
  spine_tick
  [ "$(item_stage 7)" = parked ]
  jq -e '.[] | select(.number==7) | .state=="open"' "$FAKE_GH/issues.json" >/dev/null
}

# --- slice 5: conflicts resolve themselves --------------------------------------------

@test "a PR made conflicting by another merge is auto-merged with main and re-tested" {
  MARK="$BATS_TEST_TMPDIR/tests-ran"
  gh_init octo/app "TEST_CMD=test -f hello.txt && echo ran >> $MARK"
  to_you
  cmd_approve "octo/app#$PR" <<<y >/dev/null
  old=$(gh_head "$BR")
  gh_remote_commit main other.txt "unrelated" "docs: unrelated"
  turns_before=$(turns_run); ran_before=$(wc -l < "$MARK")
  FAKE_GH_FORCE_UNMERGEABLE=1 spine_tick
  new=$(gh_head "$BR")
  [ "$new" != "$old" ]
  [ "$(git -C "$FAKE_GH_REMOTE" rev-list --parents -n1 "$new" | wc -w)" -eq 3 ]
  git -C "$FAKE_GH_REMOTE" merge-base --is-ancestor main "$new"
  [ "$(turns_run)" -eq "$turns_before" ]
  [ "$(wc -l < "$MARK")" -gt "$ran_before" ]
  [ "$(pr_merged)" = false ]
  [ "$(db_query "SELECT head_sha FROM items WHERE issue=7" | jq -r '.[0].head_sha')" = "$new" ]
  [ "$(db_query "SELECT count(*) AS n FROM approvals WHERE sha='$new'" | jq '.[0].n')" -eq 0 ]
  gh_comments "$PR" | grep -qi 'clean merge'
  # and it needs a fresh approval before anything merges
  tick_n 2
  [ "$(pr_merged)" = false ]
}

@test "a textual conflict runs a resolution turn and re-requests approval with the resolution diff" {
  to_you
  cmd_approve "octo/app#$PR" <<<y >/dev/null
  old=$(gh_head "$BR")
  gh_remote_commit main hello.txt "main side" "feat: main wrote hello"
  [ "$(_gh_mergeable "$BR")" = false ]
  spine_tick
  new=$(gh_head "$BR")
  [ "$new" != "$old" ]
  parents=$(git -C "$FAKE_GH_REMOTE" rev-list --parents -n1 "$new")
  [[ "$parents" == *"$old"* && "$parents" == *"$(gh_head main)"* ]]
  [ "$(turns_run)" -eq 2 ]
  grep -q 'hello.txt' "$SEEN/packet.2"
  grep -q 'Add a hello file' "$SEEN/packet.2"
  c=$(gh_comments "$PR")
  [[ "$c" == *"Resolution diff"* && "$c" == *"++hi 2"* ]]
  [ "$(item_stage 7)" = you ]
  [ "$(db_query "SELECT count(*) AS n FROM approvals WHERE sha='$new'" | jq '.[0].n')" -eq 0 ]
  [ "$(pr_merged)" = false ]
}

@test "two failed resolutions park the item" {
  to_you
  old=$(gh_head "$BR")
  gh_remote_commit main hello.txt "main side" "feat: main wrote hello"
  export FAKE_PODMAN_TURN_COMMIT_FROM=99
  spine_tick
  [ "$(item_stage 7)" = you ]
  spine_tick
  [ "$(item_stage 7)" = parked ]
  [ "$(gh_head "$BR")" = "$old" ]
  gh_comments 7 | grep -qi 'conflict'
}

# --- slice 6: reconciliation --------------------------------------------------------------

item_field() { db_query "SELECT $2 FROM items WHERE issue=$1" | jq -r ".[0].$2 // empty"; }

@test "reconcile adopts an open PR at you, a merged-unverified one at deployed, and a bare issue at shaped" {
  gh_issue 7 "Has an open PR"; gh_issue 8 "Was merged"; gh_issue 9 "Bare"
  p7=$(gh_pr_add "igor/7-open" "Ticket: octo/app#7" "$FAKE_GH_BOT")
  p8=$(gh_pr_add "igor/8-merged" "Fixes #8")
  gh_pr_merge "$p8"
  run cmd_project add octo/app --yes
  [ "$status" -eq 0 ]
  [ "$(item_stage 7)" = you ]
  [ "$(item_field 7 pr)" = "$p7" ]
  [ "$(item_field 7 origin)" = adopted ]
  [ "$(item_stage 8)" = deployed ]
  [ "$(item_stage 9)" = shaped ]
  [ "$(db_query "SELECT detail FROM item_events WHERE kind='merge_sha'" | jq -r '.[0].detail')" = "$(jq -r --argjson n "$p8" '.[]|select(.number==$n)|.merge_commit_sha' "$FAKE_GH/pulls.json")" ]
  # the issue timeline came in as GitHub-sourced events
  [ "$(db_query "SELECT count(*) AS n FROM item_events WHERE source='github'" | jq '.[0].n')" -ge 3 ]
}

@test "a state marker in a comment not authored by the App is ignored" {
  gh_issue 7 "Forged marker"; gh_issue 8 "Real marker"
  gh_human_comment 7 '<!-- igor:status --> <!-- igor:state {"stage":"verified","branch":"","head_sha":"","pr":null} -->' mallory
  gh_human_comment 8 '<!-- igor:status --> <!-- igor:state {"stage":"parked","branch":"","head_sha":"","pr":null} -->' "$FAKE_GH_BOT"
  cmd_project add octo/app --yes >/dev/null 2>&1
  [ "$(item_stage 7)" = shaped ]
  [ "$(item_stage 8)" = parked ]
}

@test "reconcile shows what it will adopt and a no adopts nothing" {
  gh_issue 7 "Bare"
  run cmd_project add octo/app <<<n
  [[ "$output" == *"octo/app#7"* && "$output" == *shaped* ]]
  [ "$(db_query 'SELECT count(*) AS n FROM items' | jq '.[0].n')" -eq 0 ]
  run cmd_project reconcile octo/app --yes
  [ "$(item_stage 7)" = shaped ]
}

@test "a human-authored PR is adopted and its commits are never rewritten" {
  sign_engineer
  gh_issue 7 "Human work"
  p=$(gh_pr_add "feat/human" "Ticket #7" someone)
  head=$(gh_head feat/human)
  cmd_project add octo/app --yes >/dev/null 2>&1
  [ "$(item_stage 7)" = you ]
  gh_review "$p" CHANGES_REQUESTED "" "please tweak"
  tick_n 3
  [ "$(gh_head feat/human)" = "$head" ]
  [ "$(turns_run)" -eq 0 ]
}

# --- slice 7: self-deploy rollback, healthchecks, units ------------------------------------

# rollback_wrap -- an `igor` stand-in that runs the report command against the fake forge.
rollback_wrap() {
  cat > "$BATS_TEST_TMPDIR/igor-wrap" <<WRAP
#!/usr/bin/env bash
set -euo pipefail
export IGOR_ROOT="$IGOR_ROOT"
for f in "$IGOR_ROOT"/lib/*.sh; do source "\$f"; done
source "$IGOR_ROOT/tests/fakes/github.bash"
igor_load_config
"cmd_\${1//-/_}"
WRAP
  chmod +x "$BATS_TEST_TMPDIR/igor-wrap"
  export IGOR_BIN="$BATS_TEST_TMPDIR/igor-wrap"
}
bad_project() { db_exec "INSERT INTO projects(repo,onboarded_at,default_branch) VALUES ('octo/gone','now','main')"; }

self_deploy() {
  deploy_cfg
  export IGOR_SELF_REPO=octo/app IGOR_DEPLOY_CHECKOUT="$LIVE"
  LAST_GOOD=$(git -C "$LIVE" rev-parse HEAD)
  to_merged
  spine_tick   # deploys
  [ "$(item_stage 7)" = deployed ]
  rollback_wrap
}

@test "a failed tick after a self-deploy rolls the checkout back to last_good and parks the issue" {
  self_deploy
  bad_project
  run spine_tick
  [ "$status" -ne 0 ]
  [ "$(git -C "$LIVE" rev-parse HEAD)" != "$LAST_GOOD" ]
  run "$IGOR_ROOT/contrib/igor-rollback"
  [ "$status" -eq 0 ]
  [ "$(git -C "$LIVE" rev-parse HEAD)" = "$LAST_GOOD" ]
  [ "$(item_stage 7)" = parked ]
  [ "$(db_query "SELECT count(*) AS n FROM item_events WHERE kind='rollback'" | jq '.[0].n')" -eq 1 ]
  gh_comments "$PR" | grep -qi 'rolled back'
  # a second failure does not roll back again
  run "$IGOR_ROOT/contrib/igor-rollback"
  [ "$(db_query "SELECT count(*) AS n FROM item_events WHERE kind='rollback'" | jq '.[0].n')" -eq 1 ]
}

@test "a failed tick unrelated to a recent deploy does not roll back" {
  self_deploy
  now=$(git -C "$LIVE" rev-parse HEAD)
  jq '.ticks_since = 99' "$IGOR_STATE_DIR/self-deploy.json" > "$BATS_TEST_TMPDIR/sd" && mv "$BATS_TEST_TMPDIR/sd" "$IGOR_STATE_DIR/self-deploy.json"
  run "$IGOR_ROOT/contrib/igor-rollback"
  [ "$status" -eq 0 ]
  [ "$(git -C "$LIVE" rev-parse HEAD)" = "$now" ]
  [ "$(item_stage 7)" = deployed ]
}

@test "with no self-deploy on record, the rollback does nothing" {
  run "$IGOR_ROOT/contrib/igor-rollback"
  [ "$status" -eq 0 ]
}

@test "success pings the healthcheck URL and failure pings /fail" {
  printf 'https://hc.example.org/ping/abc-123\n' > "$BATS_TEST_TMPDIR/hc"
  export IGOR_HEALTHCHECK_URL_FILE="$BATS_TEST_TMPDIR/hc"
  export FAKE_CURL_LOG="$BATS_TEST_TMPDIR/curl.log" FAKE_CURL_DIR="$BATS_TEST_TMPDIR" FAKE_CURL_SEQ="200:hc"
  echo ok > "$BATS_TEST_TMPDIR/hc.body"; : > "$BATS_TEST_TMPDIR/hc.body"
  cp "$BATS_TEST_TMPDIR/hc.body" "$BATS_TEST_TMPDIR/hcbody"; FAKE_CURL_SEQ="200:hcbody"
  cmd_tick
  grep -q 'url = "https://hc.example.org/ping/abc-123"' "$FAKE_CURL_LOG.stdin"
  ! grep -q 'abc-123' "$FAKE_CURL_LOG"   # never on argv
  : > "$FAKE_CURL_LOG.stdin"
  bad_project
  run cmd_tick
  [ "$status" -ne 0 ]
  grep -q 'url = "https://hc.example.org/ping/abc-123/fail"' "$FAKE_CURL_LOG.stdin"
}

@test "a tick that finds the lock held pings nothing" {
  printf 'https://hc.example.org/ping/abc-123\n' > "$BATS_TEST_TMPDIR/hc"
  export IGOR_HEALTHCHECK_URL_FILE="$BATS_TEST_TMPDIR/hc" FAKE_CURL_LOG="$BATS_TEST_TMPDIR/curl.log" FAKE_CURL_DIR="$BATS_TEST_TMPDIR" FAKE_CURL_SEQ="200:hc"
  : > "$BATS_TEST_TMPDIR/hc"
  ( spine_lock_try && sleep 4 ) 3>&- &
  holder=$!
  sleep 1
  run cmd_tick
  kill "$holder" 2>/dev/null || true
  [ "$status" -eq 0 ]
  [ ! -e "$FAKE_CURL_LOG.stdin" ]
}

@test "the systemd units run the tick, roll back on failure, and the rollback lives outside the repo" {
  u="$IGOR_ROOT/contrib/systemd"
  grep -q '^OnFailure=igor-rollback.service' "$u/igor-tick.service"
  grep -q 'igor tick' "$u/igor-tick.service"
  grep -q '\.local/bin/igor-rollback' "$u/igor-rollback.service"
  grep -q 'igor-tick.service' "$u/igor-tick.timer"
  run cmd_setup
  [ "$status" -eq 0 ]
  [ -x "$HOME/.local/bin/igor-rollback" ]
  [ -f "$HOME/.config/systemd/user/igor-tick.service" ]
}
