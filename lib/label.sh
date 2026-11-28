#!/usr/bin/env bash
# lib/label.sh -- the scientist hand-labels eval cases: gold answers.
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

# label_run SUITE_DIR LABELER CHOICE...
label_run() {
  local dir="$1" labeler="$2"; shift 2
  local choices=("$@") have todo total i=0 case id key idx
  touch "$dir/labels.jsonl"
  have=$(jq -sc '[.[].id]' "$dir/labels.jsonl")
  todo=$(jq -c --argjson have "$have" 'select(.id as $i | $have | index($i) | not)' "$dir/cases.jsonl")
  [ -n "$todo" ] || { log "nothing left to label"; return 0; }
  total=$(wc -l <<<"$todo")
  while IFS= read -r case <&3; do
    i=$((i + 1)); id=$(jq -r .id <<<"$case")
    {
      printf '\n[%d/%d] %s\n' "$i" "$total" "$id"
      jq -r '.state | "  \(.subject // "")\n  \(.diffstat // "")", ((.files // [])[:20][] | "    " + .)' <<<"$case"
      local n=1 c; for c in "${choices[@]}"; do printf '  %d) %s' "$n" "$c"; n=$((n + 1)); done
      printf '   s) skip   q) quit\n> '
    } >&2
    while :; do
      key=$(_label_key) || return 0
      case "$key" in
        q) return 0 ;;
        s) break ;;
        [1-9])
          idx=$((key - 1))
          if [ "$idx" -lt "${#choices[@]}" ]; then
            jq -nc --arg id "$id" --arg split "$(label_split "$id")" --arg l "$labeler" \
              --arg a "${choices[$idx]}" '{id:$id, split:$split, labeler:$l, answer:$a}' >> "$dir/labels.jsonl"
            break
          fi ;;
      esac
    done
  done 3<<<"$todo"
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
  local suite="${1:?usage: igor label <suite> --labeler <id> [--choices \"a b c\"]}" labeler="" choice_list=""
  shift
  while [ $# -gt 0 ]; do
    case "$1" in
      --labeler) labeler="$2"; shift 2 ;;
      --choices) choice_list="$2"; shift 2 ;;
      *) die "unknown option: $1" ;;
    esac
  done
  [ -n "$labeler" ] || die "--labeler is required"
  local def; def=$(eval_suite_dir "$suite")
  read -ra picked <<<"$(label_choices "$def" "$choice_list")"
  label_run "$(eval_data_dir "$def")" "$labeler" "${picked[@]}"
}
