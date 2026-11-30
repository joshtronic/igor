#!/usr/bin/env bats
# The contract every forge adapter must pass. Run per adapter:
#   ADAPTER=github bats tests/contract/forge.bats
# HTTP is faked with tests/fakes/curl. Every /repos call costs two fake
# responses (installation lookup, then the call itself); the installation
# token is pre-cached. calls() builds that interleaved sequence; an
# "app:STATUS:FILE" entry is a bare call (GET /app uses the JWT only).
load ../helpers

setup() {
  setup_igor
  ADAPTER="${ADAPTER:-github}"
  source "$IGOR_ROOT/lib/core.sh"
  source "$IGOR_ROOT/lib/adapters/forge/$ADAPTER.sh"
  mkdir -p "$IGOR_STATE_DIR"
  openssl genrsa -out "$BATS_TEST_TMPDIR/key.pem" 2048 2>/dev/null
  export IGOR_GITHUB_APP_ID=123 IGOR_GITHUB_APP_KEY_FILE="$BATS_TEST_TMPDIR/key.pem" IGOR_GITHUB_OWNERS="octo"
  export IGOR_OPERATOR_LOGIN=operator
  export FAKE_CURL_DIR="$IGOR_ROOT/tests/fixtures/github" FAKE_CURL_LOG="$BATS_TEST_TMPDIR/curl.log"
  jq -n --arg e "$(jq -nr 'now + 3000 | todate')" '{token:"ghs_cached", expires_at:$e}' > "$IGOR_STATE_DIR/github-token-42"
  printf 'text\n' > "$BATS_TEST_TMPDIR/body.md"
}

calls() {
  local out="" e
  for e in "$@"; do
    if [[ "$e" == app:* ]]; then out+="${out:+,}${e#app:}"
    else out+="${out:+,}200:installation.json,$e"; fi
  done
  export FAKE_CURL_SEQ="$out"
}

@test "label applied by someone else is ignored" {
  calls app:200:app.json 200:issues_one_ok.json 200:timeline_mallory.json
  run forge_issues_ready octo/repo igor
  [ "$status" -eq 0 ]
  [ "$output" = "[]" ]
}

@test "issue authored by a non-collaborator is ignored" {
  calls app:200:app.json 200:issues_one_stranger.json 200:timeline_operator.json
  run forge_issues_ready octo/repo igor
  [ "$status" -eq 0 ]
  [ "$output" = "[]" ]
}

@test "issue without the template headings is ignored" {
  calls app:200:app.json 200:issues_one_noheadings.json 200:timeline_operator.json
  run forge_issues_ready octo/repo igor
  [ "$status" -eq 0 ]
  [ "$output" = "[]" ]
}

@test "an authorized issue is returned as number/title/body (pull requests skipped)" {
  calls app:200:app.json 200:issues_one_ok.json 200:timeline_operator.json
  run forge_issues_ready octo/repo igor
  [ "$status" -eq 0 ]
  jq -e 'length==1 and .[0].number==7 and .[0].title=="Do it" and (.[0].body|contains("## Outcomes")) and (.[0]|keys==["body","number","title"])' <<<"$output"
  grep -q 'labels=igor' "$FAKE_CURL_LOG"
  grep -q 'per_page=100' "$FAKE_CURL_LOG"
}

@test "an issue authored and labeled by the App's bot is accepted" {
  calls app:200:app.json 200:issues_one_bot.json 200:timeline_bot.json
  run forge_issues_ready octo/repo igor
  [ "$status" -eq 0 ]
  jq -e 'length==1 and .[0].number==7' <<<"$output"
}

@test "status comment is edited in place" {
  calls app:200:app.json 200:comments_marker.json 200:comment_created.json
  run forge_status_upsert octo/repo 7 "$BATS_TEST_TMPDIR/body.md"
  [ "$status" -eq 0 ]
  grep -q -- '-X PATCH.*repos/octo/repo/issues/comments/12' "$FAKE_CURL_LOG"
  ! grep -q -- '-X POST' "$FAKE_CURL_LOG"
  jq -e '.body | startswith("<!-- igor:status -->") and contains("text")' "$FAKE_CURL_LOG.req"
}

@test "status comment is created once when only a stranger's marker exists" {
  calls app:200:app.json 200:comments_none.json 201:comment_created.json
  run forge_status_upsert octo/repo 7 "$BATS_TEST_TMPDIR/body.md"
  [ "$status" -eq 0 ]
  grep -q -- '-X POST.*repos/octo/repo/issues/7/comments' "$FAKE_CURL_LOG"
  ! grep -q -- '-X PATCH' "$FAKE_CURL_LOG"
  jq -e '.body | startswith("<!-- igor:status -->")' "$FAKE_CURL_LOG.req"
}

@test "comment posts the body file" {
  calls 201:comment_created.json
  run forge_comment octo/repo 7 "$BATS_TEST_TMPDIR/body.md"
  [ "$status" -eq 0 ]
  grep -q -- '-X POST.*repos/octo/repo/issues/7/comments' "$FAKE_CURL_LOG"
  jq -e '.body=="text\n"' "$FAKE_CURL_LOG.req"
}

@test "pr_open reuses an open PR for the same head" {
  calls 200:pulls_open.json
  run forge_pr_open octo/repo igor/x main "A title" "$BATS_TEST_TMPDIR/body.md"
  [ "$status" -eq 0 ]
  [ "$output" = 5 ]
  ! grep -q -- '-X POST' "$FAKE_CURL_LOG"
  grep -q 'head=octo:igor/x\|head=octo%3Aigor%2Fx' "$FAKE_CURL_LOG"
}

@test "pr_open creates a PR when none is open for the head" {
  calls 200:empty_list.json 201:pull_created.json
  run forge_pr_open octo/repo igor/x main "A title" "$BATS_TEST_TMPDIR/body.md"
  [ "$status" -eq 0 ]
  [ "$output" = 9 ]
  jq -e '.head=="igor/x" and .base=="main" and .title=="A title" and .body=="text\n"' "$FAKE_CURL_LOG.req"
}

@test "pr_state reports head sha and open state" {
  calls 200:pull_5.json 200:reviews_approved_head.json 200:empty_list.json
  run forge_pr_state octo/repo 5
  [ "$status" -eq 0 ]
  jq -e '.state=="open" and .merged==false and .head_sha=="abc123" and .approved==true and .changes_requested==false' <<<"$output"
}

@test "approval on an older commit is not approved" {
  calls 200:pull_5.json 200:reviews_approved_old.json 200:empty_list.json
  run forge_pr_state octo/repo 5
  [ "$status" -eq 0 ]
  jq -e '.approved==false' <<<"$output"
}

@test "approval by someone other than the operator is not approved" {
  calls 200:pull_5.json 200:reviews_approved_stranger.json 200:empty_list.json
  run forge_pr_state octo/repo 5
  jq -e '.approved==false' <<<"$output"
}

@test "changes requested after approval wins" {
  calls 200:pull_5.json 200:reviews_approved_then_cr.json 200:empty_list.json
  run forge_pr_state octo/repo 5
  [ "$status" -eq 0 ]
  jq -e '.approved==false and .changes_requested==true' <<<"$output"
}

@test "feedback comes only from the operator" {
  calls 200:pull_5.json 200:reviews_feedback.json 200:review_comments.json
  run forge_pr_state octo/repo 5
  [ "$status" -eq 0 ]
  [[ "$output" != *"IGNORE ME"* ]]
  jq -e '(.feedback | length)==2 and ([.feedback[].body] | contains(["fix x","rename this"]))' <<<"$output"
}

@test "merge sends the pinned sha" {
  calls 200:pull_5.json 200:merge_ok.json
  run forge_pr_merge octo/repo 5 abc123
  [ "$status" -eq 0 ]
  grep -q -- '-X PUT.*repos/octo/repo/pulls/5/merge' "$FAKE_CURL_LOG"
  jq -e '.sha=="abc123" and .merge_method=="merge"' "$FAKE_CURL_LOG.req"
}

@test "merge returns 1 on 409 (sha mismatch)" {
  calls 200:pull_5.json 409:merge_409.json 200:pull_5.json
  run forge_pr_merge octo/repo 5 abc123
  [ "$status" -eq 1 ]
}

@test "merge of an already-merged PR at that sha is success with no PUT" {
  calls 200:pull_merged.json
  run forge_pr_merge octo/repo 5 abc123
  [ "$status" -eq 0 ]
  ! grep -q -- '-X PUT' "$FAKE_CURL_LOG"
}

@test "merge when the head moved returns 1 with no PUT" {
  calls 200:pull_moved.json
  run forge_pr_merge octo/repo 5 abc123
  [ "$status" -eq 1 ]
  ! grep -q -- '-X PUT' "$FAKE_CURL_LOG"
}

@test "merge whose PUT fails but the PR is then merged at that sha is success" {
  calls 200:pull_5.json 409:merge_409.json 200:pull_merged.json
  run forge_pr_merge octo/repo 5 abc123
  [ "$status" -eq 0 ]
  [ "$(grep -c -- '-X PUT' "$FAKE_CURL_LOG")" -eq 1 ]
}

@test "an issue body over 200KB is processed (no argv limit)" {
  cp -R "$FAKE_CURL_DIR" "$BATS_TEST_TMPDIR/fx"; export FAKE_CURL_DIR="$BATS_TEST_TMPDIR/fx"
  head -c 220000 /dev/zero | tr '\0' 'x' > "$BATS_TEST_TMPDIR/pad"
  jq -n --rawfile pad "$BATS_TEST_TMPDIR/pad" \
    '[{number:7,title:"Big",body:("## Outcomes\n" + $pad + "\n## Acceptance\ny"),user:{login:"operator"}}]' > "$FAKE_CURL_DIR/issues_big.json"
  calls app:200:app.json 200:issues_big.json 200:timeline_operator.json
  run forge_issues_ready octo/repo igor
  [ "$status" -eq 0 ]
  [ "$(jq -r '.[0].number' <<<"$output")" = 7 ]
  [ "${#output}" -gt 200000 ]
}

@test "many inline comments (over 200KB) are processed by pr_state" {
  cp -R "$FAKE_CURL_DIR" "$BATS_TEST_TMPDIR/fx"; export FAKE_CURL_DIR="$BATS_TEST_TMPDIR/fx"
  head -c 220000 /dev/zero | tr '\0' 'x' > "$BATS_TEST_TMPDIR/pad"
  jq -n --rawfile pad "$BATS_TEST_TMPDIR/pad" \
    '[{user:{login:"operator"},path:"a",line:1,body:$pad}]' > "$FAKE_CURL_DIR/inline_big.json"
  calls 200:pull_5.json 200:reviews_approved_head.json 200:inline_big.json
  run forge_pr_state octo/repo 5
  [ "$status" -eq 0 ]
  jq -e '.approved==true and (.feedback|length)==2' <<<"$output"
}

@test "a jq failure in forge_issues_ready fails closed instead of returning empty" {
  cp -R "$FAKE_CURL_DIR" "$BATS_TEST_TMPDIR/fx"; export FAKE_CURL_DIR="$BATS_TEST_TMPDIR/fx"
  echo '[{"number":7,"title":"t","body":5,"user":{"login":"operator"}}]' > "$FAKE_CURL_DIR/issues_badbody.json"
  calls app:200:app.json 200:issues_badbody.json 200:timeline_operator.json
  run forge_issues_ready octo/repo igor
  [ "$status" -ne 0 ]
}

@test "issue_close closes the issue" {
  calls 200:issue_closed.json
  run forge_issue_close octo/repo 7
  [ "$status" -eq 0 ]
  grep -q -- '-X PATCH.*repos/octo/repo/issues/7' "$FAKE_CURL_LOG"
  jq -e '.state=="closed"' "$FAKE_CURL_LOG.req"
}

@test "check posts a status on the exact sha" {
  calls 200:statuses_empty.json 201:status_created.json
  run forge_check octo/repo abc123 igor/tests success "all green"
  [ "$status" -eq 0 ]
  grep -q -- '-X POST.*repos/octo/repo/statuses/abc123' "$FAKE_CURL_LOG"
  jq -e '.state=="success" and .context=="igor/tests" and .description=="all green"' "$FAKE_CURL_LOG.req"
}

@test "check is not re-posted when the sha already has that status" {
  calls 200:statuses_same.json
  run forge_check octo/repo abc123 igor/tests success "all green"
  [ "$status" -eq 0 ]
  ! grep -q -- '-X POST' "$FAKE_CURL_LOG"
}

@test "check rejects an unknown state" {
  calls 201:status_created.json
  run forge_check octo/repo abc123 igor/tests great "x"
  [ "$status" -ne 0 ]
}

@test "bot login is slug[bot] and cached" {
  calls app:200:app.json
  [ "$(forge_bot_login)" = "igor-bot[bot]" ]
  FAKE_CURL_SEQ=500:404.json
  [ "$(forge_bot_login)" = "igor-bot[bot]" ]
  [ "$(grep -c 'api.github.com/app$' "$FAKE_CURL_LOG")" -eq 1 ]
}

# --- final review: revocable approvals, body limits, rejections ---------------------------------

@test "pr_state exposes the operator's CHANGES_REQUESTED reviews on the current head" {
  calls 200:pull_5.json 200:reviews_approved_then_cr.json 200:empty_list.json
  run forge_pr_state octo/repo 5
  [ "$status" -eq 0 ]
  jq -e '(.head_changes_requested | length) == 1 and .head_changes_requested[0].commit_id == "abc123"
         and (.head_changes_requested[0] | has("id") and has("submitted_at"))' <<<"$output"
  command rm -f "$FAKE_CURL_LOG.n"
  calls 200:pull_5.json 200:reviews_approved_head.json 200:empty_list.json
  run forge_pr_state octo/repo 5
  jq -e '.head_changes_requested == []' <<<"$output"
}

@test "a comment over 60,000 characters is truncated with a marker" {
  head -c 1000000 /dev/zero | tr '\0' x > "$BATS_TEST_TMPDIR/big.md"
  calls 201:comment_created.json
  run forge_comment octo/repo 7 "$BATS_TEST_TMPDIR/big.md"
  [ "$status" -eq 0 ]
  jq -e '(.body | length) <= 60000 and (.body | contains("truncated by Igor"))' "$FAKE_CURL_LOG.req"
}

@test "a pull request body over 60,000 characters is truncated with a marker" {
  head -c 1000000 /dev/zero | tr '\0' x > "$BATS_TEST_TMPDIR/big.md"
  calls 200:empty_list.json 201:pull_created.json
  run forge_pr_open octo/repo igor/x main "A title" "$BATS_TEST_TMPDIR/big.md"
  [ "$status" -eq 0 ]
  jq -e '(.body | length) <= 60000 and (.body | contains("truncated by Igor"))' "$FAKE_CURL_LOG.req"
}

@test "a 4xx rejection (not 429) of a comment or a pull request is return code 2, a 5xx is 1" {
  calls 422:unprocessable.json
  run forge_comment octo/repo 7 "$BATS_TEST_TMPDIR/body.md"
  [ "$status" -eq 2 ]
  command rm -f "$FAKE_CURL_LOG.n"
  calls 200:empty_list.json 422:unprocessable.json
  run forge_pr_open octo/repo igor/x main "A title" "$BATS_TEST_TMPDIR/body.md"
  [ "$status" -eq 2 ]
  command rm -f "$FAKE_CURL_LOG.n"
  calls 500:unprocessable.json
  run forge_comment octo/repo 7 "$BATS_TEST_TMPDIR/body.md"
  [ "$status" -eq 1 ]
}

@test "merge cannot reach GitHub is 69, a refusal is 1" {
  export IGOR_GITHUB_RETRY_WAIT_S=0
  calls 500:unprocessable.json
  run forge_pr_merge octo/repo 5 abc123
  [ "$status" -eq 69 ]
  command rm -f "$FAKE_CURL_LOG.n"
  calls 200:pull_5.json 405:merge_409.json 200:pull_5.json
  run forge_pr_merge octo/repo 5 abc123
  [ "$status" -eq 1 ]
}
