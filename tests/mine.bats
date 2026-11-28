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
  [ "$(wc -l <<<"$output")" -eq 3 ]
  m=$(git -C "$B" log --merges --format=%H -1 main)
  jq -e --arg h "$(git -C "$B" rev-parse refs/pull/1/head)" --arg m "$m" \
     --arg b "$(git -C "$B" rev-parse "$m^1^1")" \
     'select(.id=="demo#1") | .repo=="demo" and .pr==1 and .head==$h and .merge==$m and .base==$b
      and .subject=="feat: add alpha"' <<<"$output"
}

@test "squash-merged PR is found by its (#n) commit" {
  run --separate-stderr mine_prs "$B" demo
  jq -e 'select(.id=="demo#3") | .files==["gamma.txt","gamma2.txt"] and .subject=="feat: gamma"' <<<"$output"
}

@test "fast-forwarded multi-commit PR covers all of its commits, unicode paths intact" {
  run --separate-stderr mine_prs "$B" demo
  jq -e 'select(.id=="demo#4") | .files==["d1.txt","d2.txt","é.md"]' <<<"$output"
}

@test "unmerged PR is skipped and counted" {
  run --separate-stderr mine_prs "$B" demo
  [[ "$stderr" == *"skipped 1 unmerged"* ]]
  ! grep -q 'demo#2' <<<"$output" || false
}

@test "files and diffstat match git" {
  run --separate-stderr mine_prs "$B" demo
  jq -e 'select(.id=="demo#1") | .files == ["alpha.txt","beta.txt"] and .files_total == 2 and .diffstat == "+3 -0 in 2 files"' <<<"$output"
}

@test "--into writes eval cases without shas in state and skips ids already present" {
  S="$BATS_TEST_TMPDIR/suite"; mkdir -p "$S"
  mine_into prs "$B" demo "$S" 2>/dev/null
  mine_into prs "$B" demo "$S" 2>/dev/null
  [ "$(wc -l < "$S/cases.jsonl")" -eq 3 ]
  jq -e 'select(.id=="demo#1") | .state.subject=="feat: add alpha" and (.state|has("head")|not)
         and .source.pr==1 and (.source.head|length)==40' "$S/cases.jsonl"
}

@test "commit mode makes a case per first-parent commit, skipping work PR refs cover" {
  run --separate-stderr mine_commits "$B" demo
  [ "$status" -eq 0 ]
  jq -e 'select(.subject=="docs: more") | .id=="demo@\(.head[0:12])" and .files==["README.md"]' <<<"$output"
  [ "$(jq -r .subject <<<"$output" | paste -sd'|' -)" = "chore: init|docs: more" ]
}

@test "a huge commit mines with a capped file list" {
  H="$BATS_TEST_TMPDIR/huge"; git init -q -b main "$H"
  mkdir -p "$H/v"; for i in $(seq 1 3000); do : > "$H/v/f$i"; done
  git -C "$H" add -A; git -C "$H" -c user.name=t -c user.email=t@e -c commit.gpgsign=false commit -qm "vendor everything"
  run --separate-stderr mine_commits "$H" huge
  [ "$status" -eq 0 ]
  jq -e '(.files|length)==200 and .files_total==3000 and .diffstat=="+0 -0 in 3000 files"' <<<"$output"
}
