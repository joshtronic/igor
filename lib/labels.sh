#!/usr/bin/env bash
# lib/labels.sh -- parse model output written as label lines plus a body.
#
#   VERDICT: low
#   REASON: docs only
#   ===BODY===
#   anything, verbatim
#
# Models never hand-write JSON around a long body; the harness builds JSON
# here. Anything before the first label (chatter, or a truncated head from an
# exhausted output budget) is rejected rather than half-parsed.

# labels_parse FILE REQUIRED_KEY... -- JSON object of labels plus "body".
labels_parse() {
  local file="$1"; shift
  local obj='{}' line key val in_body=0 seen_label=0 body="" first_body=1
  local re='^([A-Z][A-Z0-9_]*): ?(.*)$'
  while IFS= read -r line || [ -n "$line" ]; do
    if [ "$in_body" -eq 1 ]; then
      if [ "$first_body" -eq 1 ]; then body="$line"; first_body=0
      else body+=$'\n'"$line"; fi
      continue
    fi
    if [ "$line" = "===BODY===" ]; then in_body=1; continue; fi
    if [[ "$line" =~ $re ]]; then
      key="${BASH_REMATCH[1]}"; val="${BASH_REMATCH[2]}"
      if jq -e --arg k "$key" 'has($k)' <<<"$obj" >/dev/null; then
        log "labels: duplicate label $key in $file"; return 1
      fi
      obj=$(jq -c --arg k "$key" --arg v "$val" '. + {($k): $v}' <<<"$obj")
      seen_label=1
      continue
    fi
    [ -z "${line//[[:space:]]/}" ] && continue
    if [ "$seen_label" -eq 0 ]; then
      log "labels: preamble before first label in $file: ${line:0:60}"
    else
      log "labels: unexpected line among labels in $file: ${line:0:60}"
    fi
    return 1
  done < "$file"
  for key in "$@"; do
    jq -e --arg k "$key" 'has($k)' <<<"$obj" >/dev/null \
      || { log "labels: missing required label $key in $file"; return 1; }
  done
  # The body can exceed the OS argument limit (128KB per argument on Linux), so
  # it reaches jq through a file, never argv.
  local bf rc=0
  bf=$(mktemp) || return 1
  printf '%s' "$body" > "$bf"
  jq -c --rawfile b "$bf" '. + {body: $b}' <<<"$obj" || rc=$?
  command rm -f "$bf"
  return "$rc"
}

# labels_choice FILE KEY ALLOWED... -- echo KEY's value if it is one of ALLOWED.
labels_choice() {
  local file="$1" key="$2" val a; shift 2
  val=$(labels_parse "$file" "$key" | jq -r --arg k "$key" '.[$k]') || return 1
  for a in "$@"; do
    [ "$val" = "$a" ] && { printf '%s\n' "$val"; return 0; }
  done
  log "labels: $key='$val' not in: $*"
  return 1
}
