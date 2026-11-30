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

@test "mine_exam emits one case per merged PR that touched tests" {
  run mine_exam octo/app "$OUT"
  [ "$status" -eq 0 ]
  [ "$(wc -l < "$OUT/cases.jsonl")" -eq 4 ]
  jq -e --arg b "$BASE2" --arg r "$REF2" 'select(.id=="octo/app#2")
    | .repo=="octo/app" and .base_sha==$b and .ref_sha==$r
      and (.held_back|sort)==["tests/fixtures/widget.txt","tests/frob.bats"]
      and .ref_files==3 and .ref_lines==7 and .size==null
      and .pr_text=="# Widgets get frobnicated\n\nUsers want widgets frobnicated on demand."' "$OUT/cases.jsonl"
  # API failure: falls back to the merge commit message
  jq -e 'select(.id=="octo/app#3") | .held_back==["tests/base.bats"] and (.pr_text|startswith("# test: more coverage"))
         and (.pr_text|contains("Adds a case."))' "$OUT/cases.jsonl"
  ! grep -q 'octo/app#1"' "$OUT/cases.jsonl"
  # stale branch: #5's change excludes sibling #4's tests/x.bats; deletions are kept apart
  jq -e 'select(.id=="octo/app#5") | .held_back==["tests/five.bats"] and .deleted_tests==["tests/old.bats"]
         and .ref_files==3' "$OUT/cases.jsonl"
  jq -e 'select(.id=="octo/app#4") | .held_back==["tests/x.bats"] and .deleted_tests==[]' "$OUT/cases.jsonl"
  jq -e 'select(.id=="octo/app#5") | .idents | (index("five")|.!=null) and (index("x")==null) and (index("xx")==null)' "$OUT/idents.jsonl"
  jq -e --arg s "$(label_split 'octo/app#2')" 'select(.id=="octo/app#2") | .split==$s and .labeler=="mined" and .answer=="pass"' "$OUT/labels.jsonl"
}

@test "mine_exam is idempotent and needs the private data dir" {
  mine_exam octo/app "$OUT"
  mine_exam octo/app "$OUT"
  [ "$(wc -l < "$OUT/cases.jsonl")" -eq 4 ]
  [ "$(wc -l < "$OUT/labels.jsonl")" -eq 4 ]
  unset IGOR_EVAL_DATA_DIR
  run mine_exam octo/app "$OUT"
  [ "$status" -ne 0 ]
  [[ "$output" == *IGOR_EVAL_DATA_DIR* ]]
}

@test "the leak scan rejects a ticket naming an identifier the reference diff introduced" {
  mine_exam octo/app "$OUT"
  jq -r 'select(.id=="octo/app#2") | .idents[]' "$OUT/idents.jsonl" | sort > "$BATS_TEST_TMPDIR/idents"
  for want in compute_frobnicate FROB_LEVEL frob_engine.sh frob_engine "frobnicates widgets" frob.bats; do
    grep -qxF "$want" "$BATS_TEST_TMPDIR/idents"
  done
  printf '## Outcomes\nCall compute_frobnicate on widgets.\n' > "$BATS_TEST_TMPDIR/t1"
  run exam_leak_scan "$BATS_TEST_TMPDIR/t1" "$BATS_TEST_TMPDIR/idents"
  [ "$status" -eq 1 ]
  [ "$output" = compute_frobnicate ]
  printf '## Outcomes\nWidgets can be frobnicated on demand.\n' > "$BATS_TEST_TMPDIR/t2"
  run exam_leak_scan "$BATS_TEST_TMPDIR/t2" "$BATS_TEST_TMPDIR/idents"
  [ "$status" -eq 0 ]
  [ -z "$output" ]
  # word boundary: a longer word is not a hit
  printf 'The FROB_LEVELS thing\n' > "$BATS_TEST_TMPDIR/t3"
  run exam_leak_scan "$BATS_TEST_TMPDIR/t3" "$BATS_TEST_TMPDIR/idents"
  [ "$status" -eq 0 ]
}

@test "rewrite stores unreviewed tickets, marks leaks, and is idempotent" {
  mine_exam octo/app "$OUT"
  export FAKE_RESULT=$'OK: yes\n===BODY===\n## Outcomes\nWidgets can be adjusted.\n\n## Acceptance\nIt works.'
  IGOR_TICKET_ADAPTER=fake IGOR_TICKET_MODEL=m exam_tickets_rewrite "$OUT" 2>/dev/null
  [ "$(wc -l < "$OUT/tickets.jsonl")" -eq 4 ]
  jq -e 'select(.id=="octo/app#2") | .status=="unreviewed" and .gold==null and .leak==[]
         and (.rewritten|contains("## Acceptance")) and .model_resolved=="fake-m-resolved" and .reviewer==null' "$OUT/tickets.jsonl"
  export FAKE_RESULT=$'OK: yes\n===BODY===\nUse compute_frobnicate please'
  IGOR_TICKET_ADAPTER=fake IGOR_TICKET_MODEL=m exam_tickets_rewrite "$OUT" 2>/dev/null
  [ "$(jq -r 'select(.id=="octo/app#2") | .status' "$OUT/tickets.jsonl")" = unreviewed ]   # skipped, not redone
  IGOR_TICKET_ADAPTER=fake IGOR_TICKET_MODEL=m exam_tickets_rewrite "$OUT" --force 2>/dev/null
  [ "$(wc -l < "$OUT/tickets.jsonl")" -eq 4 ]
  jq -e 'select(.id=="octo/app#2") | .status=="rejected_leak" and .leak==["compute_frobnicate"]' "$OUT/tickets.jsonl"
}

@test "rewrite never shows the model the diff" {
  mine_exam octo/app "$OUT"
  sys="$IGOR_ROOT/evals/ticket-rewrite/prompt.md"
  [ -s "$sys" ]
  grep -q '===BODY===' "$sys"
  export FAKE_RESULT=$'OK: yes\n===BODY===\nx'
  adapter_user() { :; }
  model_call() { cp "$7" "$BATS_TEST_TMPDIR/user-in"; command mkdir -p "$8"; printf 'OK: yes\n===BODY===\nx\n' > "$8/result.txt"; echo '{"model_resolved":"r"}' > "$8/meta.json"; }
  IGOR_TICKET_ADAPTER=fake IGOR_TICKET_MODEL=m exam_tickets_rewrite "$OUT" 2>/dev/null
  grep -q 'Widgets get frobnicated' "$BATS_TEST_TMPDIR/user-in" || grep -q 'second\|coverage' "$BATS_TEST_TMPDIR/user-in"
  ! grep -q 'compute_frobnicate' "$BATS_TEST_TMPDIR/user-in"
}

@test "a failed or malformed rewrite leaves no ticket to retry later" {
  mine_exam octo/app "$OUT"
  export FAKE_RESULT="no label here"
  IGOR_TICKET_ADAPTER=fake IGOR_TICKET_MODEL=m exam_tickets_rewrite "$OUT" 2>/dev/null
  [ ! -s "$OUT/tickets.jsonl" ]
}

# seed_tickets -- three tickets in assorted states
seed_tickets() {
  mkdir -p "$OUT"
  printf '%s\n' \
    '{"id":"c#1","rewritten":"## Outcomes\none","status":"unreviewed","gold":null,"leak":[]}' \
    '{"id":"c#2","rewritten":"## Outcomes\ntwo","status":"unreviewed","gold":null,"leak":[]}' \
    '{"id":"c#3","rewritten":"leaky","status":"rejected_leak","gold":null,"leak":["x"]}' \
    '{"id":"c#4","rewritten":"## Outcomes\nfour","status":"unreviewed","gold":null,"leak":[]}' > "$OUT/tickets.jsonl"
  printf '%s\n' '{"id":"c#1","pr_text":"# Title one\n\nbody"}' '{"id":"c#2","pr_text":"# Title two\n\nbody"}' \
    '{"id":"c#4","pr_text":"# Title four\n\nbody"}' > "$OUT/cases.jsonl"
  for i in 1 2 3 4; do mk_idents "c#$i" secretname; done
  printf '%s\n' '{"id":"c#1","split":"dev"}' '{"id":"c#2","split":"test"}' '{"id":"c#3","split":"dev"}' \
    '{"id":"c#4","split":"test"}' > "$OUT/labels.jsonl"
}

@test "review: accept, edit, reject, skip and quit record reviewer and time" {
  seed_tickets
  ed="$BATS_TEST_TMPDIR/ed.sh"
  printf '#!/bin/sh\nprintf "edited gold\\n" > "$1"\n' > "$ed"; chmod +x "$ed"
  export EDITOR="$ed"
  run --separate-stderr exam_review "$OUT" 5 alice <<<$'a\ne\nq'
  [ "$status" -eq 0 ]
  [[ "$stderr" == *"Title one"* ]]
  jq -e 'select(.id=="c#1") | .status=="accepted" and .reviewer=="alice" and .reviewed_at!=null and .gold==.rewritten' "$OUT/tickets.jsonl"
  jq -e 'select(.id=="c#2") | .status=="edited" and (.gold|rtrimstr("\n"))=="edited gold"' "$OUT/tickets.jsonl"
  [ "$(jq -r 'select(.id=="c#4") | .status' "$OUT/tickets.jsonl")" = unreviewed ]
  [ "$(jq -r 'select(.id=="c#3") | .status' "$OUT/tickets.jsonl")" = rejected_leak ]
  run exam_review "$OUT" 5 alice <<<$'s'
  [ "$(jq -r 'select(.id=="c#4") | .status' "$OUT/tickets.jsonl")" = unreviewed ]
  run exam_review "$OUT" 5 bob <<<$'r'
  jq -e 'select(.id=="c#4") | .status=="rejected" and .reviewer=="bob"' "$OUT/tickets.jsonl"
}

@test "review honors --batch" {
  seed_tickets
  run exam_review "$OUT" 1 a <<<$'a\na\na'
  [ "$(jq -rs '[.[]|select(.status=="accepted")]|length' "$OUT/tickets.jsonl")" -eq 1 ]
}

@test "an unreviewed ticket never enters the test split" {
  seed_tickets
  # c#1 dev, unreviewed: usable; c#2 test, unreviewed: not, whatever the caller claims
  exam_case_usable 'c#1'
  ! exam_case_usable 'c#2'
  ! exam_case_usable 'c#2' test
  run exam_case_usable 'c#2' dev
  [ "$status" -ne 0 ]
  [[ "$output" == *"split"* ]]
  # rejected (leak): neither; no ticket: neither
  ! exam_case_usable 'c#3'
  ! exam_case_usable 'c#9'
  exam_review "$OUT" 2 a <<<$'s\na'
  exam_case_usable 'c#2'
  exam_review "$OUT" 1 a <<<$'r'
  ! exam_case_usable 'c#1'
}

@test "a ticket whose case has no idents record is unusable" {
  seed_tickets
  grep -v 'c#1' "$OUT/idents.jsonl" > "$OUT/i2"; mv "$OUT/i2" "$OUT/idents.jsonl"
  ! exam_case_usable 'c#1'
}

@test "exam_ticket prints only a usable ticket: gold if edited, else rewritten" {
  seed_tickets
  run exam_ticket 'c#1'
  [ "$status" -ne 0 ]
  [ -z "$output" ]
  run exam_ticket 'c#2'      # test split, unreviewed
  [ "$status" -ne 0 ]
  exam_review "$OUT" 2 a <<<$'a\na'
  run exam_ticket 'c#1'
  [ "$status" -eq 0 ]
  [ "$output" = $'## Outcomes\none' ]
  ed="$BATS_TEST_TMPDIR/ed.sh"; printf '#!/bin/sh\nprintf "gold two\\n" > "$1"\n' > "$ed"; chmod +x "$ed"
  EDITOR="$ed" exam_review "$OUT" 1 a <<<$'e'
  run exam_ticket 'c#4'
  [ "$output" = "gold two" ]
}

@test "mine_exam writes idents before the case and backfills a missing record" {
  mine_exam octo/app "$OUT"
  grep -v 'octo/app#2"' "$OUT/idents.jsonl" > "$OUT/i2"; mv "$OUT/i2" "$OUT/idents.jsonl"
  export FAKE_RESULT=$'OK: yes\n===BODY===\nSomething.'
  IGOR_TICKET_ADAPTER=fake IGOR_TICKET_MODEL=m exam_tickets_rewrite "$OUT" 2>/dev/null
  # no idents: skipped, never scanned against nothing
  [ "$(jq -r 'select(.id=="octo/app#2") | .id' "$OUT/tickets.jsonl")" = "" ]
  [ "$(wc -l < "$OUT/tickets.jsonl")" -eq 3 ]
  mine_exam octo/app "$OUT"
  [ "$(wc -l < "$OUT/cases.jsonl")" -eq 4 ]
  jq -e 'select(.id=="octo/app#2") | .idents | index("compute_frobnicate") != null' "$OUT/idents.jsonl"
  [ "$(jq -r .id "$OUT/idents.jsonl" | sort | uniq -d | wc -l)" -eq 0 ]
}

@test "force never erases a reviewed ticket and keeps history on regeneration" {
  mine_exam octo/app "$OUT"
  export FAKE_RESULT=$'OK: yes\n===BODY===\nFirst version.'
  IGOR_TICKET_ADAPTER=fake IGOR_TICKET_MODEL=m exam_tickets_rewrite "$OUT" 2>/dev/null
  exam_review "$OUT" 1 alice <<<$'a'
  first=$(jq -r 'select(.status=="accepted") | .id' "$OUT/tickets.jsonl")
  export FAKE_RESULT=$'OK: yes\n===BODY===\nSecond version.'
  IGOR_TICKET_ADAPTER=fake IGOR_TICKET_MODEL=m exam_tickets_rewrite "$OUT" --force 2>/dev/null
  jq -e --arg id "$first" 'select(.id==$id) | .status=="accepted" and .reviewer=="alice" and .rewritten=="First version."' "$OUT/tickets.jsonl"
  [ "$(wc -l < "$OUT/tickets.jsonl")" -eq 4 ]
  jq -e --arg id "$first" 'select(.id!=$id) | .rewritten=="Second version." and (.history|length)==1
         and .history[0].rewritten=="First version." and .history[0].status=="unreviewed"' <(jq -c 'select(.status=="unreviewed")' "$OUT/tickets.jsonl")
}

@test "an operator edit is leak-scanned: hits need a second confirm" {
  seed_tickets
  ed="$BATS_TEST_TMPDIR/ed.sh"
  printf '#!/bin/sh\nprintf "uses secretname here\\n" > "$1"\n' > "$ed"; chmod +x "$ed"
  export EDITOR="$ed"
  # n: discard the edit, back to the menu, then reject
  run --separate-stderr exam_review "$OUT" 1 a <<<$'e\nn\nr'
  [[ "$stderr" == *secretname* ]]
  jq -e 'select(.id=="c#1") | .status=="rejected" and .gold==null' "$OUT/tickets.jsonl"
  # y: keep it anyway
  run exam_review "$OUT" 1 a <<<$'e\ny'
  jq -e 'select(.id=="c#2") | .status=="edited" and (.gold|test("secretname"))' "$OUT/tickets.jsonl"
}

@test "trust reports acceptance-without-edit over the last 30 reviewed" {
  mkdir -p "$OUT"
  for i in $(seq 1 30); do
    st=accepted; [ "$i" -le 2 ] && st=edited
    jq -nc --arg id "c#$i" --arg st "$st" --arg at "2026-11-01T00:00:$(printf %02d "$i")Z" \
      '{id:$id,status:$st,reviewed_at:$at,reviewer:"a"}'
  done > "$OUT/tickets.jsonl"
  run exam_trust "$OUT"
  [ "$status" -eq 0 ]
  [[ "$output" == *"28/30"* ]]
  [[ "$output" == *"93%"* ]]
  [[ "$output" == *"can drop to sampling"* ]]
  sed -i.bak 's/"accepted"/"edited"/' "$OUT/tickets.jsonl"
  run exam_trust "$OUT"
  [[ "$output" == *"keep reviewing everything"* ]]
}

@test "igor exam rejects unknown subcommands and igor mine exam is wired" {
  run "$IGOR_ROOT/bin/igor" exam bogus
  [ "$status" -ne 0 ]
  [[ "$output" == *usage* ]]
}
