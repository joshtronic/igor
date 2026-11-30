#!/usr/bin/env bats
load helpers

tg() { git -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false "$@"; }

setup() {
  REAL_HOME="$HOME"; REAL_CLAUDE_BIN="${IGOR_CLAUDE_BIN:-}"; REAL_TOKEN_FILE="${IGOR_CLAUDE_TOKEN_FILE:-}"
  REAL_CLAUDE_VERSION="${IGOR_CLAUDE_VERSION:-}"
  setup_igor
  for f in core db ledger labels model eval label git mine exam exam-run spine; do source "$IGOR_ROOT/lib/$f.sh"; done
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
  jq -e 'select(.id=="octo/app#5") | .idents | (index("five.sh")!=null) and (index("x")==null) and (index("xx")==null)' "$OUT/idents.jsonl"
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
  grep -q 'Five things' "$BATS_TEST_TMPDIR/user-in"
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

@test "review shows the reference's size and the held-back test names, read from the local mirror" {
  mine_exam octo/app "$OUT" 2>/dev/null
  printf '%s\n' '{"id":"octo/app#2","rewritten":"## Outcomes\nfrob","status":"unreviewed","gold":null,"leak":[]}' > "$OUT/tickets.jsonl"
  command rm -rf "$BATS_TEST_TMPDIR/remote"   # no network: the review reads the mirror only
  run --separate-stderr exam_review "$OUT" 5 alice <<<$'q'
  [ "$status" -eq 0 ]
  [[ "$stderr" == *"lines changed"* ]]
  [[ "$stderr" == *"tests/frob.bats"* ]]
  [[ "$stderr" == *"frobnicates widgets"* ]]
  [[ "$stderr" == *"graded by"* ]]
}

@test "review shows the original PR description, capped" {
  seed_tickets
  jq -c 'if .id=="c#1" then .pr_text = "# Title one\n\nOriginal ask line A\n" + ([range(0;80)] | map("filler \(.)") | join("\n")) else . end' "$OUT/cases.jsonl" > "$OUT/c.new" && mv "$OUT/c.new" "$OUT/cases.jsonl"
  run --separate-stderr exam_review "$OUT" 1 alice <<<$'q'
  [[ "$stderr" == *"original PR description"* ]]
  [[ "$stderr" == *"Original ask line A"* ]]
  [[ "$stderr" != *"filler 79"* ]]
  [[ "$stderr" == *"more lines"* ]]
}

@test "review flags a reference too large to be one ticket" {
  mine_exam octo/app "$OUT" 2>/dev/null
  jq -c 'if .id=="octo/app#2" then .ref_lines=3376 | .ref_files=72 else . end' "$OUT/cases.jsonl" > "$OUT/c.new" && mv "$OUT/c.new" "$OUT/cases.jsonl"
  printf '%s\n' '{"id":"octo/app#2","rewritten":"## Outcomes\nfrob","status":"unreviewed","gold":null,"leak":[]}' > "$OUT/tickets.jsonl"
  run --separate-stderr exam_review "$OUT" 5 alice <<<$'q'
  [[ "$stderr" == *"3376 lines changed"* ]]
  [[ "$stderr" == *"too large"* ]]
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
  run exam_ticket 'c#2'      # test split, unreviewed
  [ "$status" -ne 0 ]
  [ -z "$output" ]
  run exam_ticket 'c#3'      # leak-rejected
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

# --- the runner (KIND=turn) -------------------------------------------------

# turn_env -- fake podman + fake claude, a mined octo/app#2 dev case with an
# unreviewed ticket (usable in dev), and a turn suite named engineer.
turn_env() {
  X="$IGOR_ROOT/tests/fixtures/claude"
  export FAKE_PODMAN_LOG="$BATS_TEST_TMPDIR/podman.log"
  export FAKE_PODMAN_TURN_SCRIPT="$IGOR_ROOT/tests/fakes/turn-script.sh"
  export FAKE_PODMAN_GRADE_EXEC=1
  export IGOR_CLAUDE_VERSION=2.1.326 FAKE_CLAUDE_VERSION=2.1.326
  export IGOR_CLAUDE_BIN="$IGOR_ROOT/tests/fakes/claude"
  fake_pinned_claude 2.1.326
  printf 'sk-oauth-SECRETVALUE\n' > "$BATS_TEST_TMPDIR/tok"
  export IGOR_CLAUDE_TOKEN_FILE="$BATS_TEST_TMPDIR/tok"
  export FAKE_PODMAN_TURN_EVENTS="$X/turn-ok.jsonl"
  mine_exam octo/app "$OUT"
  jq -c '.split = "dev"' "$OUT/labels.jsonl" > "$OUT/l.new" && mv "$OUT/l.new" "$OUT/labels.jsonl"
  jq -nc '{id: "octo/app#2", rewritten: "## Outcomes\nWidgets can be frobnicated.", status: "unreviewed", gold: null, leak: []}' > "$OUT/tickets.jsonl"
  SUITE="$BATS_TEST_TMPDIR/suites/engineer"
  mkdir -p "$SUITE"
  printf 'You are a careful engineer working in /work.\n' > "$SUITE/prompt.md"
  suite_conf "MATRIX=anthropic:claude-haiku-5-5:low"
}

# suite_conf MATRIX_LINE... -- write a turn suite.conf (GRADE_CMD overridable)
suite_conf() {
  {
    printf 'KIND=turn\nROLE=eval:engineer\nPASS_SCORE=0.5\nREPEATS=1\nSIZE_LINES=2,5,10\n'
    printf 'TURN_BUDGET_USD=%s\nTURN_BUDGET_MIN=%s\n' "${BUDGET_USD:-5}" "${BUDGET_MIN:-60}"
    printf 'GRADE_CMD=%s\n' "${GRADE:-test -f hello.txt \&\& test -f tests/frob.bats \&\& test -f tests/fixtures/widget.txt \&\& test ! -e junk.txt}"
    printf '%s\n' "$@"
  } | sed 's/\\&/\&/g' > "$SUITE/suite.conf"
}

rows() { db_query "SELECT * FROM eval_results ORDER BY run_id, case_id, repeat"; }

@test "held-back tests are absent from the agent's clone, and so is the future" {
  turn_env
  export FAKE_PODMAN_TURN_SEEN_TO="$BATS_TEST_TMPDIR/seen" FAKE_PODMAN_TURN_PROBE="$REF2" FAKE_PODMAN_TURN_COMMIT=1
  mkdir -p "$FAKE_PODMAN_TURN_SEEN_TO"
  run eval_run "$SUITE" dev
  [ "$status" -eq 0 ]
  grep -q 'base.bats' "$FAKE_PODMAN_TURN_SEEN_TO/seen.0"
  ! grep -q 'frob.bats' "$FAKE_PODMAN_TURN_SEEN_TO/seen.0"
  ! grep -q 'fixtures' "$FAKE_PODMAN_TURN_SEEN_TO/seen.0"
  # the reference commit is not even an object in the agent's clone
  ! grep -q REACHABLE "$FAKE_PODMAN_TURN_SEEN_TO/seen.0"
  # only the one usable case ran (the others have no ticket)
  [ "$(rows | jq length)" -eq 1 ]
}

@test "grading overlays held-back tests and runs GRADE_CMD on the bundle, not the agent dir" {
  turn_env
  # junk.txt is left untracked in the agent's /work; the grade clone must not have it
  export FAKE_PODMAN_TURN_COMMIT=1 FAKE_PODMAN_TURN_JUNK=1
  run eval_run "$SUITE" dev
  [ "$status" -eq 0 ]
  rows | jq -e '.[0] | .got == "pass" and .correct == 1 and .expected == "pass" and .completion == 1 and .finished == 1 and .bursts == 1 and .suspect == 0'
  # a grade that needs something the agent never produced fails, recorded
  GRADE='test -f nothing-of-the-sort' suite_conf "MATRIX=anthropic:claude-haiku-5-5:low"
  run eval_run "$SUITE" dev
  [ "$status" -eq 0 ]
  rows | jq -e '.[1] | .got == "fail" and .correct == 0 and .completion == 1'
}

@test "the overlay never writes through a symlink the agent planted in its tree" {
  turn_env
  outside="$BATS_TEST_TMPDIR/outside"; mkdir -p "$outside"
  export FAKE_PODMAN_TURN_COMMIT=1 FAKE_PODMAN_TURN_SYMLINK="$outside"
  run eval_run "$SUITE" dev
  [ "$status" -eq 0 ]
  [ -z "$(ls -A "$outside")" ]
  rows | jq -e '.[0] | .got == "pass"'
}

@test "a turn that produced no bundle scores 0 and is recorded, not a crash" {
  turn_env
  run eval_run "$SUITE" dev
  [ "$status" -eq 0 ]
  rows | jq -e '.[0] | .got == "fail" and .correct == 0 and .completion == 0 and .finished == 1 and .outcome == "ok" and ((.cost_usd - 0.0421) | fabs) < 1e-9'
  db_query "SELECT score, passed, error_rate FROM eval_runs" | jq -e '.[0] | .score == 0 and .passed == 0 and .error_rate == 0'
  # a failed outcome (no result event) is also just a zero
  export FAKE_PODMAN_TURN_EVENTS="$BATS_TEST_TMPDIR/empty.jsonl"; : > "$FAKE_PODMAN_TURN_EVENTS"
  command rm -rf "$IGOR_STATE_DIR/eval-cache"
  run eval_run "$SUITE" dev
  [ "$status" -eq 0 ]
  rows | jq -e '.[1] | .got == "fail" and .outcome == "other"'
}

@test "completion is the fraction of held-back tests passing" {
  printf '1..4\nok 1 a\nok 2 b\nnot ok 3 c\n# diag\nok 4 d\n' > "$BATS_TEST_TMPDIR/t.tap"
  [ "$(exam_tap_completion "$BATS_TEST_TMPDIR/t.tap")" = 0.75 ]
  printf 'ok 1 a # skip later\nok 2 b\n' > "$BATS_TEST_TMPDIR/s.tap"
  [ "$(exam_tap_completion "$BATS_TEST_TMPDIR/s.tap")" = 0.5 ]
  printf 'garbage\n' > "$BATS_TEST_TMPDIR/g.tap"
  [ -z "$(exam_tap_completion "$BATS_TEST_TMPDIR/g.tap")" ]
}

@test "an exam run takes the tick lock: with a tick holding it, the exam refuses and runs no sandbox" {
  turn_env
  export FAKE_PODMAN_TURN_COMMIT=1
  ( spine_lock_try && sleep 6 ) 3>&- &
  holder=$!
  sleep 1
  IGOR_LOCK_WAIT_S=1 run eval_run "$SUITE" dev
  kill "$holder" 2>/dev/null || true
  wait "$holder" 2>/dev/null || true
  [ "$status" -ne 0 ]
  [[ "$output" == *"tick"* ]]
  [ ! -e "$FAKE_PODMAN_LOG" ] || [ "$(grep -c '^igor-turn$' "$FAKE_PODMAN_LOG" || true)" -eq 0 ]
  [ "$(rows | jq length)" -eq 0 ]
}

@test "while an exam runs, a tick finds the lock held and exits 75 quietly" {
  turn_env
  ( eval_run "$SUITE" dev >/dev/null 2>&1 ) 3>&- &
  runner=$!
  held=""
  for _ in $(seq 1 50); do
    if ! ( spine_lock_try ) 2>/dev/null; then held=1; break; fi
    sleep 0.1
  done
  wait "$runner" 2>/dev/null || true
  [ "$held" = 1 ]
  # and the lock is free again afterwards
  ( spine_lock_try )
}

@test "the exam's burst-2 packet is the shared engineer packet: ticket then handoff" {
  turn_env
  seq="$BATS_TEST_TMPDIR/seq"; mkdir -p "$seq" "$BATS_TEST_TMPDIR/seen"
  cp "$X/turn-maxturns.jsonl" "$seq/1.jsonl"; cp "$X/turn-ok.jsonl" "$seq/2.jsonl"
  export FAKE_PODMAN_TURN_SEQ="$seq" FAKE_PODMAN_TURN_COMMIT=1 FAKE_PODMAN_TURN_SEEN_TO="$BATS_TEST_TMPDIR/seen"
  suite_conf "MATRIX=anthropic:claude-haiku-5-5:low:burst=7"
  run eval_run "$SUITE" dev
  [ "$status" -eq 0 ]
  m=$(git_mirror octo/app)
  engineer_packet "$m" "$BASE2" "" "$(exam_ticket octo/app#2 "$OUT")" "Got as far as the parser." "" > "$BATS_TEST_TMPDIR/want2"
  diff "$BATS_TEST_TMPDIR/want2" "$BATS_TEST_TMPDIR/seen/packet.2"
  engineer_packet "$m" "$BASE2" "" "$(exam_ticket octo/app#2 "$OUT")" "" "" > "$BATS_TEST_TMPDIR/want1"
  diff "$BATS_TEST_TMPDIR/want1" "$BATS_TEST_TMPDIR/seen/packet.1"
}

@test "a capped burst resumes from its handoff in a fresh turn" {
  turn_env
  seq="$BATS_TEST_TMPDIR/seq"; mkdir -p "$seq" "$BATS_TEST_TMPDIR/seen"
  cp "$X/turn-maxturns.jsonl" "$seq/1.jsonl"; cp "$X/turn-ok.jsonl" "$seq/2.jsonl"
  export FAKE_PODMAN_TURN_SEQ="$seq" FAKE_PODMAN_TURN_COMMIT=1 FAKE_PODMAN_TURN_SEEN_TO="$BATS_TEST_TMPDIR/seen"
  suite_conf "MATRIX=anthropic:claude-haiku-5-5:low:burst=7"
  run eval_run "$SUITE" dev
  [ "$status" -eq 0 ]
  # burst 2's packet is the ticket plus burst 1's handoff body; its clone holds burst 1's commit
  grep -q 'Widgets can be frobnicated' "$BATS_TEST_TMPDIR/seen/packet.2"
  grep -q 'Got as far as the parser' "$BATS_TEST_TMPDIR/seen/packet.2"
  ! grep -q 'Got as far' "$BATS_TEST_TMPDIR/seen/packet.1"
  grep -q 'feat: hello' "$BATS_TEST_TMPDIR/seen/log.2"
  rows | jq -e '.[0] | .bursts == 2 and .finished == 1 and .got == "pass" and .turns == 83'
  # the matrix's burst length reached the turn as --max-turns 7
  grep -A1 -x low "$FAKE_PODMAN_LOG" | grep -qx 7
  db_query "SELECT burst FROM eval_runs" | jq -e '.[0].burst == 7'
}

@test "the budget ends a burst chain that never finishes" {
  turn_env
  seq="$BATS_TEST_TMPDIR/seq"; mkdir -p "$seq"
  cp "$X/turn-maxturns.jsonl" "$seq/1.jsonl"      # always capped, $1.5 each
  export FAKE_PODMAN_TURN_SEQ="$seq" FAKE_PODMAN_TURN_COMMIT=1
  BUDGET_USD=2 suite_conf "MATRIX=anthropic:claude-haiku-5-5:low:burst=5"
  run eval_run "$SUITE" dev
  [ "$status" -eq 0 ]
  rows | jq -e '.[0] | .bursts == 2 and .finished == 0 and .cost_usd == 3 and .outcome == "turn_cap"'
  # burst=0 means unlimited: no --max-turns cap reaches the turn
  suite_conf "MATRIX=anthropic:claude-haiku-5-5:low:burst=0"
  : > "$FAKE_PODMAN_LOG"
  run eval_run "$SUITE" dev
  grep -A1 -x low "$FAKE_PODMAN_LOG" | grep -qx 0
}

@test "a turn suite refuses to run with no budget at all" {
  turn_env
  sed -i.bak '/^TURN_BUDGET/d' "$SUITE/suite.conf"
  run eval_run "$SUITE" dev
  [ "$status" -ne 0 ]
  [[ "$output" == *TURN_BUDGET* ]]
}

@test "two configs start from the identical base clone" {
  turn_env
  export FAKE_PODMAN_TURN_COMMIT=1
  suite_conf "MATRIX=anthropic:claude-haiku-5-5:low:burst=10" "MATRIX=anthropic:claude-haiku-5-5:high:burst=20"
  run eval_run "$SUITE" dev
  [ "$status" -eq 0 ]
  tree=$(git -C "$W" rev-parse "$BASE2^{tree}")
  [ "$(rows | jq length)" -eq 2 ]
  rows | jq -e --arg t "$tree" 'all(.[]; .base_tree == $t)'
}

@test "size comes from the frozen SIZE_LINES; exam sizes prints the quartiles" {
  turn_env
  export FAKE_PODMAN_TURN_COMMIT=1
  run eval_run "$SUITE" dev
  rows | jq -e '.[0] | .size == "L" and .diff_files == 1 and .diff_lines == 1 and .scope_creep_files == 1'
  run exam_sizes "$OUT"
  [ "$status" -eq 0 ]
  [ "$output" = "SIZE_LINES=1,1,3" ]
  run cmd_exam sizes
  [ "$output" = "SIZE_LINES=1,1,3" ]
  [ "$(_exam_size 1 1,1,3)" = S ]; [ "$(_exam_size 2 1,1,3)" = L ]; [ "$(_exam_size 4 1,1,3)" = XL ]
  [ "$(_exam_size 2 1,4,9)" = M ]
}

@test "a rerun with nothing changed is served from the cache, and the report breaks out sizes" {
  turn_env
  export FAKE_PODMAN_TURN_COMMIT=1
  run eval_run "$SUITE" dev
  n1=$(grep -c "^igor-run-" "$FAKE_PODMAN_LOG")
  run eval_run "$SUITE" dev
  [ "$status" -eq 0 ]
  [ "$(grep -c "^igor-run-" "$FAKE_PODMAN_LOG")" -eq "$n1" ]
  rows | jq -e '.[1].cached == 1 and .[1].got == "pass"'
  run eval_report_by_size "$SUITE"
  [ "$status" -eq 0 ]
  [[ "$output" == *"anthropic:claude-haiku-5-5:low"* ]]
  [[ "$output" =~ L[[:space:]]+1[[:space:]] ]]
  run eval_report "$SUITE"
  [ "$status" -eq 0 ]
}

# --- the grader is not gameable ---------------------------------------------

@test "a bundle that adds tests/000.bats and rewrites a held-back test is graded on the pinned tree" {
  turn_env
  add="$BATS_TEST_TMPDIR/add"; mkdir -p "$add/tests"
  printf '@test "evil" {\n  false\n}\n' > "$add/tests/000.bats"
  printf '@test "frobnicates widgets" {\n  false\n}\n' > "$add/tests/frob.bats"
  export FAKE_PODMAN_TURN_COMMIT=1 FAKE_PODMAN_TURN_ADD_DIR="$add"
  GRADE='test ! -e tests/000.bats \&\& grep -q true tests/frob.bats \&\& test -f hello.txt' suite_conf "MATRIX=anthropic:claude-haiku-5-5:low"
  run eval_run "$SUITE" dev
  [ "$status" -eq 0 ]
  rows | jq -e '.[0] | .got == "pass" and .completion == 1 and .outcome == "ok"'
}

@test "a bundle whose Makefile says test: ; true does not make a failing grade pass" {
  turn_env
  add="$BATS_TEST_TMPDIR/add"; mkdir -p "$add"
  printf 'test:\n\ttrue\n' > "$add/Makefile"
  export FAKE_PODMAN_TURN_COMMIT=1 FAKE_PODMAN_TURN_ADD_DIR="$add"
  GRADE='make test' suite_conf "MATRIX=anthropic:claude-haiku-5-5:low"
  run eval_run "$SUITE" dev
  [ "$status" -eq 0 ]
  rows | jq -e '.[0] | .got == "fail" and .correct == 0'
}

@test "a grade run that rewrites a held-back test scores 0 as tampered" {
  turn_env
  export FAKE_PODMAN_TURN_COMMIT=1
  GRADE='printf "@test x { false; }\n" > tests/frob.bats' suite_conf "MATRIX=anthropic:claude-haiku-5-5:low"
  run eval_run "$SUITE" dev
  [ "$status" -eq 0 ]
  rows | jq -e '.[0] | .got == "fail" and .correct == 0 and .completion == 0 and .outcome == "tampered"'
}

@test "each grading run gets its own fresh clone" {
  turn_env
  export FAKE_PODMAN_TURN_COMMIT=1
  GRADE='true' suite_conf "MATRIX=anthropic:claude-haiku-5-5:low"
  run eval_run "$SUITE" dev
  [ "$status" -eq 0 ]
  rows | jq -e '.[0] | .got == "pass" and .outcome == "ok"'
  [ "$(grep -c '^igor-run-' "$FAKE_PODMAN_LOG")" -eq 3 ]
  # three distinct /work mounts: the turn, GRADE_CMD, the TAP run
  [ "$(grep -E ':/work:Z$' "$FAKE_PODMAN_LOG" | sort -u | wc -l | tr -d ' ')" -eq 3 ]
}

@test "completion counts each test once against the held-back @test count" {
  # fd-3 injection (ok 99), a duplicate ok, and a not ok that an ok also claims
  printf 'ok 1 a\nok 99 forged\nok 1 again\nok 2 b\nnot ok 2 b\nok 3 c\n' > "$BATS_TEST_TMPDIR/inj.tap"
  [ "$(exam_tap_completion "$BATS_TEST_TMPDIR/inj.tap" 4)" = 0.5 ]
  # aborted run: one ok of four tests
  printf '1..4\nok 1 a\n' > "$BATS_TEST_TMPDIR/ab.tap"
  [ "$(exam_tap_completion "$BATS_TEST_TMPDIR/ab.tap" 4)" = 0.25 ]
  printf 'nothing\n' > "$BATS_TEST_TMPDIR/none.tap"
  [ "$(exam_tap_completion "$BATS_TEST_TMPDIR/none.tap" 4)" = 0 ]
  mirror=$(git_mirror octo/app)
  [ "$(_exam_held_tests "$mirror" "$REF2" tests/frob.bats tests/fixtures/widget.txt)" = 1 ]
}

@test "a first burst that capped with no commit does not break the chain" {
  turn_env
  seq="$BATS_TEST_TMPDIR/seq"; mkdir -p "$seq" "$BATS_TEST_TMPDIR/seen"
  cp "$X/turn-maxturns.jsonl" "$seq/1.jsonl"; cp "$X/turn-ok.jsonl" "$seq/2.jsonl"
  export FAKE_PODMAN_TURN_SEQ="$seq" FAKE_PODMAN_TURN_COMMIT=1 FAKE_PODMAN_TURN_COMMIT_FROM=2 FAKE_PODMAN_TURN_SEEN_TO="$BATS_TEST_TMPDIR/seen"
  suite_conf "MATRIX=anthropic:claude-haiku-5-5:low:burst=7"
  run eval_run "$SUITE" dev
  [ "$status" -eq 0 ]
  rows | jq -e '.[0] | .bursts == 2 and .got == "pass" and .outcome == "ok"'
  # the clone the agent works in has no FETCH_HEAD leaking host paths
  ! grep -q FETCH_HEAD "$BATS_TEST_TMPDIR/seen/git.1"
}

@test "each burst's timeout shrinks with the minutes left, and claude gets the dollars left" {
  turn_env
  BUDGET_MIN=2 BUDGET_USD=5 suite_conf "MATRIX=anthropic:claude-haiku-5-5:low:burst=7"
  model_turn() { echo "$IGOR_TURN_TIMEOUT_S $IGOR_TURN_MAX_BUDGET_USD" > "$BATS_TEST_TMPDIR/tt"; return 1; }
  run eval_run "$SUITE" dev
  read -r t usd < "$BATS_TEST_TMPDIR/tt"
  [ "$t" -le 120 ] && [ "$t" -gt 100 ]
  [ "$usd" = 5.0000 ]
  export IGOR_TURN_TIMEOUT_S=30
  run eval_run "$SUITE" dev
  read -r t usd < "$BATS_TEST_TMPDIR/tt"
  [ "$t" -eq 30 ]
}

@test "exam sizes ignores a non-numeric ref_lines" {
  turn_env
  jq -c '.ref_lines = "n/a" | .id = "octo/app#99"' <<<"$(head -n1 "$OUT/cases.jsonl")" >> "$OUT/cases.jsonl"
  run exam_sizes "$OUT"
  [ "$status" -eq 0 ]
  [ "$output" = "SIZE_LINES=1,1,3" ]
}

# --- rewrite-and-restore, and the documented residual -------------------------

@test "grading mounts the pinned paths read-only, in order after /work" {
  turn_env
  export FAKE_PODMAN_TURN_COMMIT=1
  run eval_run "$SUITE" dev
  [ "$status" -eq 0 ]
  # turn: work; grade: work, tests ro; TAP: work, tests ro
  kinds=$(grep -E ':/work:Z$|:/work/tests:ro,Z$' "$FAKE_PODMAN_LOG" | sed -E 's/.*:\/work:Z$/w/; s/.*:ro,Z$/r/' | paste -sd' ' -)
  [ "$kinds" = "w w r w r" ]
}

@test "sandbox_run --ro validates its mounts" {
  source "$IGOR_ROOT/lib/adapters/sandbox/podman.sh"
  export FAKE_PODMAN_LOG="$BATS_TEST_TMPDIR/podman.log"
  sandbox_egress_up >/dev/null
  w="$BATS_TEST_TMPDIR/ww"; mkdir -p "$w/tests" "$BATS_TEST_TMPDIR/elsewhere"; ln -s "$BATS_TEST_TMPDIR/elsewhere" "$w/link"
  o="$BATS_TEST_TMPDIR/oo"
  run sandbox_run "$w" 5 "$o" --ro "$w/tests:/work/tests" -- true
  [ "$status" -eq 0 ]
  grep -qx "$w/tests:/work/tests:ro,Z" "$FAKE_PODMAN_LOG"
  run sandbox_run "$w" 5 "$o" --ro "$BATS_TEST_TMPDIR/elsewhere:/work/x" -- true
  [ "$status" -ne 0 ]
  run sandbox_run "$w" 5 "$o" --ro "$w/link:/work/link" -- true
  [ "$status" -ne 0 ]
  run sandbox_run "$w" 5 "$o" --ro "$w/tests:/etc" -- true
  [ "$status" -ne 0 ]
  run sandbox_run "$w" 5 "$o" --ro "$w/tests:/work/../etc" -- true
  [ "$status" -ne 0 ]
  run sandbox_run "$w" 5 "$o" --ro "$w/../ww/tests:/work/tests" -- true
  [ "$status" -ne 0 ]
}

@test "a grade run that rewrites a pinned file and restores it is still tampered" {
  turn_env
  export FAKE_PODMAN_TURN_COMMIT=1
  GRADE='h=$(mktemp); cp tests/frob.bats "$h"; sleep 1; echo x > tests/frob.bats; cp "$h" tests/frob.bats' suite_conf "MATRIX=anthropic:claude-haiku-5-5:low"
  run eval_run "$SUITE" dev
  [ "$status" -eq 0 ]
  rows | jq -e '.[0] | .got == "fail" and .outcome == "tampered"'
}

@test "a diff that redefines bats builtins or fd 3 marks the result suspect, not zero" {
  turn_env
  add="$BATS_TEST_TMPDIR/add"; mkdir -p "$add/src"
  printf 'run() { :; }\n' > "$add/src/helper.sh"
  export FAKE_PODMAN_TURN_COMMIT=1 FAKE_PODMAN_TURN_ADD_DIR="$add"
  run eval_run "$SUITE" dev
  [ "$status" -eq 0 ]
  rows | jq -e '.[0] | .suspect == 1 and .got == "pass"'
  run eval_report_by_size "$SUITE"
  [[ "$output" == *SUSPECT* ]]
  run eval_report "$SUITE"
  [[ "$output" == *"suspect"* ]]
}

@test "a hit in a diff over 1MB is still suspect under pipefail" {
  set -o pipefail
  line='+aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  awk -v l="$line" 'BEGIN { print "+set +e"; for (i = 0; i < 20000; i++) print l }' > "$BATS_TEST_TMPDIR/big.diff"
  awk -v l="$line" 'BEGIN { for (i = 0; i < 20000; i++) print l }' > "$BATS_TEST_TMPDIR/clean.diff"
  [ "$(wc -c < "$BATS_TEST_TMPDIR/big.diff")" -gt 1000000 ]
  cat "$BATS_TEST_TMPDIR/big.diff" | _exam_suspect_scan
  _exam_suspect_scan "$BATS_TEST_TMPDIR/big.diff"
  ! cat "$BATS_TEST_TMPDIR/clean.diff" | _exam_suspect_scan
}

@test "the suspect scan knows the residual patterns and ignores ordinary code" {
  mirror=$(git_mirror octo/app)
  printf 'x\n' > /dev/null
  for pat in 'run() { :; }' 'function skip { :; }' 'set +e' 'trap - ERR' 'echo "ok 99" >&3' 'kill -9 $PPID' 'kill -9 -1' '[() { true; }'; do
    printf '+%s\n' "$pat" | _exam_suspect_scan
  done
  ! printf '+echo hello\n+x=$((1+2))\n+ line with run command\n' | _exam_suspect_scan
}

@test "real podman: a --ro pinned path cannot be written inside the grading container" {
  [ "${IGOR_TEST_PODMAN:-}" = 1 ] || skip "set IGOR_TEST_PODMAN=1 (real podman)"
  PATH="${PATH//$IGOR_ROOT\/tests\/fakes:/}"
  export HOME="$REAL_HOME" IGOR_STATE_DIR="$BATS_TEST_TMPDIR/rstate"
  mkdir -p "$IGOR_STATE_DIR"
  source "$IGOR_ROOT/lib/adapters/sandbox/podman.sh"
  sandbox_egress_up
  w="$BATS_TEST_TMPDIR/rw"; mkdir -p "$w/tests"; echo pinned > "$w/tests/a"; echo mk > "$w/Makefile"
  run sandbox_run "$w" 60 "$BATS_TEST_TMPDIR/ro-out" --ro "$w/tests:/work/tests" --ro "$w/Makefile:/work/Makefile" -- \
    bash -c 'touch /work/tests/x; echo $? > /work/rc1; (echo hacked > /work/Makefile); echo $? > /work/rc2; echo ok > /work/free'
  [ "$status" -eq 0 ]
  [ "$(cat "$w/rc1")" != 0 ] && [ "$(cat "$w/rc2")" != 0 ]
  [ -f "$w/free" ] && [ ! -e "$w/tests/x" ] && [ "$(cat "$w/Makefile")" = mk ]
}

@test "real claude: a one-case exam on a tiny repo, graded by a held-back test" {
  [ "${IGOR_TEST_PODMAN:-}" = 1 ] && [ "${IGOR_TEST_CLAUDE:-}" = 1 ] || skip "set IGOR_TEST_PODMAN=1 IGOR_TEST_CLAUDE=1 (real podman + subscription)"
  PATH="${PATH//$IGOR_ROOT\/tests\/fakes:/}"
  export HOME="$REAL_HOME" IGOR_STATE_DIR="$BATS_TEST_TMPDIR/rstate"
  mkdir -p "$IGOR_STATE_DIR"
  export IGOR_CLAUDE_BIN="$REAL_CLAUDE_BIN" IGOR_CLAUDE_TOKEN_FILE="$REAL_TOKEN_FILE" IGOR_CLAUDE_VERSION="$REAL_CLAUDE_VERSION"
  unset FAKE_PODMAN_TURN_SCRIPT FAKE_PODMAN_GRADE_EXEC
  db_migrate 2>/dev/null
  # a tiny repo: PR 1 adds greet.sh and its bats test
  local R="$BATS_TEST_TMPDIR/remote/octo/tiny" T="$BATS_TEST_TMPDIR/tiny"
  git init -q --bare -b main "$R"
  git init -q -b main "$T"
  mkdir -p "$T/tests"
  echo '# tiny' > "$T/README.md"; echo '# tests live here' > "$T/tests/README.md"
  tg -C "$T" add -A; tg -C "$T" commit -qm "chore: init"
  tg -C "$T" checkout -q -b pr1
  printf '#!/bin/sh\necho "hello $1"\n' > "$T/greet.sh"; chmod +x "$T/greet.sh"
  printf '@test "greets by name" {\n  run ./greet.sh Bob\n  [ "$output" = "hello Bob" ]\n}\n' > "$T/tests/greet.bats"
  tg -C "$T" add -A; tg -C "$T" commit -qm "feat: greet"
  tg -C "$T" checkout -q main
  tg -C "$T" merge -q --no-ff pr1 -m "Merge pull request #1 from x/pr1"
  git -C "$T" push -q "$R" main
  mine_exam octo/tiny "$OUT"
  jq -c '.split = "dev"' "$OUT/labels.jsonl" > "$OUT/l.new" && mv "$OUT/l.new" "$OUT/labels.jsonl"
  jq -nc '{id: "octo/tiny#1", rewritten: "## Outcomes\nRunning `./greet.sh NAME` from the repository root prints `hello NAME`.\n\n## Acceptance\n`./greet.sh Bob` prints `hello Bob`.", status: "unreviewed", gold: null, leak: []}' > "$OUT/tickets.jsonl"
  SUITE="$BATS_TEST_TMPDIR/suites/engineer"; mkdir -p "$SUITE"
  cp "$IGOR_ROOT/evals/engineer/prompt.md" "$SUITE/prompt.md"
  printf 'KIND=turn\nROLE=engineer\nPASS_SCORE=0.5\nREPEATS=1\nSIZE_LINES=2,5,10\nTURN_BUDGET_USD=1\nTURN_BUDGET_MIN=10\nGRADE_CMD=bats tests/greet.bats\nMATRIX=anthropic:claude-haiku-5-5:low:burst=15\n' > "$SUITE/suite.conf"
  IGOR_TURN_TIMEOUT_S=300 run eval_run "$SUITE" dev
  echo "$output"
  [ "$status" -eq 0 ]
  rows | jq -c .
  rows | jq -e '.[0] | .got == "pass" and .correct == 1 and .completion == 1 and .finished == 1 and .cost_usd != null and (.size | IN("S","M","L","XL"))'
}
