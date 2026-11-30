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
# one per line: new function names, new shell variable names, new file
# basenames (with and without extension) and new bats test names. Names under
# 4 characters and a few ubiquitous ones are dropped.
exam_idents_extract() {
  awk '
    /^--- \/dev\/null/ { isnew = 1; next }
    /^--- / { isnew = 0; next }
    /^\+\+\+ / {
      if (isnew) {
        p = substr($0, 7); n = split(p, a, "/"); b = a[n]; print b
        sub(/\.[^.]*$/, "", b); print b
      }
      isnew = 0; next
    }
    /^\+/ {
      l = substr($0, 2); sub(/^[ \t]+/, "", l)
      if (l ~ /^@test "/) {
        s = substr(l, 8); sub(/"[ \t]*\{[ \t]*$/, "", s); print s
      } else if (l ~ /^function[ \t]+[A-Za-z_]/) {
        sub(/^function[ \t]+/, "", l); match(l, /^[A-Za-z_][A-Za-z0-9_]*/); print substr(l, 1, RLENGTH)
      } else if (l ~ /^[A-Za-z_][A-Za-z0-9_]*[ \t]*\(\)/) {
        match(l, /^[A-Za-z_][A-Za-z0-9_]*/); print substr(l, 1, RLENGTH)
      } else {
        sub(/^(export|local|readonly|declare)([ \t]+-[A-Za-z]+)*[ \t]+/, "", l)
        if (match(l, /^[A-Za-z_][A-Za-z0-9_]*=/)) print substr(l, 1, RLENGTH - 1)
      }
    }' | awk -v stop="$_EXAM_STOP" 'length($0) >= 4 && index(stop, " " $0 " ") == 0 && !seen[$0]++'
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
  local dir="$1" force="" sys user out idf case id model adapter now leak rc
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
    if [ -z "$force" ] && jq -e --arg i "$id" 'select(.id == $i)' "$dir/tickets.jsonl" | grep -q .; then continue; fi
    jq -r .ticket <<<"$case" > "$user"
    rc=0; model_call ticket-rewrite "$id" "$adapter" "$model" - "$sys" "$user" "$out" || rc=$?
    if [ "$rc" -ne 0 ] || [ "$(head -n1 "$out/result.txt" 2>/dev/null)" != "OK: yes" ] \
       || ! grep -qx '===BODY===' "$out/result.txt"; then
      log "rewrite of $id failed or malformed (rc=$rc); will retry on the next run"
      continue
    fi
    sed '1,/^===BODY===$/d' "$out/result.txt" > "$work/body"
    [ -s "$work/body" ] || { log "rewrite of $id is empty"; continue; }
    jq -r --arg i "$id" 'select(.id == $i) | .idents[]' "$dir/idents.jsonl" 2>/dev/null > "$idf" || : > "$idf"
    leak=$(exam_leak_scan "$work/body" "$idf" | jq -Rsc 'split("\n") | map(select(length > 0))') || true
    now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
    if [ -n "$force" ]; then
      jq -c --arg i "$id" 'select(.id != $i)' "$dir/tickets.jsonl" > "$work/t.new" && command mv "$work/t.new" "$dir/tickets.jsonl"
    fi
    jq -nc --arg id "$id" --rawfile body "$work/body" --argjson leak "$leak" --arg at "$now" \
      --arg model "$(jq -r '.model_resolved // ""' "$out/meta.json" 2>/dev/null)" '
      {id: $id, rewritten: ($body | rtrimstr("\n")),
       status: (if ($leak | length) > 0 then "rejected_leak" else "unreviewed" end),
       gold: null, leak: $leak, rewritten_at: $at, model_resolved: $model,
       reviewed_at: null, reviewer: null}' >> "$dir/tickets.jsonl"
  done 3< "$dir/cases.jsonl"
  command rm -rf "$work"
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
      jq -r --arg i "$id" 'select(.id == $i) | .ticket | split("\n")[0] | ltrimstr("# ")' "$dir/cases.jsonl" 2>/dev/null | head -n1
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

# exam_case_usable ID SPLIT [DATA_DIR] -- may this case run in SPLIT? Dev takes
# any ticket not rejected (unreviewed included); test only accepted or edited.
exam_case_usable() {
  local id="$1" split="$2" dir="${3:-}" st
  [ -n "$dir" ] || dir=$(_exam_dir) || return 1
  [ -s "$dir/tickets.jsonl" ] || return 1
  st=$(jq -r --arg i "$id" 'select(.id == $i) | .status' "$dir/tickets.jsonl" | head -n1)
  case "$split:$st" in
    test:accepted|test:edited) return 0 ;;
    dev:unreviewed|dev:accepted|dev:edited) return 0 ;;
    *) return 1 ;;
  esac
}

cmd_exam() {
  local sub="${1:-}" dir batch=5 reviewer="${USER:-unknown}" force=""
  case "$sub" in rewrite|review|trust) shift ;; *) die "usage: igor exam rewrite [--force] | review [--batch N] [--reviewer NAME] | trust" ;; esac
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
  esac
}
