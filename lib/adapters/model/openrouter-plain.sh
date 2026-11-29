#!/usr/bin/env bash
# lib/adapters/model/openrouter-plain.sh -- OpenRouter for models without
# structured-output support (e.g. Amazon Nova). Same transport and routing as
# the openrouter adapter, but the judge asks for two label lines (CHOICE /
# CONFIDENCE) and the strict label parser decides; anything else is rejected.

# shellcheck source=lib/adapters/model/openrouter.sh
source "$(dirname "${BASH_SOURCE[0]}")/openrouter.sh"
_OPENROUTER_PLAIN_SRC="${BASH_SOURCE[0]}"

openrouter_plain_capabilities() { echo "call judge effort cost tokens"; }

openrouter_plain_version() {
  printf 'chat-completions-plain+%s\n' "$(cat "$_OPENROUTER_PLAIN_SRC" "$_OPENROUTER_SRC" | sha256_hex | cut -c1-8)"
}

# Same routing as openrouter, require_parameters included: it only requires
# what's sent, so it still guarantees reasoning.effort and the token limit.
_openrouter_plain_common() { _openrouter_common "$1" "$2"; }

# openrouter_plain_call MODEL EFFORT SYSTEM_FILE USER_FILE OUT_DIR
openrouter_plain_call() {
  local model="$1" effort="$2" out="$5" start status text
  mkdir -p "$out"; start=$(now_ms)
  jq -n --argjson c "$(_openrouter_plain_common "$model" "$effort")" --rawfile sys "$3" --rawfile usr "$4" '
    $c + {max_completion_tokens: 16000,
          messages: [{role: "system", content: $sys}, {role: "user", content: $usr}]}' > "$out/.request.json"
  status=$(_openrouter_send "$out/.request.json" "$out")
  text=$(_openrouter_finish "$status" "$(( $(now_ms) - start ))" "$out") || return 1
  printf '%s\n' "$text" > "$out/result.txt"
}

# openrouter_plain_judge MODEL EFFORT QUESTION_FILE STATE_FILE OUT_DIR
openrouter_plain_judge() {
  local model="$1" effort="$2" question="$3" state="$4" out="$5" start status choices choice conf
  mkdir -p "$out"; start=$(now_ms)
  choices=$(jq -r '.criteria | keys_unsorted | join(" ")' "$question")
  jq -n --argjson c "$(_openrouter_plain_common "$model" "$effort")" --slurpfile q "$question" \
        --rawfile st "$state" --arg list "${choices// /, }" '
    $q[0] as $q
    | $c + {max_completion_tokens: 4096,
        messages: [
          {role: "system", content: ("You are a precise classifier.\n\n" + $q.instructions + "\n\nChoices:\n"
             + ([$q.criteria | to_entries[] | "- " + .key + ": " + .value] | join("\n"))
             + "\n\nThe input is JSON. Reply with exactly two lines and nothing else:\nCHOICE: <one of: " + $list
             + ">\nCONFIDENCE: <a number from 0 to 1>")},
          {role: "user", content: $st}]}' > "$out/.request.json"
  status=$(_openrouter_send "$out/.request.json" "$out")
  _openrouter_finish "$status" "$(( $(now_ms) - start ))" "$out" | tr -d '\r' > "$out/.reply.txt"
  [ "${PIPESTATUS[0]}" -eq 0 ] || return 1
  # shellcheck disable=SC2086
  if ! choice=$(labels_choice "$out/.reply.txt" CHOICE $choices 2>/dev/null); then
    jq --arg d "unparseable judge reply: $(head -c 200 "$out/.reply.txt")" '.ok = false | .kind = "other" | .detail = $d' \
      "$out/meta.json" > "$out/meta.json.tmp" && command mv -f "$out/meta.json.tmp" "$out/meta.json"
    return 1
  fi
  conf=$(labels_parse "$out/.reply.txt" CHOICE | jq -r '.CONFIDENCE // empty')
  [[ "$conf" =~ ^(0(\.[0-9]+)?|1(\.0+)?)$ ]] || conf=null
  printf '%s\n' "$choice" > "$out/result.txt"
  model_meta_set "$out" confidence "$conf"
}
