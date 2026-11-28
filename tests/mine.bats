#!/usr/bin/env bats
load helpers

setup() {
  setup_igor
  for f in core mine; do source "$IGOR_ROOT/lib/$f.sh"; done
  R="$BATS_TEST_TMPDIR/repo"
  "$IGOR_ROOT/tests/fixtures/make-bare-repo.sh" "$R"
  B="$R/bare.git"
}

@test "merged PR becomes a case with base/head/merge" {
  run --separate-stderr mine_prs "$B" demo
  [ "$status" -eq 0 ]
  [ "$(wc -l <<<"$output")" -eq 1 ]
  jq -e --arg h "$(git -C "$B" rev-parse refs/pull/1/head)" \
     --arg m "$(git -C "$B" rev-parse main)" \
     --arg b "$(git -C "$B" rev-parse main~2)" \
     '.id=="demo#1" and .repo=="demo" and .pr==1 and .head==$h and .merge==$m and .base==$b
      and .subject=="feat: add alpha"' <<<"$output"
}

@test "unmerged PR is skipped and counted" {
  run --separate-stderr mine_prs "$B" demo
  [[ "$stderr" == *"skipped 1 unmerged"* ]]
  ! grep -q 'demo#2' <<<"$output" || false
}

@test "files and diffstat match git" {
  run --separate-stderr mine_prs "$B" demo
  jq -e '.files == ["alpha.txt","beta.txt"] and .diffstat == "+3 -0 in 2 files"' <<<"$output"
}

@test "--into writes eval cases without shas in state and skips ids already present" {
  S="$BATS_TEST_TMPDIR/suite"; mkdir -p "$S"
  mine_into prs "$B" demo "$S" 2>/dev/null
  mine_into prs "$B" demo "$S" 2>/dev/null
  [ "$(wc -l < "$S/cases.jsonl")" -eq 1 ]
  jq -e '.id=="demo#1" and .state.subject=="feat: add alpha" and (.state|has("head")|not)
         and .source.pr==1 and (.source.head|length)==40' "$S/cases.jsonl"
}

@test "commit mode makes a case per first-parent commit" {
  run --separate-stderr mine_commits "$R/src" demo
  [ "$status" -eq 0 ]
  jq -e 'select(.subject=="docs: more") | .id=="demo@\(.head[0:12])" and .files==["README.md"]' <<<"$output"
  [ "$(wc -l <<<"$output")" -eq 3 ]
}
