#!/usr/bin/env bash
# lib/exam-run.sh -- the exam runner: KIND=turn eval suites. Each case replays
# a merged PR: an agent works the (solution-free) ticket in the sandbox from a
# clone at base_sha, and the result is graded by tests held back from it.
#
# A turn suite's suite.conf adds to the usual keys:
#   GRADE_CMD       the shell command that grades a tree (exit 0 = pass), run in
#                   the sandbox on a fresh clone of the agent's branch with the
#                   held-back files overlaid from the reference commit
#   TURN_BUDGET_USD / TURN_BUDGET_MIN   the per-item safety budget that ends a
#                   chain of capped bursts (at least one is required)
#   SIZE_LINES=a,b,c    S/M/L/XL cut points on the reference's lines changed
#   GRADE_TIMEOUT_S     (default 600)
#   GRADE_PIN       paths restored from the reference before grading, default
#                   "Makefile tests/" (a trailing / is a whole tree: the agent's
#                   files under it are deleted, the reference's written back).
#                   Only the agent's non-test code is graded.
# and its MATRIX entries may end in :burst=N, the --max-turns of one burst
# (0 = unlimited). A burst cut off by the cap continues in a fresh turn whose
# packet is the ticket plus the previous handoff, from a fresh clone holding
# the work so far, until the agent reports done or the budget runs out.
#
# Budgets: TURN_BUDGET_MIN bounds each burst's timeout (min of IGOR_TURN_TIMEOUT_S
# and the minutes left), and the dollars left go to claude as --max-budget-usd
# (IGOR_TURN_MAX_BUDGET_USD), so a burst cannot run far past either budget; a
# burst that hits the dollar cap ends the chain (outcome budget). The cap is
# claude's own metering, so it can overshoot by one in-flight request.
#
# Trust: the agent's /work and /out are hostile after every run. The host never
# runs git in them. The agent's commits come back only as a bundle imported
# into the harness's mirror; the agent's clone is built from just the history
# up to base_sha (the future is not an object in it); grading uses a FRESH clone
# of the imported branch for each sandbox run (the GRADE_CMD run and the TAP
# run share nothing), with the pinned paths and the held-back files restored
# from the reference; after each run every pinned blob is re-hashed on the host
# (no-follow) against the reference and any mismatch or missing file scores 0
# (outcome tampered). What the grader prints is read from the sandbox's
# host-captured output, capped. No credentials reach a grading run.
# The pinned paths are also mounted read-only inside the grading container
# (sandbox_run --ro), and each pinned file's inode and ctime are compared
# after the run, so rewrite-and-restore cannot hide behind the hash check.
# Completion's denominator is the @test count of the held-back files at the
# reference, each test number counts once, and a `not ok N` beats an `ok N`
# (code under test can write to bats' fd 3).
#
# Residual, accepted and flagged: the agent's own code runs inside the graded
# tests, so it can still redefine bats builtins (`[`, run, skip), `set +e`,
# `trap - ERR`, write to fd 3, or kill $PPID / -1 and fake a pass or a TAP
# line. Pinning cannot stop that. A host-side scan of the agent's diff (data
# only, from the imported bundle) records suspect=1 on a hit; the result is
# still scored normally and the reports count suspects for the operator.
#
# Result columns (migration 011): completion = TAP ok lines / total lines from
# running bats over the held-back test files; finished = the agent reported
# STATUS done before any cap or budget; scope_creep_files = files the agent
# changed outside the reference's file set; base_tree = the tree every config
# of a case starts from (matched baseline).

# exam_tap_completion FILE [TOTAL] -- passing tests / TOTAL from TAP lines. Each
# test number 1..TOTAL counts at most once; a "# skip" ok does not pass, and any
# `not ok N` fails N even if an `ok N` also appears. Without TOTAL the
# denominator is the distinct numbers seen. Prints nothing when the denominator
# is 0.
exam_tap_completion() {
  awk -v total="${2:-}" '
    function num(s) { sub(/^(not )?ok +/, "", s); return s + 0 }
    /^ok [0-9]+/ { n = num($0); seen[n] = 1; if ($0 !~ /# [Ss][Kk][Ii][Pp]/) good[n] = 1 }
    /^not ok [0-9]+/ { n = num($0); seen[n] = 1; bad[n] = 1 }
    END {
      if (total == "") { for (k in seen) total++ }
      if (total + 0 == 0) exit
      for (k in good) if (!(k in bad) && k >= 1 && k <= total) o++
      printf "%.4g\n", o / total
    }' "$1"
}

# exam_sizes DATA_DIR -- the SIZE_LINES line from the mined cases' quartiles
# (nearest rank) of lines changed. The operator freezes it in suite.conf.
exam_sizes() {
  [ -s "$1/cases.jsonl" ] || die "no cases in $1; run igor mine exam first"
  jq -r 'select(.ref_lines | type == "number") | .ref_lines' "$1/cases.jsonl" | sort -n | awk '
    { a[NR] = $1 }
    END { for (i = 1; i <= 3; i++) { k = int(NR * i / 4); if (k < NR * i / 4) k++; if (k < 1) k = 1; q[i] = a[k] }
          printf "SIZE_LINES=%d,%d,%d\n", q[1], q[2], q[3] }'
}

# _exam_size LINES A,B,C -- S, M, L or XL (at or below each cut point); empty
# when there are no usable thresholds.
_exam_size() {
  local lines="$1" a b c
  IFS=, read -r a b c <<<"$2"
  [[ "$lines" =~ ^[0-9]+$ && "$a" =~ ^[0-9]+$ && "$b" =~ ^[0-9]+$ && "$c" =~ ^[0-9]+$ ]] || return 0
  if [ "$lines" -le "$a" ]; then echo S
  elif [ "$lines" -le "$b" ]; then echo M
  elif [ "$lines" -le "$c" ]; then echo L
  else echo XL; fi
}

# exam_turn_items DIR DATA SPLIT OUT -- the split's cases that may run (a usable
# ticket), as {id, answer, case} lines.
exam_turn_items() {
  local dir="$1" data="$2" split="$3" out="$4" item id
  : > "$out"
  while IFS= read -r item; do
    id=$(jq -r .id <<<"$item")
    if exam_case_usable "$id" "$split" "$data"; then printf '%s\n' "$item" >> "$out"
    else log "exam $(basename "$dir"): skipping $id (no usable ticket in $split)"; fi
  done < <(jq -cn --slurpfile c "$data/cases.jsonl" --slurpfile l "$data/labels.jsonl" --arg s "$split" '
    $l[] | select(.split == $s) as $lab
    | ($c[] | select(.id == $lab.id)) as $case
    | {id: $lab.id, answer: $lab.answer, case: $case}')
}

# exam_turn_prepare DIR -- check the suite's turn settings, bring the sandbox up.
exam_turn_prepare() {
  local dir="$1" b
  # An exam shares the sandbox network and the harness's checkouts with ticks:
  # take the tick lock (waiting up to IGOR_LOCK_WAIT_S) for the life of this process.
  if [ -z "${IGOR_LOCK_HELD:-}" ] && ! spine_lock_wait; then
    die "a tick holds the lock; the exam runs sandboxes and must not overlap one. Try again when it finishes (IGOR_LOCK_WAIT_S sets how long to wait)"
  fi
  [ -n "$(_eval_conf "$dir" GRADE_CMD)" ] || die "suite $(basename "$dir"): GRADE_CMD is required"
  if [ -z "$(_eval_conf "$dir" TURN_BUDGET_USD)" ] && [ -z "$(_eval_conf "$dir" TURN_BUDGET_MIN)" ]; then
    die "suite $(basename "$dir"): set TURN_BUDGET_USD or TURN_BUDGET_MIN (a capped burst chain needs an end)"
  fi
  b=$(_eval_conf "$dir" TURN_BUDGET_USD)
  [ -z "$b" ] || [[ "$b" =~ ^[0-9]*\.?[0-9]+$ ]] || die "TURN_BUDGET_USD must be a number, got '$b'"
  b=$(_eval_conf "$dir" TURN_BUDGET_MIN)
  [ -z "$b" ] || [[ "$b" =~ ^[0-9]+$ ]] || die "TURN_BUDGET_MIN must be whole minutes, got '$b'"
  b=$(_eval_conf "$dir" SIZE_LINES)
  [ -z "$b" ] || [[ "$b" =~ ^[0-9]+,[0-9]+,[0-9]+$ ]] || die "SIZE_LINES must be three numbers a,b,c, got '$b'"
  _exam_pins "$dir" > /dev/null || die "suite $(basename "$dir"): GRADE_PIN has an unsafe path"
  declare -F sandbox_run >/dev/null || source "${IGOR_ROOT:-$(igor_root)}/lib/adapters/sandbox/podman.sh"
  sandbox_egress_up api.anthropic.com || die "exam: the sandbox network is not up"
  sandbox_secret_sync || die "exam: cannot sync the sandbox credential"
}

# _exam_clone MIRROR REV DIR -- a new clone of the mirror holding only the
# history reachable from REV (a branch or sha), detached at it, bot identity,
# no remotes. The case's future (the reference commits) is not in it.
_exam_clone() {
  local m="$1" rev="$2" dir="$3" sha tmpref rc=0
  sha=$(_git -C "$m" rev-parse -q --verify "$rev^{commit}") || { log "exam: unknown rev $rev"; return 1; }
  tmpref="refs/igor/exam/clone-$$-$RANDOM"
  _git -C "$m" update-ref "$tmpref" "$sha" || return 1
  if _git init -q "$dir"; then
    _git -C "$dir" fetch -q --no-tags --no-write-fetch-head "$m" "+$tmpref:refs/exam/rev" || rc=1
  else rc=1; fi
  _git -C "$m" update-ref -d "$tmpref"
  [ "$rc" -eq 0 ] || return 1
  _git -C "$dir" checkout -q --detach "$sha" || return 1
  command rm -f "$dir/.git/FETCH_HEAD"
  _git -C "$dir" config user.name "${IGOR_GIT_NAME:-igor}"
  _git -C "$dir" config user.email "${IGOR_GIT_EMAIL:-igor@localhost}"
}

# _exam_pins DIR -- the suite's GRADE_PIN paths, one per line (default
# "Makefile tests/"); fails on an absolute or ..-bearing path.
_exam_pins() {
  local pins p
  pins=$(_eval_conf "$1" GRADE_PIN); pins=${pins:-Makefile tests/}
  for p in $pins; do
    case "$p" in
      /*|..|../*|*/..|*/../*) return 1 ;;
    esac
    printf '%s\n' "$p"
  done
}

# _exam_pin_list MIRROR REF OUT DIR HELD... -- OUT gets every regular file the
# grader pins, one path per line: the blobs under each GRADE_PIN path at REF
# plus the held-back files (sorted, unique).
_exam_pin_list() {
  local m="$1" ref="$2" out="$3" dir="$4" p mode
  shift 4
  : > "$out.raw"
  while IFS= read -r p; do
    _git -C "$m" -c core.quotePath=false ls-tree -r "$ref" -- "$p" \
      | awk -F'\t' '{ split($1, a, " "); if ((a[1] == "100644" || a[1] == "100755") && substr($2, 1, 1) != "\"") print $2 }' >> "$out.raw"
  done < <(_exam_pins "$dir")
  for p in "$@"; do
    case "$p" in
      ""|/*|..|../*|*/..|*/../*) log "exam: refusing held-back path '$p'"; return 1 ;;
    esac
    mode=$(_git -C "$m" ls-tree -z "$ref" -- "$p" | head -c 6)
    if [ "$mode" = 100644 ] || [ "$mode" = 100755 ]; then printf '%s\n' "$p" >> "$out.raw"
    else log "exam: held-back path $p is not a regular file at the reference; skipped"; fi
  done
  LC_ALL=C sort -u "$out.raw" > "$out"
  command rm -f "$out.raw"
}

# _exam_walk DIR PATH -- unlink anything on PATH's parent chain that is a
# symlink or a non-directory, creating real directories where missing (so a
# write lands strictly inside DIR).
_exam_walk() {
  local cur="$1" p="$2" d comp
  local -a comps
  d="${p%/*}"
  [ "$d" != "$p" ] || return 0
  IFS=/ read -ra comps <<<"$d"
  for comp in "${comps[@]}"; do
    cur="$cur/$comp"
    if [ -L "$cur" ] || { [ -e "$cur" ] && [ ! -d "$cur" ]; }; then command rm -f -- "$cur"; fi
    [ -d "$cur" ] || mkdir -- "$cur" || return 1
  done
}

# _exam_overlay MIRROR REF CLONE LISTFILE -- write each listed path's blob at
# REF into CLONE. The clone holds the agent's tree, so nothing is written
# through anything it planted: _exam_walk clears the parent chain and the
# target itself is unlinked before it is written.
_exam_overlay() {
  local m="$1" ref="$2" dir="$3" p mode target
  while IFS= read -r p; do
    [ -n "$p" ] || continue
    mode=$(_git -C "$m" ls-tree -z "$ref" -- "$p" | head -c 6)
    _exam_walk "$dir" "$p" || return 1
    target="$dir/$p"
    if [ -d "$target" ] && [ ! -L "$target" ]; then command rm -rf -- "$target"; else command rm -f -- "$target"; fi
    _git -C "$m" cat-file blob "$ref:$p" > "$target" || return 1
    if [ "$mode" = 100755 ]; then chmod 755 "$target"; fi
  done < "$4"
}

# _exam_prepare_grade MIRROR REV REF DIR LISTFILE PINSDIR -- a fresh clone of REV
# with each GRADE_PIN path removed and the listed blobs written back from REF.
_exam_prepare_grade() {
  local m="$1" rev="$2" ref="$3" gdir="$4" list="$5" suitedir="$6" p target
  _exam_clone "$m" "$rev" "$gdir" || return 1
  while IFS= read -r p; do
    p="${p%/}"
    _exam_walk "$gdir" "$p" || return 1
    target="$gdir/$p"
    if [ -d "$target" ] && [ ! -L "$target" ]; then command rm -rf -- "$target"; else command rm -f -- "$target"; fi
  done < <(_exam_pins "$suitedir")
  _exam_overlay "$m" "$ref" "$gdir" "$list"
}

# _exam_verify MIRROR REF DIR LISTFILE -- every listed file in DIR is a regular
# file reached through real directories and hashes to its blob at REF.
_exam_verify() {
  local m="$1" ref="$2" gdir="$3" p cur comp want got
  local -a comps
  while IFS= read -r p; do
    [ -n "$p" ] || continue
    cur="$gdir"
    if [ "$p" != "${p%/*}" ]; then
      IFS=/ read -ra comps <<<"${p%/*}"
      for comp in "${comps[@]}"; do
        cur="$cur/$comp"
        { [ -d "$cur" ] && [ ! -L "$cur" ]; } || { log "exam: pinned path $p is gone or redirected"; return 1; }
      done
    fi
    { [ -f "$gdir/$p" ] && [ ! -L "$gdir/$p" ]; } || { log "exam: pinned file $p is missing or not a regular file"; return 1; }
    want=$(_git -C "$m" rev-parse "$ref:$p") || return 1
    got=$(_git -C "$m" hash-object --no-filters -- "$gdir/$p") || return 1
    [ "$want" = "$got" ] || { log "exam: pinned file $p was modified during grading"; return 1; }
  done < "$4"
}

# _exam_held_tests MIRROR REF PATH... -- the number of @test lines in the held-back
# .bats files at REF (read as data from the reference, never from the agent).
_exam_held_tests() {
  local m="$1" ref="$2" p c total=0
  shift 2
  for p in "$@"; do
    case "$p" in *.bats) ;; *) continue ;; esac
    c=$(_git -C "$m" cat-file blob "$ref:$p" 2>/dev/null | grep -cE '^[[:space:]]*@test[[:space:]]' || true)
    total=$((total + ${c:-0}))
  done
  printf '%s\n' "$total"
}

# _exam_capture FILE CAP CMD... -- run CMD with stdout+stderr into FILE (first
# CAP bytes), draining the rest so a chatty grader is never SIGPIPEd; returns
# CMD's status.
_exam_capture() {
  local f="$1" cap="$2" rc
  shift 2
  command rm -f "$f.rc"
  { rc=0; "$@" 2>&1 || rc=$?; echo "$rc" > "$f.rc"; } | { head -c "$cap" > "$f"; cat > /dev/null; }
  rc=$(cat "$f.rc" 2>/dev/null) || rc=1
  [[ "$rc" =~ ^[0-9]+$ ]] || rc=1
  return "$rc"
}

# _exam_stat FILE -- "INODE CTIME" (GNU stat or BSD stat).
_exam_stat() {
  if stat -c '%i %Z' "$1" 2>/dev/null; then return 0; fi
  stat -f '%i %c' "$1"
}

# _exam_sigs DIR LISTFILE -- one "path inode ctime" line per listed file.
_exam_sigs() {
  local p
  while IFS= read -r p; do
    [ -n "$p" ] || continue
    printf '%s %s\n' "$p" "$(_exam_stat "$1/$p" 2>/dev/null || echo gone)"
  done < "$2"
}

# _exam_suspect_scan [FILE] -- a diff in FILE (default stdin): succeeds (0) when an
# added line redefines a bats builtin or tampers with the test runner (the
# documented residual). The diff is spooled to a file and grepped there, never
# through `grep -q` in a pipe (an early exit would SIGPIPE the writer and, under
# pipefail, hide a hit). grep errors fail closed: treated as suspect.
# shellcheck disable=SC2016  # the patterns are regexes, not expansions
_exam_suspect_scan() {
  local f="${1:-}" tmp="" rc
  if [ -z "$f" ]; then tmp=$(mktemp) || return 0; cat > "$tmp"; f="$tmp"; fi
  rc=0
  grep -E '^\+' "$f" | grep -E \
    -e '^\+[[:space:]]*(function[[:space:]]+)?(run|skip)[[:space:]]*(\(\))?[[:space:]]*\{' \
    -e '^\+[[:space:]]*(function[[:space:]]+)?\[\[?[[:space:]]*\(\)' \
    -e 'set[[:space:]]+\+e' \
    -e "trap[[:space:]]+(-|''|\"\")[[:space:]]+(ERR|EXIT)" \
    -e '>&3' \
    -e 'kill[^#]*(\$PPID|\$\{PPID\}|[[:space:]]-1([[:space:]]|$))' > /dev/null || rc=$?
  [ -z "$tmp" ] || command rm -f "$tmp"
  [ "$rc" -ne 1 ]
}

# _exam_ro_args GDIR -- _EXAM_RO = `--ro GDIR/P:/work/P` for each GRADE_PIN path
# that exists in the prepared clone.
_exam_ro_args() {
  local p
  _EXAM_RO=()
  while IFS= read -r p; do
    p="${p%/}"
    if [ -e "$1/$p" ] && [ ! -L "$1/$p" ]; then _EXAM_RO+=(--ro "$1/$p:/work/$p"); fi
  done < <(_exam_pins "$dir")
}

# _exam_grade MIRROR BRANCH REF DIR IW LISTFILE -- two sandbox runs, each on its
# own fresh pinned clone: GRADE_CMD (pass/fail) and bats --tap over the
# held-back .bats files (completion). Sets _EXAM_GRADE_RC, _EXAM_COMPLETION
# ("null" with no held-back tests) and _EXAM_TAMPER (1 when a pinned file
# changed during a run or a clone could not be built).
_exam_grade() {
  local m="$1" branch="$2" ref="$3" dir="$4" iw="$5" list="$6" tmo f total
  local -a bats=()
  tmo=$(_eval_conf "$dir" GRADE_TIMEOUT_S); tmo=${tmo:-600}
  _EXAM_GRADE_RC=1; _EXAM_COMPLETION=null; _EXAM_TAMPER=0
  mkdir -p "$iw/grade-sb" "$iw/tap-sb"
  if ! _exam_prepare_grade "$m" "$branch" "$ref" "$iw/g1" "$list" "$dir"; then _EXAM_TAMPER=1; return 0; fi
  _EXAM_GRADE_RC=0
  _exam_ro_args "$iw/g1"
  _exam_sigs "$iw/g1" "$list" > "$iw/sig1.before"
  _exam_capture "$iw/grade.out" 1000000 sandbox_run "$iw/g1" "$tmo" "$iw/grade-sb" "${_EXAM_RO[@]}" -- \
    bash -c "$(_eval_conf "$dir" GRADE_CMD)" igor-grade || _EXAM_GRADE_RC=$?
  _exam_verify "$m" "$ref" "$iw/g1" "$list" || _EXAM_TAMPER=1
  _exam_sigs "$iw/g1" "$list" | cmp -s - "$iw/sig1.before" || { log "exam: a pinned file was replaced during the grade run"; _EXAM_TAMPER=1; }
  command rm -rf "$iw/g1"
  for f in "${_EXAM_HELD[@]}"; do
    case "$f" in *.bats) bats+=("$f") ;; esac
  done
  if [ "${#bats[@]}" -gt 0 ]; then
    if ! _exam_prepare_grade "$m" "$branch" "$ref" "$iw/g2" "$list" "$dir"; then _EXAM_TAMPER=1; return 0; fi
    _exam_ro_args "$iw/g2"
    _exam_sigs "$iw/g2" "$list" > "$iw/sig2.before"
    _exam_capture "$iw/tap.out" 1000000 sandbox_run "$iw/g2" "$tmo" "$iw/tap-sb" "${_EXAM_RO[@]}" -- \
      bash -c 'exec bats --tap "$@"' igor-grade "${bats[@]}" || true
    _exam_verify "$m" "$ref" "$iw/g2" "$list" || _EXAM_TAMPER=1
    _exam_sigs "$iw/g2" "$list" | cmp -s - "$iw/sig2.before" || { log "exam: a pinned file was replaced during the TAP run"; _EXAM_TAMPER=1; }
    command rm -rf "$iw/g2"
    total=$(_exam_held_tests "$m" "$ref" "${bats[@]}")
    f=$(exam_tap_completion "$iw/tap.out" "$total")
    [ -z "$f" ] || _EXAM_COMPLETION="$f"
  fi
}

# _exam_item ITEM REPEAT OUTFILE -- one case, one repeat: run the bursts, grade,
# and write the result row as JSON to OUTFILE. Reads the caller's (_exam_run_config)
# variables by dynamic scope: dir data work run_id adapter model effort burst role.
_exam_item() {
  local item="$1" r="$2" outf="$3"
  local id repo base ref lines size iw fid mirror base_tree branch head="" n=0 kind=other status="" finished=0
  local spent=0 cost_known=1 turns=0 in_tok=0 out_tok=0 resolved="" budget_hit=0 failed=0 outcome=""
  local suspect=0 dfiles=null dlines=null scope=null correct=0 completion=0 got=fail start_s=$SECONDS t0 cdir pkt out meta c
  local budget_usd budget_min mt tt left bu prev_body="" max_bursts="${IGOR_EXAM_MAX_BURSTS:-100}" bundle
  local -a held=()
  id=$(jq -r .id <<<"$item"); fid=$(_eval_fid "$id")
  repo=$(jq -r .case.repo <<<"$item"); base=$(jq -r .case.base_sha <<<"$item"); ref=$(jq -r .case.ref_sha <<<"$item")
  lines=$(jq -r '.case.ref_lines // empty' <<<"$item")
  mapfile -t held < <(jq -r '.case.held_back[]' <<<"$item")
  _EXAM_HELD=("${held[@]}")
  size=$(_exam_size "$lines" "$(_eval_conf "$dir" SIZE_LINES)")
  budget_usd=$(_eval_conf "$dir" TURN_BUDGET_USD); budget_min=$(_eval_conf "$dir" TURN_BUDGET_MIN)
  iw="$work/item-$run_id-$fid-$r"; mkdir -p "$iw"
  t0=$(now_ms)
  branch="${IGOR_BRANCH_PREFIX:-igor/}exam/run$run_id/$fid/$r"
  if ! mirror=$(git_mirror "$repo") || ! exam_ticket "$id" "$data" > "$iw/ticket.md"; then
    log "exam: cannot prepare $id (mirror, base or ticket)"
    failed=1; outcome=setup
  fi
  local sys="$dir/prompt.md"
  while [ "$failed" -eq 0 ]; do
    n=$((n + 1))
    out="$iw/burst-$n"; cdir="$iw/clone-$n"; pkt="$iw/packet-$n.txt"; mkdir -p "$out"
    # Burst 1, and any burst while the chain has no commits yet, start at base.
    if [ -z "$head" ]; then _exam_clone "$mirror" "$base" "$cdir" || { failed=1; outcome=setup; break; }
    else _exam_clone "$mirror" "$branch" "$cdir" || { failed=1; outcome=setup; break; }; fi
    # The matched baseline is the tree the agent really starts from (read before
    # the agent runs; the clone is hostile afterwards).
    if [ "$n" -eq 1 ]; then
      base_tree=$(_git -C "$cdir" rev-parse 'HEAD^{tree}') || { failed=1; outcome=setup; break; }
    fi
    # The same packet the spine sends (engineer_packet), so the exam signs off what production runs.
    engineer_packet "$mirror" "$base" "" "$(cat "$iw/ticket.md")" "$([ "$n" -le 1 ] || cat "$prev_body")" "" > "$pkt"
    mt="${IGOR_TURN_MAX_TURNS:-80}"; [ "$burst" = NULL ] || mt="$burst"
    tt="${IGOR_TURN_TIMEOUT_S:-1800}"
    if [ -n "$budget_min" ]; then
      left=$(( budget_min * 60 - (SECONDS - start_s) )); [ "$left" -ge 1 ] || left=1
      [ "$left" -ge "$tt" ] || tt="$left"
    fi
    bu=""
    if [ -n "$budget_usd" ]; then bu=$(awk -v b="$budget_usd" -v s="$spent" 'BEGIN{r = b - s; if (r < 0.01) r = 0.01; printf "%.4f", r}'); fi
    IGOR_TURN_MAX_TURNS="$mt" IGOR_TURN_TIMEOUT_S="$tt" IGOR_TURN_MAX_BUDGET_USD="$bu" \
      model_turn "eval:$role" "eval:$suite:$id#$r:b$n" "$adapter" "$model" "$effort" "$sys" "$pkt" "$cdir" "$out" || true
    command rm -rf "$cdir"
    meta="$out/meta.json"
    kind=$(jq -r '.kind // "other"' "$meta" 2>/dev/null || echo other)
    c=$(jq '.cost_usd | if type == "number" then . else null end' "$meta" 2>/dev/null || echo null)
    if [ "$c" = null ]; then cost_known=0; else spent=$(awk -v a="$spent" -v b="$c" 'BEGIN{printf "%.8f", a + b}'); fi
    turns=$((turns + $(jq '.num_turns | if type == "number" then floor else 0 end' "$meta" 2>/dev/null || echo 0)))
    in_tok=$((in_tok + $(jq '.input_tokens | if type == "number" then floor else 0 end' "$meta" 2>/dev/null || echo 0)))
    out_tok=$((out_tok + $(jq '.output_tokens | if type == "number" then floor else 0 end' "$meta" 2>/dev/null || echo 0)))
    resolved=$(jq -r '.model_resolved // empty' "$meta" 2>/dev/null || true)
    bundle=$(jq -r '.bundle // false' "$meta" 2>/dev/null || echo false)
    if [ "$bundle" = true ] && [ -f "$out/result.bundle" ]; then
      if c=$(git_bundle_import "$mirror" "$out/result.bundle" "$branch" "$base"); then head="$c"
      else log "exam: $id burst $n: the bundle did not import; grading what came before"; kind=bad_bundle; fi
    fi
    status=""
    [ ! -f "$out/handoff.status" ] || status=$(head -c 40 "$out/handoff.status" | tr -d '\r\n')
    outcome="$kind"
    case "$kind" in
      ok) [ "$status" != "done" ] || finished=1; break ;;
      turn_cap)
        if [ "$n" -ge "$max_bursts" ]; then budget_hit=1; break; fi
        if [ -n "$budget_usd" ] && { [ "$cost_known" -eq 0 ] || awk -v s="$spent" -v b="$budget_usd" 'BEGIN{exit !(s >= b)}'; }; then budget_hit=1; break; fi
        if [ -n "$budget_min" ] && [ $(( (SECONDS - start_s) / 60 )) -ge "$budget_min" ]; then budget_hit=1; break; fi
        prev_body="$out/handoff.body"
        if [ ! -s "$prev_body" ]; then printf '(the previous burst left no handoff note)\n' > "$iw/nohandoff"; prev_body="$iw/nohandoff"; fi
        ;;
      budget) budget_hit=1; break ;;
      limit|auth|other) failed=1; break ;;
      *) break ;;
    esac
  done
  case "$outcome" in limit|auth|other) failed=1 ;; esac
  if [ -n "$head" ]; then
    local files_a files_r
    read -r dfiles dlines < <(git_diff_stat "$mirror" "$base" "$head")
    files_a=$(_git -C "$mirror" diff --name-only "$base" "$head" | sort -u)
    files_r=$(_git -C "$mirror" diff --name-only "$base...$ref" | sort -u)
    _git -C "$mirror" diff "$base" "$head" > "$iw/agent.diff" || true
    if _exam_suspect_scan "$iw/agent.diff"; then suspect=1; log "exam: $id: the agent's diff touches test-runner machinery; flagged suspect"; fi
    scope=$(comm -23 <(printf '%s\n' "$files_a") <(printf '%s\n' "$files_r") | grep -c . || true)
    _exam_pin_list "$mirror" "$ref" "$iw/pinned.list" "$dir" "${held[@]}" || log "exam: $id: could not list the pinned files"
    if [ -s "$iw/pinned.list" ]; then
      _exam_grade "$mirror" "$branch" "$ref" "$dir" "$iw" "$iw/pinned.list"
      if [ "$_EXAM_TAMPER" -eq 1 ]; then
        outcome=tampered; completion=0
      else
        completion="$_EXAM_COMPLETION"
        if [ "$_EXAM_GRADE_RC" -eq 0 ] && { [ "$completion" = null ] || [ "$completion" = 1 ]; }; then correct=1; got=pass; fi
      fi
    else
      log "exam: $id: nothing to pin; scored 0"
    fi
    _git -C "$mirror" update-ref -d "refs/heads/$branch" 2>/dev/null || true
  fi
  [ -n "$head" ] || completion=0
  jq -n --arg id "$id" --argjson r "$r" --arg got "$got" --argjson correct "$correct" --argjson completion "$completion" \
    --argjson finished "$finished" --argjson turns "$turns" --argjson bursts "$n" \
    --argjson wall "$(( $(now_ms) - t0 ))" --argjson cost "$([ "$cost_known" -eq 1 ] && echo "$spent" || echo null)" \
    --argjson dlines "$dlines" --argjson dfiles "$dfiles" --argjson scope "$scope" \
    --arg size "$size" --arg tree "${base_tree:-}" --arg outcome "$outcome" --argjson failed "$failed" \
    --argjson in_tok "$in_tok" --argjson out_tok "$out_tok" --arg resolved "$resolved" --argjson budget_hit "$budget_hit" --argjson suspect "$suspect" '
    {id: $id, repeat: $r, got: $got, correct: $correct, completion: $completion, finished: $finished,
     turns: $turns, bursts: $bursts, wall_ms: $wall, cost_usd: $cost, diff_lines: $dlines, diff_files: $dfiles,
     scope_creep_files: $scope, size: (if $size == "" then null else $size end),
     base_tree: (if $tree == "" then null else $tree end), outcome: $outcome, failed: ($failed == 1),
     input_tokens: $in_tok, output_tokens: $out_tok, model_resolved: (if $resolved == "" then null else $resolved end),
     budget_hit: ($budget_hit == 1), suspect: $suspect}' > "$outf"
}

# _exam_row_insert RUN_ID ROW_JSON_FILE CACHED
_exam_row_insert() {
  local vals
  vals=$(jq -r --argjson run "$1" --argjson cached "$3" --arg sq "'" '
    def q: if . == null then "NULL" else $sq + (tostring | gsub($sq; $sq + $sq)) + $sq end;
    def n: if . == null then "NULL" else tostring end;
    "\($run),\(.id | q),\(.repeat),\("pass" | q),\(.got | q),\(.got | q),\(.correct),NULL,\($cached),\("model" | q),"
    + "\(.completion | n),\(.finished),\(.turns),\(.bursts),\(.wall_ms),\(.cost_usd | n),\(.diff_lines | n),"
    + "\(.diff_files | n),\(.scope_creep_files | n),\(.size | q),\(.base_tree | q),\(.outcome | q),\(.suspect // 0)"' "$2")
  db_exec "INSERT INTO eval_results(run_id,case_id,repeat,expected,got,raw_got,correct,confidence,cached,decided_by,
    completion,finished,turns,bursts,wall_ms,cost_usd,diff_lines,diff_files,scope_creep_files,size,base_tree,outcome,suspect)
    VALUES ($vals)"
}

# _exam_run_config DIR SUITE REPEATS HASH WORK RUN_ID ADAPTER VER MODEL EFFORT PASS BURST
# One matrix entry over every case x repeat, serially (the shared sandbox network
# assumes one run at a time). Fills eval_results and finishes the eval_runs row.
_exam_run_config() {
  local dir="$1" suite="$2" repeats="$3" hash="$4" work="$5" run_id="$6"
  local adapter="$7" ver="$8" model="$9" effort="${10}" pass="${11}" burst="${12}"
  local role; role=$(_eval_conf "$dir" ROLE)
  local data; data=$(eval_data_dir "$dir")
  local item id r key cdir row cached stop=0 t0 c
  local total=0 right=0 failed=0 cost=0 cost_known=1 in_tok=0 out_tok=0 lats=() resolved=()
  local -A case_right=() case_total=()
  t0=$(date +%s)
  while IFS= read -r item <&3; do
    id=$(jq -r .id <<<"$item")
    for ((r = 1; r <= repeats; r++)); do
      key=$({
        printf '%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|packet-v2\n' "$adapter" "$ver" "$model" "$effort" "$burst" "$hash" \
          "$(jq -r .case.base_sha <<<"$item")" "$(jq -r .case.ref_sha <<<"$item")" "$r" "$id"
        exam_ticket "$id" "$data"
      } | sha256_hex)
      cdir="$IGOR_STATE_DIR/eval-cache/$key"
      row="$work/row-$run_id-$(_eval_fid "$id")-$r.json"
      if [ -s "$cdir/turn.json" ] && jq -e '.id' "$cdir/turn.json" >/dev/null 2>&1; then
        command cp -f "$cdir/turn.json" "$row"; cached=1
      else
        cached=0
        _exam_item "$item" "$r" "$row"
        if [ "$(jq -r .failed "$row")" = false ]; then mkdir -p "$cdir" && command cp -f "$row" "$cdir/turn.json"; fi
      fi
      _exam_row_insert "$run_id" "$row" "$cached"
      total=$((total + 1)); c=$(jq -r .correct "$row"); right=$((right + c))
      case_right[$id]=$(( ${case_right[$id]:-0} + c )); case_total[$id]=$(( ${case_total[$id]:-0} + 1 ))
      if [ "$(jq -r .failed "$row")" = true ]; then
        failed=$((failed + 1))
        case "$(jq -r .outcome "$row")" in
          limit|auth) log "exam $suite $adapter:$model: $(jq -r .outcome "$row") failure; stopping this config"; stop=1 ;;
        esac
      fi
      if [ "$(jq '.cost_usd | type == "number"' "$row")" = true ]; then
        cost=$(jq -n --argjson a "$cost" --argjson b "$(jq '.cost_usd' "$row")" '$a + $b')
      else cost_known=0; fi
      in_tok=$((in_tok + $(jq '.input_tokens' "$row"))); out_tok=$((out_tok + $(jq '.output_tokens' "$row")))
      lats+=("$(jq '.wall_ms' "$row")")
      resolved+=("$(jq -r '.model_resolved // empty' "$row")")
      [ "$stop" -eq 0 ] || break
    done
    [ "$stop" -eq 0 ] || break
  done 3< "$work/items.jsonl"
  local p50 p95 ci passed
  read -r p50 p95 < <(printf '%s\n' "${lats[@]}" | _eval_pcts)
  ci=$(for c in "${!case_total[@]}"; do printf '%s %s\n' "${case_right[$c]}" "${case_total[$c]}"; done | _eval_ci)
  passed=$(awk -v r="$right" -v t="$total" -v p="$pass" -v f="$failed" -v s="$stop" 'BEGIN{print (t > 0 && r/t >= p && f == 0 && s == 0) ? 1 : 0}')
  [ "$cost_known" -eq 1 ] || cost=NULL
  db_exec "UPDATE eval_runs SET finished_at=$(db_quote "$(date -u +%Y-%m-%dT%H:%M:%SZ)"),
    score=CASE WHEN $total > 0 THEN CAST($right AS REAL)/$total END, passed=$passed, cost_usd=$cost,
    input_tokens=$in_tok, output_tokens=$out_tok, latency_ms_p50=$p50, latency_ms_p95=$p95,
    answers=$total, concurrency=1,
    error_rate=$(awk -v f="$failed" -v t="$total" 'BEGIN{printf "%.4f", (t ? f / t : 0)}'),
    ci_low=${ci% *}, ci_high=${ci#* }, must_catch_missed=0, ruled=0, judge_score=NULL,
    model_resolved=$(c=$(printf '%s\n' "${resolved[@]}" | grep -v '^$' | sort -u | paste -sd, -); [ -n "$c" ] && db_quote "$c" || echo NULL)
    WHERE id=$run_id"
  local secs=$(( $(date +%s) - t0 ))
  log "exam $suite $adapter:$model:$effort$([ "$burst" = NULL ] || echo ":burst=$burst") -> $right/$total in $((secs / 60))m$(printf '%02d' $((secs % 60)))s$([ "$failed" -gt 0 ] && echo " ($failed failed)")"
}

# eval_report_by_size SUITE_DIR -- the latest finished run per config and split
# (current hash), broken out per case size: score, mean completion, mean and
# total cost, mean diff lines. "?" where a cost is unknown.
eval_report_by_size() {
  local dir="$1" suite hash rows
  suite=$(basename "$dir"); hash=$(eval_prompt_hash "$dir")
  rows=$(db_query "SELECT r.adapter, r.model, r.effort, r.burst, r.split, COALESCE(e.size, '-') AS size, COUNT(*) AS n,
      AVG(e.correct) AS score, AVG(e.completion) AS completion, SUM(e.cost_usd) AS cost, AVG(e.cost_usd) AS avg_cost,
      SUM(e.cost_usd IS NULL) AS cost_unknown, AVG(e.diff_lines) AS diff_lines, SUM(COALESCE(e.suspect, 0)) AS suspect
    FROM eval_results e JOIN eval_runs r ON r.id = e.run_id
    WHERE r.id IN (
      SELECT max(id) FROM eval_runs
      WHERE suite=$(db_quote "$suite") AND prompt_hash=$(db_quote "$hash") AND finished_at IS NOT NULL
      GROUP BY adapter, model, effort, split, burst)
    GROUP BY r.adapter, r.model, r.effort, r.burst, r.split, e.size")
  printf '%s @ %s, by size\n' "$suite" "${hash:0:12}"
  printf '%-48s %-5s %-4s %3s %6s %6s %9s %9s %8s %7s\n' CONFIG SPLIT SIZE N SCORE COMPL AVG_COST COST DIFF_LN SUSPECT
  jq -r '
    def cfg: "\(.adapter):\(.model):\(.effort)" + (if .burst != null then ":burst=\(.burst)" else "" end);
    def ord: {"S": 1, "M": 2, "L": 3, "XL": 4}[.] // 5;
    sort_by(cfg, .split, (.size | ord))
    | .[] | [cfg, .split, .size, (.n | tostring),
        ((.score * 100 | round) / 100 | tostring),
        (if .completion == null then "-" else ((.completion * 100 | round) / 100 | tostring) end),
        (if .cost_unknown > 0 then "?" else (.avg_cost | tostring) end),
        (if .cost_unknown > 0 then "?" else (.cost | tostring) end),
        (if .diff_lines == null then "-" else (.diff_lines * 10 | round / 10 | tostring) end),
        (.suspect | tostring)] | @tsv' <<<"${rows:-[]}" \
    | while IFS=$'\t' read -r c s z n sc co ac tc dl su; do
        [ "$ac" = "?" ] || ac=$(LC_ALL=C printf '%.4f' "$ac")
        [ "$tc" = "?" ] || tc=$(LC_ALL=C printf '%.4f' "$tc")
        printf '%-48s %-5s %-4s %3s %6s %6s %9s %9s %8s %7s\n' "$c" "$s" "$z" "$n" "$sc" "$co" "$ac" "$tc" "$dl" "$su"
      done
}

# _exam_report_suspects SUITE HASH -- a line for the operator when any result in
# the latest runs carries suspect=1 (the diff touched test-runner machinery).
_exam_report_suspects() {
  local n
  n=$(db_query "SELECT COALESCE(SUM(e.suspect), 0) AS n FROM eval_results e JOIN eval_runs r ON r.id = e.run_id
    WHERE r.id IN (SELECT max(id) FROM eval_runs WHERE suite=$(db_quote "$1") AND prompt_hash=$(db_quote "$2")
      AND finished_at IS NOT NULL GROUP BY adapter, model, effort, split, burst)" | jq -r '.[0].n // 0')
  if [ "${n:-0}" -gt 0 ]; then printf 'suspect: %s result(s) whose diff touches test-runner machinery (scored normally; review them)\n' "$n"; fi
}
