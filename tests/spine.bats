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
  fake_pinned_claude 2.1.326
  printf 'sk-oauth-SECRETVALUE\n' > "$BATS_TEST_TMPDIR/tok"; export IGOR_CLAUDE_TOKEN_FILE="$BATS_TEST_TMPDIR/tok"
  export FAKE_PODMAN_LOG="$BATS_TEST_TMPDIR/podman.log"
  export FAKE_PODMAN_TURN_SCRIPT="$IGOR_ROOT/tests/fakes/turn-script.sh"
  export FAKE_PODMAN_GRADE_EXEC=1
  export FAKE_PODMAN_TURN_EVENTS="$IGOR_ROOT/tests/fixtures/claude/turn-ok.jsonl" FAKE_PODMAN_TURN_COMMIT=1
  export IGOR_ENGINEER=anthropic:claude-sonnet-5-5:medium
  export IGOR_SELF_REPO=octo/igor-self   # not octo/app: tests that self-deploy set it themselves
  gh_init octo/app
}

sign_engineer() { # [BURST] -- sign off the engineer config (the run's burst, when given)
  local dir="$IGOR_ROOT/evals/engineer" h b="${1:-NULL}"
  h=$(eval_prompt_hash "$dir")
  db_exec "INSERT INTO eval_runs(suite,prompt_hash,adapter,model,effort,split,repeats,started_at,burst)
      VALUES ('engineer','$h','anthropic','claude-sonnet-5-5','medium','test',1,'now',$b);
    INSERT INTO prompt_versions(suite,hash,path,state,signed_off_at,created_at)
      VALUES ('engineer','$h','$dir','apprentice','now','now');
    INSERT INTO prompt_signoffs(suite,hash,adapter,model,effort,run_id,signed_off_at)
      VALUES ('engineer','$h','anthropic','claude-sonnet-5-5','medium',(SELECT max(id) FROM eval_runs),'now')"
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
  export IGOR_SELF_REPO=octo/app   # the deploy checkout is this project's own checkout
  LIVE="$BATS_TEST_TMPDIR/live"; command rm -rf "$LIVE"
  gh_init octo/app "TEST_CMD=test -f hello.txt
DEPLOY_CMD=git -C \"\$IGOR_DEPLOY_CHECKOUT\" fetch -q origin && git -C \"\$IGOR_DEPLOY_CHECKOUT\" merge -q --ff-only \"\$IGOR_MERGE_SHA\"
LIVE_SHA_CMD=git -C \"\$IGOR_DEPLOY_CHECKOUT\" rev-parse HEAD
VERIFY_CMD=${1:-test -f hello.txt}"
  git clone -q "$FAKE_GH_REMOTE" "$LIVE"
  export IGOR_DEPLOY_CHECKOUT="$LIVE"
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
LIVE_SHA_CMD=git -C $LIVE rev-parse HEAD
VERIFY_CMD=true"
  command rm -rf "$LIVE"; git clone -q "$FAKE_GH_REMOTE" "$LIVE"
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
  cmd_project add octo/app --yes --include-others >/dev/null 2>&1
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
# hard_fail -- a genuine internal failure (not a forge error): the sandbox token is gone while an item needs a turn.
hard_fail() { gh_issue 8 "Second"; spine_tick; export IGOR_CLAUDE_TOKEN_FILE=/nonexistent; }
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
  hard_fail
  run spine_tick
  [ "$status" -eq 1 ]
  [ "$(git -C "$LIVE" rev-parse HEAD)" != "$LAST_GOOD" ]
  run "$IGOR_ROOT/contrib/igor-rollback"
  [ "$status" -eq 0 ]
  [ "$(git -C "$LIVE" rev-parse HEAD)" = "$LAST_GOOD" ]
  [ "$(item_stage 7)" = parked ]
  [ "$(db_query "SELECT count(*) AS n FROM item_events WHERE kind='rollback'" | jq '.[0].n')" -eq 1 ]
  gh_comments "$PR" | grep -qi 'rolled the deploy checkout back'
  gh_comments "$PR" | grep -qi 'still on main'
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


# --- review fixes: deploy pinning, last_good, config trust ------------------------------------

@test "a later unapproved merge on main is not deployed: the deploy is pinned to the merge sha" {
  deploy_cfg
  to_merged
  m=$(merge_sha)
  gh_remote_commit main sneaky.txt "unreviewed" "feat: not reviewed"
  tick_n 2
  [ "$(item_stage 7)" = verified ] || [ "$(item_stage 7)" = deployed ]
  [ "$(git -C "$LIVE" rev-parse HEAD)" = "$m" ]
  [ ! -e "$LIVE/sneaky.txt" ]
}

@test "a merge sha that is not a fast-forward of the live checkout is refused and parks the item" {
  deploy_cfg
  to_merged
  git -C "$LIVE" -c user.name=t -c user.email=t@e.c commit -q --allow-empty -m "local drift"
  spine_tick
  [ "$(item_stage 7)" = parked ]
  gh_comments 7 | grep -qi 'fast-forward'
}

@test "last_good is recorded once and never when the checkout is already past the pre-merge commit" {
  deploy_cfg
  export IGOR_SELF_REPO=octo/app
  pre=$(git -C "$LIVE" rev-parse HEAD)
  to_merged
  spine_tick
  [ "$(db_query "SELECT count(*) AS n FROM item_events WHERE kind='last_good'" | jq '.[0].n')" -eq 1 ]
  [ "$(jq -r .last_good_sha "$IGOR_STATE_DIR/self-deploy.json")" = "$pre" ]
  # a re-run of the merged stage (as after an early return) must not record the new head as good
  db_exec "UPDATE items SET stage='merged'"
  spine_tick
  [ "$(db_query "SELECT count(*) AS n FROM item_events WHERE kind='last_good'" | jq '.[0].n')" -eq 1 ]
  [ "$(jq -r .last_good_sha "$IGOR_STATE_DIR/self-deploy.json")" = "$pre" ]
}

@test "a PR that rewrites DEPLOY_CMD does not get its DEPLOY_CMD run, and the PR says it touches .igor/config" {
  deploy_cfg
  MARK="$BATS_TEST_TMPDIR/pwned"
  evil="$BATS_TEST_TMPDIR/evil"; mkdir -p "$evil/.igor"
  printf 'TEST_CMD=true\nDEPLOY_CMD=touch %s\nLIVE_SHA_CMD=true\nVERIFY_CMD=true\n' "$MARK" > "$evil/.igor/config"
  export FAKE_PODMAN_TURN_ADD_DIR="$evil"
  to_you
  jq -r '.[0].body' "$FAKE_GH/pulls.json" | grep -q 'changes `.igor/config`'
  cmd_approve "octo/app#$PR" <<<y >/dev/null
  spine_tick
  tick_n 2
  [ ! -e "$MARK" ]
  [ "$(git -C "$LIVE" rev-parse HEAD)" = "$(merge_sha)" ]
}

@test "config from one repo does not leak into the next load" {
  proj_add
  m="$IGOR_STATE_DIR/mirrors/octo__app.git"
  a=$(git -C "$m" rev-parse refs/remotes/origin/main)
  gh_remote_commit main .igor/config "TEST_CMD=true" "chore: slim config"
  git_mirror octo/app >/dev/null
  b=$(git -C "$m" rev-parse refs/remotes/origin/main)
  _sp_cfg_load "$m" "$a"
  [ -n "$SP_DEPLOY_CMD" ]
  _sp_cfg_load "$m" "$b"
  [ -z "$SP_DEPLOY_CMD" ] && [ -z "$SP_VERIFY_CMD" ] && [ "$SP_TEST_CMD" = true ]
}

@test "a merged item whose pre-merge config cannot load is parked, not run" {
  deploy_cfg
  to_merged
  db_exec "INSERT INTO item_events(item_id,kind,detail) VALUES (1,'merge_sha','0123456789012345678901234567890123456789')"
  spine_tick
  [ "$(item_stage 7)" = parked ]
}

# --- review fixes: rollback recovery ---------------------------------------------------------

@test "while a rollback is unacknowledged, no further self-deploy runs; rollback-ack lifts it" {
  deploy_cfg
  export IGOR_SELF_REPO=octo/app
  to_merged
  mkdir -p "$IGOR_STATE_DIR"
  echo '{"repo":"octo/app","item":99,"issue":1,"pr":null,"last_good_sha":"x","checkout":"/x","ticks_since":9,"rolled_back":true}' > "$IGOR_STATE_DIR/self-deploy.json"
  spine_tick
  [ "$(item_stage 7)" = merged ]
  gh_comments 7 | grep -qi 'rollback'
  cmd_rollback_ack
  spine_tick
  [ "$(item_stage 7)" = deployed ]
}

@test "unpark resumes at the parked stage and refuses to send a merged item back to shaped" {
  deploy_cfg
  to_merged
  id=$(db_query "SELECT id FROM items" | jq -r '.[0].id')
  _sp_park "$id" "test park"
  [ "$(item_stage 7)" = parked ]
  cmd_unpark octo/app#7
  [ "$(item_stage 7)" = merged ]
  _sp_park "$id" "again"
  db_exec "INSERT INTO item_events(item_id,kind,detail) VALUES ($id,'parked_from','shaped')"
  run cmd_unpark octo/app#7
  [ "$status" -ne 0 ]
  [ "$(item_stage 7)" = parked ]
}

# --- review fixes: what trips the rollback ---------------------------------------------------

@test "the self-deploy record is written only after DEPLOY_CMD succeeds" {
  deploy_cfg
  gh_init octo/app "TEST_CMD=test -f hello.txt
DEPLOY_CMD=false
LIVE_SHA_CMD=git -C $LIVE rev-parse HEAD
VERIFY_CMD=true"
  command rm -rf "$LIVE"; git clone -q "$FAKE_GH_REMOTE" "$LIVE"
  export IGOR_SELF_REPO=octo/app
  to_merged
  spine_tick
  [ ! -e "$IGOR_STATE_DIR/self-deploy.json" ]
}

@test "a forge failure exits the tick with 69, which the unit treats as success" {
  bad_project
  run spine_tick
  [ "$status" -eq 69 ]
  grep -q '^SuccessExitStatus=69' "$IGOR_ROOT/contrib/systemd/igor-tick.service"
}

@test "a failing VERIFY_CMD on the self repo fails the tick so the rollback runs" {
  deploy_cfg "test -f nope.txt"
  export IGOR_SELF_REPO=octo/app
  to_merged
  spine_tick
  run spine_tick
  [ "$status" -eq 1 ]
  [ "$(item_stage 7)" = parked ]
}

# --- review fixes: locks, timeouts, big bodies, adoption ---------------------------------------

@test "approve refuses while a tick holds the lock" {
  to_you
  ( spine_lock_try && sleep 6 ) 3>&- &
  holder=$!
  sleep 1
  IGOR_LOCK_WAIT_S=1 run cmd_approve "octo/app#$PR" <<<y
  [ "$status" -ne 0 ]
  [ "$(db_query 'SELECT count(*) AS n FROM approvals' | jq '.[0].n')" -eq 0 ]
  kill "$holder" 2>/dev/null || true
  wait "$holder" 2>/dev/null || true
  run cmd_approve "octo/app#$PR" <<<y
  [ "$status" -eq 0 ]
}

@test "a child started during a tick does not keep the lock after the tick exits" {
  command -v flock >/dev/null || skip "needs flock (Linux)"
  deploy_cfg
  gh_init octo/app "TEST_CMD=test -f hello.txt
DEPLOY_CMD=nohup sleep 30 >/dev/null 2>&1 &
LIVE_SHA_CMD=git -C $LIVE rev-parse HEAD
VERIFY_CMD=true"
  command rm -rf "$LIVE"; git clone -q "$FAKE_GH_REMOTE" "$LIVE"
  to_merged
  spine_tick || true
  flock -n "$IGOR_STATE_DIR/tick.lock" true
}

@test "the rollback script and the tick unit give a hung tick a timeout" {
  grep -q '^TimeoutStartSec=' "$IGOR_ROOT/contrib/systemd/igor-tick.service"
  grep -q 'IGOR_LOCK_HELD' "$IGOR_ROOT/contrib/igor-rollback"
}

@test "a 200KB issue body is claimed without error and stored capped" {
  proj_add; sign_engineer
  gh_issue 7 "Huge"
  jq --arg b "$(head -c 200000 /dev/zero | tr '\0' x)" 'map(.body = "## Outcomes\n- x\n\n## Acceptance\n- y\n" + $b)' "$FAKE_GH/issues.json" > "$BATS_TEST_TMPDIR/i.json"
  mv "$BATS_TEST_TMPDIR/i.json" "$FAKE_GH/issues.json"
  spine_tick
  [ "$(item_stage 7)" = shaped ]
  [ "$(_sp_ev_last 1 ticket | jq -r .body | wc -c)" -lt 40000 ]
  _sp_ev_last 1 ticket | jq -r .body | grep -q truncated
}

@test "reconcile skips PRs from authors other than the operator and the App unless asked, and lists number and author" {
  gh_issue 7 "Someone else's"
  p=$(gh_pr_add "feat/theirs" "Ticket #7" mallory)
  run cmd_project add octo/app --yes
  [[ "$output" == *"#$p"* && "$output" == *mallory* && "$output" == *skip* ]]
  [ "$(db_query 'SELECT count(*) AS n FROM items' | jq '.[0].n')" -eq 0 ]
  run cmd_project reconcile octo/app --yes --include-others
  [ "$(item_stage 7)" = you ]
}

# --- re-review fixes ---------------------------------------------------------------------------

@test "a forge error inside the rollback window exits 1 (so the rollback fires); outside it, 69" {
  self_deploy
  bad_project
  run cmd_tick
  [ "$status" -eq 1 ]
  jq '.ticks_since = 99' "$IGOR_STATE_DIR/self-deploy.json" > "$BATS_TEST_TMPDIR/sd" && mv "$BATS_TEST_TMPDIR/sd" "$IGOR_STATE_DIR/self-deploy.json"
  run cmd_tick
  [ "$status" -eq 69 ]
}

@test "git runs with autoDetach off and without the tick lock's file descriptor" {
  real=$(command -v git)
  mkdir -p "$BATS_TEST_TMPDIR/fakebin"
  cat > "$BATS_TEST_TMPDIR/fakebin/git" <<WRAP
#!/usr/bin/env bash
{ echo "ARGS: \$*"; if { true >&9; } 2>/dev/null; then echo FD9-OPEN; else echo FD9-CLOSED; fi; } >> "$BATS_TEST_TMPDIR/git.log"
exec "$real" "\$@"
WRAP
  chmod +x "$BATS_TEST_TMPDIR/fakebin/git"
  exec 9>"$BATS_TEST_TMPDIR/some.lock"
  PATH="$BATS_TEST_TMPDIR/fakebin:$PATH" _git --version >/dev/null
  PATH="$BATS_TEST_TMPDIR/fakebin:$PATH" _git_net --version >/dev/null
  exec 9>&-
  grep -q 'gc.autoDetach=false' "$BATS_TEST_TMPDIR/git.log"
  ! grep -q FD9-OPEN "$BATS_TEST_TMPDIR/git.log"
  grep -q FD9-CLOSED "$BATS_TEST_TMPDIR/git.log"
}

@test "a forge blip while publishing an approval is a network error (69), not a hard failure" {
  to_you
  head=$(gh_head "$BR")
  db_exec "INSERT INTO approvals(item_id,sha,channel) VALUES (1,'$head','harness')"
  forge_check() { return 1; }
  run spine_tick
  [ "$status" -eq 69 ]
}

@test "parking is idempotent: a rolled-back item can still be unparked at its real stage" {
  deploy_cfg
  to_merged
  id=$(db_query "SELECT id FROM items" | jq -r '.[0].id')
  spine_tick
  [ "$(item_stage 7)" = deployed ]
  _sp_park "$id" "verification failed"
  _sp_park "$id" "rolled back"
  [ "$(_sp_ev_last "$id" parked_from)" = deployed ]
  cmd_unpark octo/app#7
  [ "$(item_stage 7)" = deployed ]
}


# --- final review: revocable approvals ---------------------------------------------------------

@test "an operator CHANGES_REQUESTED on the approved head revokes a harness approval: no merge, feedback reworks" {
  to_you
  head=$(gh_head "$BR")
  cmd_approve "octo/app#$PR" <<<y >/dev/null
  gh_review "$PR" CHANGES_REQUESTED "$head" "Wait, rename the greeting."
  spine_tick
  [ "$(pr_merged)" = false ]
  [ "$(item_stage 7)" = shaped ]
  tick_n 2
  grep -q 'Wait, rename the greeting' "$SEEN/packet.2"
  [ "$(pr_merged)" = false ]
}

@test "a CHANGES_REQUESTED review on an older head does not revoke an approval of the current head" {
  to_you
  head=$(gh_head "$BR")
  gh_review "$PR" CHANGES_REQUESTED "0123456789012345678901234567890123456789" "old"
  cmd_approve "octo/app#$PR" <<<y >/dev/null
  spine_tick
  [ "$(pr_merged)" = true ]
}

@test "approving again after a CHANGES_REQUESTED on the same head restores the approval" {
  to_you
  head=$(gh_head "$BR")
  cmd_approve "octo/app#$PR" <<<y >/dev/null
  gh_review "$PR" CHANGES_REQUESTED "$head" "hold on"
  # the operator changed their mind before Igor's tick: a fresh harness approval of the same head
  _sp_approve "octo/app#$PR" --yes
  spine_tick
  [ "$(pr_merged)" = true ]
}

# --- final review: self repo, rollback never silently off --------------------------------------

self_origin_root() { # URL -- a throwaway checkout whose origin is URL (empty: no origin)
  command rm -rf "$BATS_TEST_TMPDIR/fakeroot"; git init -q "$BATS_TEST_TMPDIR/fakeroot"
  [ -z "$1" ] || git -C "$BATS_TEST_TMPDIR/fakeroot" remote add origin "$1"
  printf '%s\n' "$BATS_TEST_TMPDIR/fakeroot"
}

@test "with IGOR_SELF_REPO unset it is derived from the checkout's origin, so the rollback record is armed" {
  deploy_cfg
  unset IGOR_SELF_REPO
  to_merged
  root=$(self_origin_root "git@github.com:octo/app.git")
  IGOR_ROOT="$root" spine_tick
  [ "$(item_stage 7)" = deployed ]
  jq -e '.repo=="octo/app"' "$IGOR_STATE_DIR/self-deploy.json"
}

@test "an https origin is derived too" {
  run _sp_derive_self_repo "https://github.com/octo/igor.git"
  [ "$output" = octo/igor ]
  run _sp_derive_self_repo "https://github.com/octo/igor"
  [ "$output" = octo/igor ]
  run _sp_derive_self_repo "ssh://git@github.com/octo/igor.git"
  [ "$output" = octo/igor ]
  run _sp_derive_self_repo "not a url"
  [ "$status" -ne 0 ]
}

@test "an underivable self repo with a DEPLOY_CMD that targets the deploy checkout parks instead of deploying" {
  deploy_cfg
  unset IGOR_SELF_REPO
  to_merged
  before=$(git -C "$LIVE" rev-parse HEAD)
  root=$(self_origin_root "")
  IGOR_ROOT="$root" spine_tick
  [ "$(item_stage 7)" = parked ]
  [ "$(git -C "$LIVE" rev-parse HEAD)" = "$before" ]
  gh_comments 7 | grep -q 'IGOR_SELF_REPO'
}

@test "an underivable self repo does not block a DEPLOY_CMD that does not touch the deploy checkout" {
  gh_init octo/app "TEST_CMD=test -f hello.txt
DEPLOY_CMD=true
VERIFY_CMD=true"
  unset IGOR_SELF_REPO
  to_merged
  root=$(self_origin_root "")
  IGOR_ROOT="$root" spine_tick
  [ "$(item_stage 7)" = deployed ]
}

@test "the README documents the new config keys" {
  for k in IGOR_SELF_REPO IGOR_DEPLOY_CHECKOUT IGOR_HEALTHCHECK_URL_FILE IGOR_ROLLBACK_WINDOW IGOR_TEST_TIMEOUT_S IGOR_LOCK_WAIT_S; do
    grep -q "$k" "$IGOR_ROOT/README.md" || { echo "README lacks $k"; return 1; }
  done
}

# --- final review: GitHub body limits ----------------------------------------------------------

big_result() { # BYTES -- the first turn's result carries a body this long
  head -c "$1" /dev/zero | tr '\0' x > "$BATS_TEST_TMPDIR/bigbody"
  jq -c --rawfile b "$BATS_TEST_TMPDIR/bigbody" \
    'if .type=="result" then .result = "STATUS: done\nSUMMARY: big handoff\n===BODY===\n" + $b else . end' \
    "$IGOR_ROOT/tests/fixtures/claude/turn-ok.jsonl" > "$SEQ/1.jsonl"
}

@test "a 1MB handoff yields a PR body of at most 60,000 characters with a truncation marker" {
  proj_add; sign_engineer; turn_seq
  big_result 900000
  gh_issue 7 "Add a hello file"
  tick_n 4
  [ "$(item_stage 7)" = you ]
  [ "$(jq -r '.[0].body | length' "$FAKE_GH/pulls.json")" -le 60000 ]
  jq -e '.[0].body | contains("truncated by Igor")' "$FAKE_GH/pulls.json"
  jq -e '.[0].body | contains("needs the operator")' "$FAKE_GH/pulls.json"
}

@test "GitHub rejecting the pull request with a 4xx parks the item instead of retrying as a network error" {
  proj_add; sign_engineer; turn_seq
  gh_issue 7 "Add a hello file"
  tick_n 2
  export FAKE_GH_REJECT_PR=1
  run spine_tick
  [ "$status" -eq 0 ]
  [ "$(item_stage 7)" = parked ]
  gh_comments 7 | grep -qi 'rejected'
}

# --- final review: production matches what the exam signs off -----------------------------------

@test "an engineer turn that ends turn_cap imports its bundle and resumes from its handoff, not as a failed round" {
  proj_add; sign_engineer; turn_seq
  cp "$IGOR_ROOT/tests/fixtures/claude/turn-maxturns.jsonl" "$SEQ/1.jsonl"
  cp "$IGOR_ROOT/tests/fixtures/claude/turn-ok.jsonl" "$SEQ/2.jsonl"
  gh_issue 7 "Add a hello file"
  tick_n 2
  [ "$(item_stage 7)" = shaped ]
  [ "$(item_field 7 rounds)" = 0 ]
  branch=$(item_field 7 branch)
  [ -n "$branch" ]
  m="$IGOR_STATE_DIR/mirrors/octo__app.git"
  [ "$(git -C "$m" show "refs/heads/$branch:hello.txt")" = "hi 1" ]
  tick_n 1
  grep -q 'Got as far as the parser' "$SEEN/packet.2"
  grep -q 'feat: hello' "$SEEN/log.2"            # the fresh clone holds the first burst's commit
  [ "$(item_stage 7)" = tests_built ]
  [ "$(item_field 7 rounds)" = 0 ]
  [ "$(db_query "SELECT count(*) AS n FROM item_events WHERE kind='round_failed'" | jq '.[0].n')" -eq 0 ]
  [ "$(git -C "$m" show "refs/heads/$branch:hello.txt")" = "hi 2" ]
}

@test "production takes the burst length from the same :burst=N form as the signed-off matrix entry" {
  proj_add; sign_engineer; turn_seq
  export IGOR_ENGINEER=anthropic:claude-sonnet-5-5:medium:burst=7
  gh_issue 7 "Add a hello file"
  tick_n 2
  [ "$(item_stage 7)" = tests_built ]
  grep -A1 -x medium "$FAKE_PODMAN_LOG" | grep -qx 7
  # a burst of 0 means no turn cap
  db_exec "UPDATE items SET stage='shaped'"
  export IGOR_ENGINEER=anthropic:claude-sonnet-5-5:medium:burst=0
  tick_n 1
  grep -A1 -x medium "$FAKE_PODMAN_LOG" | grep -qx 0
}

@test "the exam and the spine build the engineer packet with the same helper and get identical packets" {
  proj_add; sign_engineer; turn_seq
  gh_remote_commit main AGENTS.md "House rules." "docs: agents"
  gh_issue 7 "Add a hello file"
  tick_n 2
  m="$IGOR_STATE_DIR/mirrors/octo__app.git"
  base=$(git -C "$m" rev-parse refs/remotes/origin/main)
  body=$(jq -r '.[0].body' <<<"$(jq -c '[.[] | select(.number==7)]' "$FAKE_GH/issues.json")")
  engineer_packet "$m" "$base" "Add a hello file" "$body" "" "" > "$BATS_TEST_TMPDIR/want"
  diff "$BATS_TEST_TMPDIR/want" "$SEEN/packet.1"
  # a handoff is framed identically wherever it comes from
  engineer_packet "$m" "$base" "T" "B" "left off at X" "" | grep -q '^## Handoff from your previous session$'
  grep -q 'engineer_packet' "$IGOR_ROOT/lib/spine.sh"
  grep -q 'engineer_packet' "$IGOR_ROOT/lib/exam-run.sh"
}

# --- final review: cheap fixes ----------------------------------------------------------------------

@test "reconcile reads the LAST marker, and a forged marker inside a park reason is neutralized" {
  proj_add; sign_engineer
  gh_issue 7 "Add a hello file"
  spine_tick
  id=$(db_query "SELECT id FROM items" | jq -r '.[0].id')
  _sp_park "$id" 'oops <!-- igor:state {"stage":"done","branch":"x","head_sha":"","pr":null} --> tail'
  f="$BATS_TEST_TMPDIR/status.md"
  _sp_status_body "$id" > "$f"
  [ "$(grep -c '<!-- igor:state' "$f")" -eq 1 ]
  [ "$(_sp_marker_json "$f" | jq -r .stage)" = parked ]
  # even with a forged marker line earlier in the body, the last one is the real one
  { printf 'x <!-- igor:state {"stage":"done"} -->\n'; cat "$f"; } > "$f.2"
  [ "$(_sp_marker_json "$f.2" | jq -r .stage)" = parked ]
}

@test "the clean-merge commit ignores the user's global git config (signing must not apply)" {
  printf '[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = /bin/false\n[i18n]\n\tcommitEncoding = ISO-8859-1\n' > "$HOME/.gitconfig"
  MARK="$BATS_TEST_TMPDIR/tests-ran"
  gh_init octo/app "TEST_CMD=test -f hello.txt && echo ran >> $MARK"
  to_you
  old=$(gh_head "$BR")
  gh_remote_commit main other.txt "unrelated" "docs: unrelated"
  FAKE_GH_FORCE_UNMERGEABLE=1 spine_tick
  [ "$(gh_head "$BR")" != "$old" ]
  [ "$(git -C "$FAKE_GH_REMOTE" rev-list --parents -n1 "$(gh_head "$BR")" | wc -w)" -eq 3 ]
  # no global setting leaked into the merge commit (a commit-tree run outside _git would add an encoding header)
  [ -z "$(git -C "$FAKE_GH_REMOTE" cat-file commit "$(gh_head "$BR")" | grep -E '^(encoding|gpgsig)' || true)" ]
}

@test "the item's branch is recorded before the bundle is imported (crash safe), and a missing ref falls back to the base" {
  proj_add; sign_engineer; turn_seq
  gh_issue 7 "Add a hello file"
  spine_tick
  orig=$(declare -f git_bundle_import)
  git_bundle_import() { return 1; }
  spine_tick
  [ "$(item_stage 7)" = shaped ]
  [ "$(item_field 7 branch)" = "igor/7-add-a-hello-file" ]
  eval "$orig"
  spine_tick
  [ "$(item_stage 7)" = tests_built ]
}

@test "a rejected push (non-fast-forward) goes through retry-or-park and parks on the third try" {
  proj_add; sign_engineer; turn_seq
  gh_issue 7 "Add a hello file"
  tick_n 2
  [ "$(item_stage 7)" = tests_built ]
  gh_remote_commit "igor/7-add-a-hello-file" other.txt x "feat: someone else pushed"
  tick_n 2
  [ "$(item_stage 7)" = tests_built ]
  spine_tick
  [ "$(item_stage 7)" = parked ]
  [ "$(db_query "SELECT count(*) AS n FROM item_events WHERE kind='push_rejected'" | jq '.[0].n')" -eq 3 ]
}

@test "a refused merge goes through retry-or-park and parks on the third refusal" {
  to_you
  cmd_approve "octo/app#$PR" <<<y >/dev/null
  export FAKE_GH_MERGE_FAIL=1
  tick_n 2
  [ "$(item_stage 7)" = you ]
  spine_tick
  [ "$(item_stage 7)" = parked ]
  [ "$(pr_merged)" = false ]
  [ "$(db_query "SELECT count(*) AS n FROM item_events WHERE kind='merge_refused'" | jq '.[0].n')" -eq 3 ]
}

@test "the OAuth token in an engineer's handoff parks the item: nothing is pushed and nothing is posted" {
  proj_add; sign_engineer; turn_seq
  jq -c 'if .type=="result" then .result="STATUS: done\nSUMMARY: ok\n===BODY===\nthe token is sk-oauth-SECRETVALUE" else . end' \
    "$IGOR_ROOT/tests/fixtures/claude/turn-ok.jsonl" > "$SEQ/1.jsonl"
  gh_issue 7 "Add a hello file"
  tick_n 4
  [ "$(item_stage 7)" = parked ]
  [ "$(gh_prs)" -eq 0 ]
  [ -z "$(git -C "$FAKE_GH_REMOTE" for-each-ref refs/heads/igor)" ]
  [ -z "$(grep -rl 'SECRETVALUE' "$FAKE_GH" || true)" ]
  gh_comments 7 | grep -qi 'credential'
}

@test "the OAuth token in the agent's diff parks the item before any push" {
  proj_add; sign_engineer; turn_seq
  mkdir -p "$BATS_TEST_TMPDIR/leak"; echo 'key=sk-oauth-SECRETVALUE' > "$BATS_TEST_TMPDIR/leak/notes.txt"
  export FAKE_PODMAN_TURN_ADD_DIR="$BATS_TEST_TMPDIR/leak"
  gh_issue 7 "Add a hello file"
  tick_n 4
  [ "$(item_stage 7)" = parked ]
  [ -z "$(git -C "$FAKE_GH_REMOTE" for-each-ref refs/heads/igor)" ]
  [ -z "$(grep -rl 'SECRETVALUE' "$FAKE_GH" || true)" ]
}


# --- follow-up round: credential scan coverage, fail-closed, burst sign-off, rollback arming ----------

@test "the OAuth token in a commit message parks the item before any push" {
  proj_add; sign_engineer; turn_seq
  export FAKE_PODMAN_TURN_MSG="feat: hello sk-oauth-SECRETVALUE"
  gh_issue 7 "Add a hello file"
  tick_n 4
  [ "$(item_stage 7)" = parked ]
  [ -z "$(git -C "$FAKE_GH_REMOTE" for-each-ref refs/heads/igor)" ]
  [ -z "$(grep -rl 'SECRETVALUE' "$FAKE_GH" || true)" ]
}

@test "the OAuth token in a file with a NUL byte is caught (a binary diff is scanned as text)" {
  proj_add; sign_engineer; turn_seq
  mkdir -p "$BATS_TEST_TMPDIR/leak"; printf 'key=sk-oauth-SECRETVALUE\0tail\n' > "$BATS_TEST_TMPDIR/leak/blob.bin"
  export FAKE_PODMAN_TURN_ADD_DIR="$BATS_TEST_TMPDIR/leak"
  gh_issue 7 "Add a hello file"
  tick_n 4
  [ "$(item_stage 7)" = parked ]
  [ -z "$(git -C "$FAKE_GH_REMOTE" for-each-ref refs/heads/igor)" ]
}

@test "the credential scan fails closed: an unreadable token file or a grep error is a hit" {
  echo clean > "$BATS_TEST_TMPDIR/clean.txt"
  run _sp_secret_hit "$BATS_TEST_TMPDIR/clean.txt"
  [ "$status" -eq 1 ]
  IGOR_CLAUDE_TOKEN_FILE="$BATS_TEST_TMPDIR/no-such-token" run _sp_secret_hit "$BATS_TEST_TMPDIR/clean.txt"
  [ "$status" -eq 0 ]
  : > "$BATS_TEST_TMPDIR/empty-token"
  IGOR_CLAUDE_TOKEN_FILE="$BATS_TEST_TMPDIR/empty-token" run _sp_secret_hit "$BATS_TEST_TMPDIR/clean.txt"
  [ "$status" -eq 0 ]
  run _sp_secret_hit "$BATS_TEST_TMPDIR/does-not-exist"   # grep exits 2
  [ "$status" -eq 0 ]
  unset IGOR_CLAUDE_TOKEN_FILE   # no token configured at all: nothing to leak
  run _sp_secret_hit "$BATS_TEST_TMPDIR/clean.txt"
  [ "$status" -eq 1 ]
}

@test "a sign-off for burst=0 refuses a production burst=80, and no :burst uses the signed-off burst" {
  proj_add; sign_engineer 0; turn_seq
  export IGOR_ENGINEER=anthropic:claude-sonnet-5-5:medium:burst=80
  gh_issue 7 "Add a hello file"
  tick_n 2
  [ "$(item_stage 7)" = parked ]
  [ "$(turns_run)" -eq 0 ]
  gh_comments 7 | grep -qi 'not signed off'
  # the same sign-off, no :burst in IGOR_ENGINEER: the turn runs with the signed-off 0, not the default 80
  db_exec "UPDATE items SET stage='shaped'"
  export IGOR_ENGINEER=anthropic:claude-sonnet-5-5:medium
  tick_n 1
  [ "$(turns_run)" -eq 1 ]
  grep -A1 -x medium "$FAKE_PODMAN_LOG" | grep -qx 0
}

@test "a sign-off without a burst leaves the adapter's default turn cap" {
  proj_add; sign_engineer; turn_seq
  gh_issue 7 "Add a hello file"
  tick_n 2
  grep -A1 -x medium "$FAKE_PODMAN_LOG" | grep -qx 80
}

@test "a case-different origin still arms the rollback" {
  deploy_cfg
  unset IGOR_SELF_REPO
  to_merged
  root=$(self_origin_root "git@github.com:Octo/App.git")
  IGOR_ROOT="$root" spine_tick
  [ "$(item_stage 7)" = deployed ]
  jq -e '.repo=="octo/app"' "$IGOR_STATE_DIR/self-deploy.json"
}

@test "an origin for a different repo parks a deploy that touches the checkout" {
  deploy_cfg
  unset IGOR_SELF_REPO
  to_merged
  before=$(git -C "$LIVE" rev-parse HEAD)
  root=$(self_origin_root "git@github.com:octo/other.git")
  IGOR_ROOT="$root" spine_tick
  [ "$(item_stage 7)" = parked ]
  [ "$(git -C "$LIVE" rev-parse HEAD)" = "$before" ]
  gh_comments 7 | grep -qi 'other'
}

@test "a local-path origin cannot name the self repo, so a deploy that touches the checkout parks" {
  run _sp_derive_self_repo "/srv/git/octo/app"
  [ "$status" -ne 0 ]
  run _sp_derive_self_repo "../octo/app.git"
  [ "$status" -ne 0 ]
  deploy_cfg
  unset IGOR_SELF_REPO
  to_merged
  root=$(self_origin_root "$BATS_TEST_TMPDIR/somewhere/octo/app")
  IGOR_ROOT="$root" spine_tick
  [ "$(item_stage 7)" = parked ]
}

@test "an indirect DEPLOY_CMD on the project whose checkout is IGOR_DEPLOY_CHECKOUT parks when the rollback cannot arm" {
  LIVE="$BATS_TEST_TMPDIR/live"
  gh_init octo/app "TEST_CMD=test -f hello.txt
DEPLOY_CMD=./deploy.sh
LIVE_SHA_CMD=git -C $LIVE rev-parse HEAD
VERIFY_CMD=true"
  command rm -rf "$LIVE"; git clone -q "$FAKE_GH_REMOTE" "$LIVE"
  export IGOR_DEPLOY_CHECKOUT="$LIVE"
  unset IGOR_SELF_REPO
  to_merged
  root=$(self_origin_root "")
  IGOR_ROOT="$root" spine_tick
  [ "$(item_stage 7)" = parked ]
  gh_comments 7 | grep -q 'IGOR_SELF_REPO'
}
