#!/usr/bin/env bats
load helpers

tg() { git -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false "$@"; }

setup() {
  setup_igor
  for f in core db ledger labels model eval label git mine exam; do source "$IGOR_ROOT/lib/$f.sh"; done
  igor_load_config
  db_migrate 2>/dev/null
  github_token() { echo "SEKRET-TOKEN"; }
  # PR 2 has an API record; PR 3's lookup fails (falls back to the merge message).
  github_api_to() {
    case "$3" in
      /repos/octo/app/pulls/2)
        printf '%s' '{"title":"Widgets get frobnicated","body":"Users want widgets frobnicated on demand."}' > "$1"; return 0 ;;
    esac
    return 1
  }
  export IGOR_GIT_REMOTE_BASE="$BATS_TEST_TMPDIR/remote/"
  export IGOR_EVAL_DATA_DIR="$BATS_TEST_TMPDIR/private"
  OUT="$IGOR_EVAL_DATA_DIR/engineer"
  REMOTE="$BATS_TEST_TMPDIR/remote/octo/app"
  git init -q --bare -b main "$REMOTE"
  W="$BATS_TEST_TMPDIR/w"
  git init -q -b main "$W"
  mkdir -p "$W/src" "$W/tests"
  echo 'echo hi' > "$W/src/base.sh"
  echo '@test "base" { true; }' > "$W/tests/base.bats"
  echo '@test "old" { true; }' > "$W/tests/old.bats"
  tg -C "$W" add -A; tg -C "$W" commit -qm "chore: init"
  # PR 1: source only
  tg -C "$W" checkout -q -b pr1
  echo 'docs' > "$W/README.md"; tg -C "$W" add -A; tg -C "$W" commit -qm "docs: readme"
  tg -C "$W" checkout -q main
  tg -C "$W" merge -q --no-ff pr1 -m "Merge pull request #1 from x/pr1"
  BASE2=$(git -C "$W" rev-parse HEAD)
  # PR 2: source + tests
  tg -C "$W" checkout -q -b pr2
  printf 'compute_frobnicate() {\n  FROB_LEVEL=3\n}\n' > "$W/src/frob_engine.sh"
  printf '@test "frobnicates widgets" {\n  true\n}\n' > "$W/tests/frob.bats"
  mkdir -p "$W/tests/fixtures"; echo data > "$W/tests/fixtures/widget.txt"
  tg -C "$W" add -A; tg -C "$W" commit -qm "feat: frob"
  REF2=$(git -C "$W" rev-parse HEAD)
  tg -C "$W" checkout -q main
  tg -C "$W" merge -q --no-ff pr2 -m "Merge pull request #2 from x/pr2"
  # PR 3: tests only, subject style "(#3)"
  tg -C "$W" checkout -q -b pr3
  echo '@test "second" { true; }' >> "$W/tests/base.bats"
  tg -C "$W" add -A; tg -C "$W" commit -qm "test: more"
  tg -C "$W" checkout -q main
  tg -C "$W" merge -q --no-ff pr3 -m "test: more coverage (#3)" -m "Adds a case."
  # PR 5 branches now (stale), PR 4 merges first and adds tests/x.bats
  tg -C "$W" checkout -q -b pr5
  printf 'five() { :; }\n' > "$W/src/five.sh"
  echo '@test "fifth" { true; }' > "$W/tests/five.bats"
  git -C "$W" rm -q tests/old.bats
  tg -C "$W" add -A; tg -C "$W" commit -qm "feat: five"
  tg -C "$W" checkout -q main
  tg -C "$W" checkout -q -b pr4
  echo '@test "xx" { true; }' > "$W/tests/x.bats"
  tg -C "$W" add -A; tg -C "$W" commit -qm "test: x"
  tg -C "$W" checkout -q main
  tg -C "$W" merge -q --no-ff pr4 -m "Merge pull request #4 from x/pr4"
  tg -C "$W" merge -q --no-ff pr5 -m "Merge pull request #5 from x/pr5" -m "Five things"
  git -C "$W" push -q "$REMOTE" main
}

# mk_idents ID IDENTS... -- append an idents record
mk_idents() { local id="$1"; shift; printf '%s\n' "$@" | jq -Rsc --arg id "$id" '{id:$id, idents:(split("\n")|map(select(length>0)))}' >> "$OUT/idents.jsonl"; }

# A diff introducing generic locals, a plain-word file, and distinctive names.
mk_diff() {
  cat <<'DIFF'
diff --git a/lib/mine.sh b/lib/mine.sh
new file mode 100644
--- /dev/null
+++ b/lib/mine.sh
@@ -0,0 +1,9 @@
+_eval_fid() {
+  local cost=1
+  model=x
+  suite=y
+  case=z
+  local result_dir="d"
+  Mixed=1
+  arg2=3
+  IGOR_EVAL_CONCURRENCY=4
+  export FAKE=1
+}
diff --git a/lib/adapters/openrouter-plain.sh b/lib/adapters/openrouter-plain.sh
new file mode 100644
--- /dev/null
+++ b/lib/adapters/openrouter-plain.sh
@@ -0,0 +1 @@
+echo hi
diff --git a/tests/x.bats b/tests/x.bats
--- a/tests/x.bats
+++ b/tests/x.bats
@@ -1 +1,2 @@
+@test "the suite model cost must be recorded before the case passes" {
DIFF
}

@test "identifiers are distinctive: plain lowercase words never become idents" {
  mk_diff | exam_idents_extract > "$BATS_TEST_TMPDIR/ids"
  for want in _eval_fid IGOR_EVAL_CONCURRENCY result_dir Mixed arg2 FAKE mine.sh openrouter-plain.sh openrouter-plain \
              "the suite model cost must be recorded before the case passes"; do
    grep -qxF "$want" "$BATS_TEST_TMPDIR/ids"
  done
  for bad in cost model suite case mine prompt judge passed must; do
    ! grep -qxF "$bad" "$BATS_TEST_TMPDIR/ids"
  done
  printf "the suite's model cost must be recorded before the case passes\n" > "$BATS_TEST_TMPDIR/t"
  exam_leak_scan "$BATS_TEST_TMPDIR/t" "$BATS_TEST_TMPDIR/ids"
  for named in _eval_fid IGOR_EVAL_CONCURRENCY openrouter-plain; do
    printf 'please change %s soon\n' "$named" > "$BATS_TEST_TMPDIR/t"
    run exam_leak_scan "$BATS_TEST_TMPDIR/t" "$BATS_TEST_TMPDIR/ids"
    [ "$status" -eq 1 ]
  done
}

@test "rewrite parse tolerates chatter, CRLF and bold labels" {
  mine_exam octo/app "$OUT"
  export FAKE_RESULT=$'Sure, here is the ticket.\r\n**OK:** yes\r\n\r\n**===BODY===**\r\n## Outcomes\r\nWidgets work.\r\n\r\n## Acceptance\r\nOK: fine'
  IGOR_TICKET_ADAPTER=fake IGOR_TICKET_MODEL=m exam_tickets_rewrite "$OUT" 2>/dev/null
  [ "$(wc -l < "$OUT/tickets.jsonl")" -eq 4 ]
  jq -e 'select(.id=="octo/app#2") | .rewritten=="## Outcomes\nWidgets work.\n\n## Acceptance\nOK: fine"' "$OUT/tickets.jsonl"
  # the last OK: before the sentinel wins; a "no" is not a ticket
  command rm "$OUT/tickets.jsonl"
  export FAKE_RESULT=$'OK: yes\nactually\n* OK: no\n===BODY===\nnope'
  IGOR_TICKET_ADAPTER=fake IGOR_TICKET_MODEL=m exam_tickets_rewrite "$OUT" 2>/dev/null
  [ ! -s "$OUT/tickets.jsonl" ]
}

@test "plain-word function names and file stems are not identifiers; cmd_models and models.sh are" {
  cat > "$BATS_TEST_TMPDIR/d" <<'DIFF'
diff --git a/lib/models.sh b/lib/models.sh
new file mode 100644
--- /dev/null
+++ b/lib/models.sh
@@ -0,0 +1,3 @@
+judge() {
+call() {
+function providers {
+cmd_models() {
DIFF
  exam_idents_extract < "$BATS_TEST_TMPDIR/d" > "$BATS_TEST_TMPDIR/ids"
  grep -qxF models.sh "$BATS_TEST_TMPDIR/ids"
  grep -qxF cmd_models "$BATS_TEST_TMPDIR/ids"
  for bad in judge call providers models; do ! grep -qxF "$bad" "$BATS_TEST_TMPDIR/ids"; done
  printf 'The judge makes a call using models and providers.\n' > "$BATS_TEST_TMPDIR/t"
  exam_leak_scan "$BATS_TEST_TMPDIR/t" "$BATS_TEST_TMPDIR/ids"
  for named in models.sh cmd_models; do
    printf 'edit %s\n' "$named" > "$BATS_TEST_TMPDIR/t"
    run exam_leak_scan "$BATS_TEST_TMPDIR/t" "$BATS_TEST_TMPDIR/ids"
    [ "$status" -eq 1 ]
  done
}
