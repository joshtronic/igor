#!/usr/bin/env bash
# lib/label.sh -- the operator hand-labels eval cases: gold answers.
# One key per case: 1..n picks a choice, s skips, q quits (labels so far are
# kept). Works the same piped or at a terminal.

# label_split ID -- deterministic dev/test split: test when sha256(id) starts 0-7.
label_split() {
  local d
  d=$(printf '%s' "$1" | sha256_hex | cut -c1)
  if [[ "$d" =~ [0-7] ]]; then echo test; else echo dev; fi
}

# _label_key -- read one key: a single keypress at a TTY, else one line.
_label_key() {
  local k
  if [ -t 0 ]; then IFS= read -rsn1 k || return 1; echo >&2
  else IFS= read -r k || return 1; fi
  printf '%s' "${k:0:1}"
}

# _label_ask CASE_JSON I TOTAL CHOICE... -- show a case (never a prior
# answer) and read a choice. Echoes "<answer>\t<decide_ms>", "skip", or
# "quit"; returns 1 at end of input.
_label_ask() {
  local case="$1" i="$2" total="$3"; shift 3
  local choices=("$@") key idx t0 n=1 c
  {
    printf '\n[%d/%d] %s\n' "$i" "$total" "$(jq -r .id <<<"$case")"
    jq -r '.state | "  \(.subject // "")\n  \(.diffstat // "")", ((.files // [])[:20][] | "    " + .)' <<<"$case"
    for c in "${choices[@]}"; do printf '  %d) %s' "$n" "$c"; n=$((n + 1)); done
    printf '   s) skip   q) quit\n> '
  } >&2
  t0=$(now_ms)
  while :; do
    key=$(_label_key) || return 1
    case "$key" in
      q) echo quit; return 0 ;;
      s) echo skip; return 0 ;;
      [1-9])
        idx=$((key - 1))
        if [ "$idx" -lt "${#choices[@]}" ]; then
          printf '%s\t%s\n' "${choices[$idx]}" "$(( $(now_ms) - t0 ))"
          return 0
        fi ;;
    esac
  done
}

# _label_record ID SPLIT_OR_EMPTY LABELER ANSWER DECIDE_MS -- one label line
# with provenance: when, how long the decision took, the rubric in force.
_label_record() {
  jq -nc --arg id "$1" --arg split "$2" --arg l "$3" --arg a "$4" --argjson ms "$5" \
    --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg rubric "${IGOR_LABEL_RUBRIC:-}" '
    {id: $id} + (if $split == "" then {} else {split: $split} end)
    + {labeler: $l, answer: $a, labeled_at: $at, decide_ms: $ms}
    + (if $rubric == "" then {} else {rubric: $rubric} end)'
}

# label_run DATA_DIR LABELER CHOICE... -- label every case not yet labeled.
label_run() {
  local dir="$1" labeler="$2"; shift 2
  local have todo total i=0 case out
  touch "$dir/labels.jsonl"
  have=$(jq -sc '[.[].id]' "$dir/labels.jsonl")
  todo=$(jq -c --argjson have "$have" 'select(.id as $i | $have | index($i) | not)' "$dir/cases.jsonl")
  [ -n "$todo" ] || { log "nothing left to label"; return 0; }
  total=$(wc -l <<<"$todo")
  while IFS= read -r case <&3; do
    i=$((i + 1))
    out=$(_label_ask "$case" "$i" "$total" "$@") || return 0
    case "$out" in
      quit) return 0 ;;
      skip) continue ;;
    esac
    local id; id=$(jq -r .id <<<"$case")
    _label_record "$id" "$(label_split "$id")" "$labeler" "${out%%$'\t'*}" "${out##*$'\t'}" >> "$dir/labels.jsonl"
  done 3<<<"$todo"
}

# label_recheck DATA_DIR LABELER N CHOICE... -- blind re-label of N random
# past cases into labels.recheck.jsonl (intra-rater reliability). Originals
# are never shown and never changed. IGOR_RECHECK_SEED fixes the sample;
# IGOR_RECHECK_SPLIT limits it to one split.
label_recheck() {
  local dir="$1" labeler="$2" n="$3"; shift 3
  local pick total i=0 case out id
  [ -s "$dir/labels.jsonl" ] || die "nothing labeled yet in $dir"
  pick=$(jq -r --arg l "$labeler" --arg sp "${IGOR_RECHECK_SPLIT:-}" \
      'select(.labeler == $l and ($sp == "" or .split == $sp)) | .id' "$dir/labels.jsonl" \
    | awk -v seed="${IGOR_RECHECK_SEED:-$RANDOM}" 'BEGIN{srand(seed)} {print rand() "\t" $0}' \
    | sort -k1,1 | head -n "$n" | cut -f2-)
  total=$(wc -l <<<"$pick")
  while IFS= read -r id <&3; do
    i=$((i + 1))
    case=$(jq -c --arg i "$id" 'select(.id == $i)' "$dir/cases.jsonl" | head -n1)
    [ -n "$case" ] || continue
    out=$(_label_ask "$case" "$i" "$total" "$@") || return 0
    case "$out" in
      quit) return 0 ;;
      skip) continue ;;
    esac
    _label_record "$id" "" "$labeler" "${out%%$'\t'*}" "${out##*$'\t'}" >> "$dir/labels.recheck.jsonl"
  done 3<<<"$pick"
}

# label_agreement DATA_DIR -- how often rechecks agree with the original
# labels, Cohen's kappa (agreement corrected for chance), which cases flipped,
# and how stale the last recheck is.
label_agreement() {
  local dir="$1"
  [ -s "$dir/labels.recheck.jsonl" ] || die "no rechecks yet; run igor label <suite> --recheck N"
  jq -rn --slurpfile o "$dir/labels.jsonl" --slurpfile r "$dir/labels.recheck.jsonl" --arg now "$(date -u +%s)" '
    ($o | map({(.id): .answer}) | add) as $orig
    | [$r[] | select($orig[.id] != null) | {id, a: $orig[.id], b: .answer}] as $pairs
    | ($pairs | length) as $n
    | if $n == 0 then "no rechecked cases match an original label" else
      ($pairs | map(select(.a == .b)) | length) as $agree
      | ($agree / $n) as $po
      | ([$pairs[].a, $pairs[].b] | unique) as $labels
      | ([$labels[] as $k | (($pairs | map(select(.a == $k)) | length) / $n) * (($pairs | map(select(.b == $k)) | length) / $n)] | add) as $pe
      | ([$r[].labeled_at | fromdateiso8601] | max) as $last
      | "rechecked \($n) cases: \($agree) agree (\($po * 100 | round)%), kappa "
        + (if $pe >= 1 then "n/a" else (($po - $pe) / (1 - $pe) * 100 | round / 100 | tostring
            | if test("\\.") then (. + "0")[0:4] else . + ".00" end) end),
        ("\((($now | tonumber) - $last) / 86400 | floor) days since the last recheck"),
        ($pairs[] | select(.a != .b) | "  \(.id): \(.a) -> \(.b)")
      end'
}

# label_choices SUITE_DIR GIVEN -- the answer set: the question's criteria
# keys by default; a given list must be a subset of them (a typo would make
# gold labels that can never match).
label_choices() {
  local dir="$1" given="$2" keys c
  if [ -f "$dir/question.json" ]; then
    keys=$(jq -r '.criteria | keys_unsorted | join(" ")' "$dir/question.json")
    [ -n "$given" ] || { printf '%s\n' "$keys"; return 0; }
    for c in $given; do
      [[ " $keys " == *" $c "* ]] || die "choice '$c' is not one of the question's criteria: $keys"
    done
  fi
  [ -n "$given" ] || die "--choices is required for suites without question.json"
  printf '%s\n' "$given"
}

cmd_label() {
  local suite="${1:?usage: igor label <suite> --labeler <id> [--choices \"a b c\"] [--recheck N [--split dev|test] | --agreement]}"
  local labeler="" choice_list="" recheck="" agreement=""
  shift
  while [ $# -gt 0 ]; do
    case "$1" in
      --labeler) labeler="$2"; shift 2 ;;
      --choices) choice_list="$2"; shift 2 ;;
      --recheck) recheck="$2"; shift 2 ;;
      --split) export IGOR_RECHECK_SPLIT="$2"; shift 2 ;;
      --agreement) agreement=1; shift ;;
      *) die "unknown option: $1" ;;
    esac
  done
  local def data; def=$(eval_suite_dir "$suite"); data=$(eval_data_dir "$def")
  if [ -n "$agreement" ]; then label_agreement "$data"; return; fi
  [ -n "$labeler" ] || die "--labeler is required"
  read -ra picked <<<"$(label_choices "$def" "$choice_list")"
  IGOR_LABEL_RUBRIC=$(eval_input_hash "$def" | cut -c1-12); export IGOR_LABEL_RUBRIC
  if [ -n "$recheck" ]; then
    [[ "$recheck" =~ ^[0-9]+$ ]] || die "--recheck takes a number"
    label_recheck "$data" "$labeler" "$recheck" "${picked[@]}"
  else
    label_run "$data" "$labeler" "${picked[@]}"
  fi
}
