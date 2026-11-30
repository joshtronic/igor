#!/usr/bin/env bash
# lib/exam.sh -- the engineer exam's tickets: solution-free rewrites of merged
# PRs, a deterministic leak scan, and the operator's review queue.
#
# Data (private, under IGOR_EVAL_DATA_DIR/engineer/):
#   cases.jsonl    mined cases (mine_exam)
#   idents.jsonl   {id, idents:[...]} identifiers each reference diff introduced
#   tickets.jsonl  {id, rewritten, status, gold, leak, rewritten_at,
#                   model_resolved, reviewed_at, reviewer}
# status: unreviewed | rejected_leak | accepted | edited | rejected.
# A test-split case runs only on an accepted or edited ticket; dev cases run
# on any ticket that is not rejected.

_EXAM_STOP=" main test name file path data tmp result status line args true false local list help init usage setup teardown "

# exam_idents_extract -- a unified diff on stdin -> identifiers it introduces,
# one per line: new function names, new file basenames, new shell variable
# names and whole bats test names. Only distinctive tokens survive: a variable
# or an extensionless basename must contain _ - or a digit, be mixed case, or
# be ALL CAPS; plain lowercase words (cost, model, suite) are dropped, since a
# ticket legitimately says them. Test names are kept only as the whole phrase.
# Names under 4 characters and a few ubiquitous ones are dropped too.
exam_idents_extract() {
  awk '
    function distinctive(n) {
      return (n ~ /[_0-9-]/ || (n ~ /[a-z]/ && n ~ /[A-Z]/) || n ~ /^[A-Z]+$/)
    }
    /^--- \/dev\/null/ { isnew = 1; next }
    /^--- / { isnew = 0; next }
    /^\+\+\+ / {
      if (isnew) {
        p = substr($0, 7); n = split(p, a, "/"); b = a[n]; print b
        sub(/\.[^.]*$/, "", b); if (distinctive(b)) print b
      }
      isnew = 0; next
    }
    /^\+/ {
      l = substr($0, 2); sub(/^[ \t]+/, "", l)
      if (l ~ /^@test "/) {
        s = substr(l, 8); sub(/"[ \t]*\{[ \t]*$/, "", s); print s
      } else if (l ~ /^function[ \t]+[A-Za-z_]/) {
        sub(/^function[ \t]+/, "", l); match(l, /^[A-Za-z_][A-Za-z0-9_]*/); f = substr(l, 1, RLENGTH); if (distinctive(f)) print f
      } else if (l ~ /^[A-Za-z_][A-Za-z0-9_]*[ \t]*\(\)/) {
        match(l, /^[A-Za-z_][A-Za-z0-9_]*/); f = substr(l, 1, RLENGTH); if (distinctive(f)) print f
      } else {
        sub(/^(export|local|readonly|declare)([ \t]+-[A-Za-z]+)*[ \t]+/, "", l)
        if (match(l, /^[A-Za-z_][A-Za-z0-9_]*=/)) {
          v = substr(l, 1, RLENGTH - 1); if (distinctive(v)) print v
        }
      }
    }' | awk -v stop="$_EXAM_STOP" 'length($0) >= 4 && index(stop, " " $0 " ") == 0 && !seen[$0]++'
}

# _exam_parse_rewrite RESULT_FILE BODY_FILE -- tolerant of chatter before the
# label, CRLF and bold/bulleted label lines: the last "OK:" line before the
# first ===BODY=== sentinel must say yes; the text after it is the body.
_exam_parse_rewrite() {
  awk -v body="$2" '
    { line = $0; gsub(/\r/, "", line) }
    !found && line ~ /^[ \t*]*===BODY===[ \t*]*$/ { found = 1; next }
    !found { l = line; sub(/^[ \t*]+/, "", l); if (toupper(substr(l, 1, 3)) == "OK:") ok = l; next }
    { print line > body }
    END {
      v = ok; sub(/^[Oo][Kk]:[ \t*]*/, "", v); sub(/[ \t*]+$/, "", v)
      if (!found || tolower(v) != "yes") exit 1
    }' "$1" && [ -s "$2" ]
}

# exam_leak_scan TICKET_FILE IDENTS_FILE -- print each identifier the ticket
# names (case-sensitive, word-bounded); return 1 if there is any.
exam_leak_scan() {
  local ticket="$1" idents="$2" id hit=0
  while IFS= read -r id; do
    [ -n "$id" ] || continue
    if grep -qFw -- "$id" "$ticket"; then printf '%s\n' "$id"; hit=1; fi
  done < "$idents"
  [ "$hit" -eq 0 ]
}

_exam_dir() { eval_data_dir engineer; }

# _exam_idents_to DIR ID FILE -- the case's introduced identifiers into FILE;
# returns 1 when there is no record (a leak scan against nothing must never pass).
_exam_idents_to() {
  jq -e -r --arg i "$2" 'select(.id == $i) | .idents[]?' "$1/idents.jsonl" > "$3" 2>/dev/null \
    || { jq -e --arg i "$2" 'select(.id == $i)' "$1/idents.jsonl" >/dev/null 2>&1 || return 1; }
}

# _exam_ticket_set DIR ID PATCH_JSON -- merge PATCH into the ticket for ID.
_exam_ticket_set() {
  local f="$1/tickets.jsonl" tmp
  tmp=$(mktemp "$1/.tickets.XXXXXX") || return 1
  jq -c --arg id "$2" --argjson p "$3" 'if .id == $id then . + $p else . end' "$f" > "$tmp" \
    && command mv "$tmp" "$f"
}

# exam_tickets_rewrite SUITE_DATA_DIR [--force] -- rewrite each case's PR
# title+body (never the diff) into a solution-free ticket; leak-scan it.
# A call that fails or is malformed stores nothing, so the next run retries.
exam_tickets_rewrite() {
  local dir="$1" force="" sys user out idf case id model adapter now leak rc prior
  [ "${2:-}" = --force ] && force=1
  adapter="${IGOR_TICKET_ADAPTER:-anthropic-api}"; model="${IGOR_TICKET_MODEL:-claude-haiku-5-5}"
  sys="${IGOR_ROOT:-$(igor_root)}/evals/ticket-rewrite/prompt.md"
  [ -f "$sys" ] || die "missing $sys"
  [ -s "$dir/cases.jsonl" ] || die "no cases in $dir; run igor mine exam first"
  touch "$dir/tickets.jsonl"
  local work; work=$(mktemp -d) || return 1
  user="$work/user.txt" out="$work/out" idf="$work/idents"
  while IFS= read -r case <&3; do
    id=$(jq -r .id <<<"$case")
    prior=$(jq -c --arg i "$id" 'select(.id == $i)' "$dir/tickets.jsonl" | head -n1)
    if [ -n "$prior" ]; then
      # Never redo a reviewed ticket; --force only regenerates what no one has judged.
      [ -n "$force" ] || continue
      case "$(jq -r .status <<<"$prior")" in unreviewed|rejected_leak) ;; *) continue ;; esac
    fi
    if ! _exam_idents_to "$dir" "$id" "$idf"; then
      log "no idents record for $id; run igor mine exam to backfill (not rewriting)"
      continue
    fi
    jq -r .pr_text <<<"$case" > "$user"
    rc=0; model_call ticket-rewrite "$id" "$adapter" "$model" - "$sys" "$user" "$out" || rc=$?
    : > "$work/body"
    if [ "$rc" -ne 0 ] || ! _exam_parse_rewrite "$out/result.txt" "$work/body"; then
      log "rewrite of $id failed or malformed (rc=$rc); will retry on the next run"
      continue
    fi
    leak=$(exam_leak_scan "$work/body" "$idf" | jq -Rsc 'split("\n") | map(select(length > 0))') || true
    now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
    local rec
    rec=$(jq -nc --arg id "$id" --rawfile body "$work/body" --argjson leak "$leak" --arg at "$now" \
      --argjson prior "${prior:-null}" \
      --arg model "$(jq -r '.model_resolved // ""' "$out/meta.json" 2>/dev/null)" '
      {id: $id, rewritten: ($body | rtrimstr("\n")),
       status: (if ($leak | length) > 0 then "rejected_leak" else "unreviewed" end),
       gold: null, leak: $leak, rewritten_at: $at, model_resolved: $model,
       reviewed_at: null, reviewer: null}
      + (if $prior == null then {} else {history: (($prior.history // []) + [$prior | del(.history)])} end)')
    if [ -n "$prior" ]; then
      jq -c --arg i "$id" 'select(.id != $i)' "$dir/tickets.jsonl" > "$work/t.new" && command mv "$work/t.new" "$dir/tickets.jsonl"
    fi
    printf '%s\n' "$rec" >> "$dir/tickets.jsonl"
  done 3< "$dir/cases.jsonl"
  command rm -rf "$work"
}

# _exam_review_context DATA_DIR ID -- what the reviewer needs to judge a ticket:
# the reference's size, and the held-back test names it will be graded by,
# read from the local mirror at ref_sha (no network). Stderr.
_exam_review_context() {
  local dir="$1" id="$2" c repo ref lines files m p t n=0
  c=$(jq -c --arg i "$id" 'select(.id == $i)' "$dir/cases.jsonl" 2>/dev/null | head -n1)
  [ -n "$c" ] || return 0
  repo=$(jq -r '.repo // empty' <<<"$c"); ref=$(jq -r '.ref_sha // empty' <<<"$c")
  lines=$(jq -r '.ref_lines // "?"' <<<"$c"); files=$(jq -r '.ref_files // "?"' <<<"$c")
  printf '  size: %s lines changed in %s files\n' "$lines" "$files"
  if [[ "$lines" =~ ^[0-9]+$ ]] && [ "$lines" -gt "${IGOR_EXAM_REVIEW_LARGE:-1000}" ]; then
    printf '  !! too large to be one ticket? (reject if it is not work Igor would be handed)\n'
  fi
  printf '  graded by (held-back tests; the ticket must ask for what these check):\n'
  m="${IGOR_STATE_DIR:?}/mirrors/${repo%%/*}__${repo#*/}.git"
  if [ -z "$repo" ] || [ -z "$ref" ] || [ ! -d "$m" ]; then
    printf '    (unavailable: no local mirror)\n'; return 0
  fi
  while IFS= read -r p; do
    case "$p" in *.bats) ;; *) continue ;; esac
    printf '    %s\n' "$p"
    while IFS= read -r t; do
      n=$((n + 1)); [ "$n" -le 60 ] && printf '      - %s\n' "$t"
    done < <(_git -C "$m" show "$ref:$p" 2>/dev/null | sed -n 's/^@test[[:space:]]*"\(.*\)"[[:space:]]*{.*$/\1/p')
  done < <(jq -r '.held_back[]?' <<<"$c")
  [ "$n" -le 60 ] || printf '    ... and %d more tests\n' $((n - 60))
}

# exam_review DATA_DIR BATCH REVIEWER -- show unreviewed tickets one at a
# time: a accept, e edit (opens $EDITOR; the saved text becomes the gold
# ticket), r reject, s skip, q quit.
exam_review() {
  local dir="$1" batch="${2:-5}" reviewer="${3:-${USER:-unknown}}" id key tmp now i=0 total
  [ -s "$dir/tickets.jsonl" ] || { log "no tickets to review"; return 0; }
  local -a ids ed
  mapfile -t ids < <(jq -r 'select(.status == "unreviewed") | .id' "$dir/tickets.jsonl" | head -n "$batch")
  total=${#ids[@]}
  [ "$total" -gt 0 ] || { log "nothing left to review"; return 0; }
  for id in "${ids[@]}"; do
    i=$((i + 1))
    {
      printf '\n[%d/%d] %s\n  original PR: ' "$i" "$total" "$id"
      jq -r --arg i "$id" 'select(.id == $i) | .pr_text | split("\n")[0] | ltrimstr("# ")' "$dir/cases.jsonl" 2>/dev/null | head -n1
      _exam_review_context "$dir" "$id"
      printf -- '--- original PR description (what was asked; may name the solution) ---\n'
      jq -r --arg i "$id" 'select(.id == $i) | .pr_text | split("\n") | .[1:] | join("\n")' "$dir/cases.jsonl" 2>/dev/null \
        | sed '/^[[:space:]]*$/{N;/^\n$/D;}' | grep -v 'Generated with \[Claude Code\]' \
        | awk -v max="${IGOR_EXAM_REVIEW_PR_LINES:-25}" 'NR<=max{print "  " $0} END{if (NR>max) printf "  ... %d more lines\n", NR-max}'
      printf -- '--- rewritten ticket ---\n'
      jq -r --arg i "$id" 'select(.id == $i) | .rewritten' "$dir/tickets.jsonl"
      printf -- '---\n  a) accept   e) edit   r) reject   s) skip   q) quit\n> '
    } >&2
    while :; do
      key=$(_label_key) || return 0
      now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
      case "$key" in
        q) return 0 ;;
        s) break ;;
        a)
          _exam_ticket_set "$dir" "$id" "$(jq -nc --arg at "$now" --arg r "$reviewer" \
            --argjson g "$(jq -c --arg i "$id" 'select(.id == $i) | .rewritten' "$dir/tickets.jsonl")" \
            '{status: "accepted", gold: $g, reviewed_at: $at, reviewer: $r}')"
          break ;;
        r)
          _exam_ticket_set "$dir" "$id" "$(jq -nc --arg at "$now" --arg r "$reviewer" \
            '{status: "rejected", reviewed_at: $at, reviewer: $r}')"
          break ;;
        e)
          tmp=$(mktemp) || return 1
          jq -r --arg i "$id" 'select(.id == $i) | .rewritten' "$dir/tickets.jsonl" > "$tmp"
          read -ra ed <<<"${EDITOR:-vi}"
          if [ -t 0 ]; then "${ed[@]}" "$tmp"; else "${ed[@]}" "$tmp" </dev/null; fi
          if [ -s "$tmp" ] && ! _exam_edit_clean "$dir" "$id" "$tmp"; then
            command rm -f "$tmp"; continue
          fi
          if [ -s "$tmp" ]; then
            _exam_ticket_set "$dir" "$id" "$(jq -nc --arg at "$now" --arg r "$reviewer" --rawfile g "$tmp" \
              '{status: "edited", gold: ($g | rtrimstr("\n")), reviewed_at: $at, reviewer: $r}')"
            command rm -f "$tmp"; break
          fi
          command rm -f "$tmp"; log "empty edit ignored" ;;
      esac
    done
  done
}

# _exam_edit_clean DIR ID FILE -- leak-scan an operator's edit. Clean (or
# confirmed with y) returns 0; n or EOF returns 1 and the edit is discarded.
_exam_edit_clean() {
  local dir="$1" id="$2" f="$3" idf hits key
  idf=$(mktemp) || return 1
  if ! _exam_idents_to "$dir" "$id" "$idf"; then
    printf 'warning: no idents record for %s, the edit cannot be leak-scanned. Keep it anyway? y/n > ' "$id" >&2
  elif hits=$(exam_leak_scan "$f" "$idf"); then
    command rm -f "$idf"; return 0
  else
    printf 'warning: the edit names identifiers the reference change introduced:\n%s\nKeep it anyway? y/n > ' "$hits" >&2
  fi
  command rm -f "$idf"
  while :; do
    key=$(_label_key) || return 1
    case "$key" in y) return 0 ;; n) return 1 ;; esac
  done
}

# exam_trust DATA_DIR -- acceptance-without-edit rate over the last 30
# reviewed tickets, and whether review can drop to sampling (0.9 over 30).
exam_trust() {
  [ -s "$1/tickets.jsonl" ] || { echo "no tickets reviewed yet; keep reviewing everything"; return 0; }
  jq -rs '
    [.[] | select(.reviewed_at != null)] | sort_by(.reviewed_at) | .[-30:] as $w
    | ($w | length) as $n | ($w | map(select(.status == "accepted")) | length) as $a
    | if $n == 0 then "no tickets reviewed yet; keep reviewing everything" else
      "accepted without edit: \($a)/\($n) (\(($a / $n * 100) | round)%) over the last \($n) reviewed; bar is 90% over 30: "
      + (if $n >= 30 and ($a / $n) >= 0.9 then "met, review can drop to sampling"
         else "not met, keep reviewing everything" end) end' "$1/tickets.jsonl"
}

# exam_case_usable ID [SPLIT] [DATA_DIR] -- may this case run? The split comes
# from labels.jsonl; a SPLIT argument is only an assertion and a mismatch fails.
# Dev takes any ticket not rejected (unreviewed included), test only accepted or
# edited. A case with no ticket, label or idents record is never usable.
exam_case_usable() {
  local id="$1" asserted="${2:-}" dir="${3:-}" split st
  [ -n "$dir" ] || dir=$(_exam_dir) || return 1
  [ -s "$dir/tickets.jsonl" ] && [ -s "$dir/labels.jsonl" ] || return 1
  jq -e --arg i "$id" 'select(.id == $i)' "$dir/idents.jsonl" >/dev/null 2>&1 || return 1
  split=$(jq -r --arg i "$id" 'select(.id == $i) | .split // empty' "$dir/labels.jsonl" | head -n1)
  [ -n "$split" ] || return 1
  if [ -n "$asserted" ] && [ "$asserted" != "$split" ]; then
    log "exam_case_usable $id: split is $split, not $asserted"; return 1
  fi
  st=$(jq -r --arg i "$id" 'select(.id == $i) | .status' "$dir/tickets.jsonl" | head -n1)
  case "$split:$st" in
    test:accepted|test:edited) return 0 ;;
    dev:unreviewed|dev:accepted|dev:edited) return 0 ;;
    *) return 1 ;;
  esac
}

# exam_ticket ID [DATA_DIR] -- the ticket text a runner may use: the operator's
# gold when edited, else the rewrite, and only for a usable case.
exam_ticket() {
  local id="$1" dir="${2:-}"
  [ -n "$dir" ] || dir=$(_exam_dir) || return 1
  exam_case_usable "$id" "" "$dir" || return 1
  jq -r --arg i "$id" 'select(.id == $i) | if .status == "edited" then .gold else .rewritten end' "$dir/tickets.jsonl" | head -c 1000000
}

cmd_exam() {
  local sub="${1:-}" dir batch=5 reviewer="${USER:-unknown}" force=""
  case "$sub" in rewrite|review|trust|sizes) shift ;; *) die "usage: igor exam rewrite [--force] | review [--batch N] [--reviewer NAME] | trust | sizes" ;; esac
  while [ $# -gt 0 ]; do
    case "$1" in
      --force) force=--force; shift ;;
      --batch) batch="${2:?--batch needs a number}"; shift 2 ;;
      --reviewer) reviewer="${2:?--reviewer needs a name}"; shift 2 ;;
      *) die "unknown option: $1" ;;
    esac
  done
  [[ "$batch" =~ ^[0-9]+$ ]] || die "--batch takes a number"
  dir=$(_exam_dir)
  case "$sub" in
    rewrite) exam_tickets_rewrite "$dir" $force ;;
    review) exam_review "$dir" "$batch" "$reviewer" ;;
    trust) exam_trust "$dir" ;;
    sizes) exam_sizes "$dir" ;;
  esac
}
