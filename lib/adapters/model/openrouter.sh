#!/usr/bin/env bash
# lib/adapters/model/openrouter.sh -- many providers' models behind one
# OpenAI-compatible API (OpenAI, Google, xAI, ...), one-shot.
#
# For calls and judges. Routes only to providers that don't collect data
# (provider.data_collection=deny) and that support every parameter sent
# (require_parameters), so structured output is never silently dropped.
#
# Config: IGOR_OPENROUTER_KEY_FILE (read at use; sent to curl on stdin),
# IGOR_OPENROUTER_BASE_URL (default https://openrouter.ai/api/v1),
# IGOR_OPENROUTER_ZDR=1 (zero-data-retention endpoints only),
# IGOR_CALL_TIMEOUT_S (default 300; retries fit inside it),
# IGOR_OPENROUTER_RETRY_CAP_S (longest retry wait honored, default 30).

_OPENROUTER_SRC="${BASH_SOURCE[0]}"

openrouter_capabilities() { echo "call judge effort cost tokens"; }

openrouter_version() { printf 'chat-completions+%s\n' "$(sha256_hex < "$_OPENROUTER_SRC" | cut -c1-8)"; }

# _openrouter_send BODY_FILE OUT_DIR -- POST with retries; response in
# OUT_DIR/.response.json; echoes the HTTP status (or nokey / timeout).
_openrouter_send() {
  local body="$1" out="$2" key status attempt wait left t0 budget="${IGOR_CALL_TIMEOUT_S:-300}"
  local url="${IGOR_OPENROUTER_BASE_URL:-https://openrouter.ai/api/v1}/chat/completions"
  key=$(head -n1 "${IGOR_OPENROUTER_KEY_FILE:-/nonexistent}" 2>/dev/null || true)
  [ -n "$key" ] || { echo nokey; return; }
  t0=$(date +%s)
  for attempt in 1 2 3 4; do
    left=$(( budget - ($(date +%s) - t0) ))
    [ "$left" -gt 0 ] || { echo timeout; return; }
    status=$(printf 'header = "Authorization: Bearer %s"\n' "$key" \
      | curl -sS --config - -X POST -H 'Content-Type: application/json' \
          --max-time "$left" --data-binary "@$body" \
          -o "$out/.response.json" -D "$out/.headers" -w '%{http_code}' "$url" 2>"$out/.curl-err") || status=000
    case "$status" in
      408|429|500|502|503|524|529)
        [ "$attempt" -lt 4 ] || break
        wait=$(tr -d '\r' < "$out/.headers" | awk -F': *' 'tolower($1)=="retry-after"{print $2}')
        [[ "$wait" =~ ^[0-9]+$ ]] || wait=$(awk -v n="$attempt" 'BEGIN{print 2^(n-1)}')
        wait=$(awk -v w="$wait" -v c="${IGOR_OPENROUTER_RETRY_CAP_S:-30}" -v l="$(( budget - ($(date +%s) - t0) ))" \
          'BEGIN{m = w; if (c < m) m = c; if (l < m) m = l; if (m < 0) m = 0; print m}')
        sleep "$wait" ;;
      *) break ;;
    esac
  done
  echo "$status"
}

# _openrouter_finish STATUS LATENCY OUT_DIR -- meta.json from the result;
# prints the message text on success; returns 1 on failure.
_openrouter_finish() {
  local status="$1" lat="$2" out="$3" r="$3/.response.json" in_tok out_tok cost
  if [ "$status" = nokey ]; then
    model_meta_write "$out" false auth null null null 0 "openrouter key file missing or empty: ${IGOR_OPENROUTER_KEY_FILE:-unset}"
    return 1
  fi
  if [ "$status" != 200 ]; then
    local kind=other
    case "$status" in 401|403) kind=auth ;; 402|429) kind=limit ;; esac
    model_meta_write "$out" false "$kind" null null null "$lat" \
      "openrouter HTTP $status: $(jq -r '.error.message // empty' "$r" 2>/dev/null | head -c 200) $(head -c 200 "$out/.curl-err" 2>/dev/null)"
    return 1
  fi
  in_tok=$(jq '.usage.prompt_tokens | if type == "number" then . else null end' "$r")
  out_tok=$(jq '.usage.completion_tokens | if type == "number" then . else null end' "$r")
  cost=$(jq '.usage.cost | if type == "number" then . else null end' "$r")
  if jq -e '.choices[0] | (.message.refusal | type == "string" and length > 0) or .finish_reason == "content_filter"' "$r" >/dev/null; then
    model_meta_write "$out" false refusal "$cost" "$in_tok" "$out_tok" "$lat" \
      "refusal: $(jq -r '.choices[0].message.refusal // .choices[0].finish_reason' "$r" | head -c 200)"
    return 1
  fi
  if [ "$(jq -r '.choices[0].finish_reason' "$r")" = length ]; then
    model_meta_write "$out" false other "$cost" "$in_tok" "$out_tok" "$lat" "hit the length limit"
    return 1
  fi
  model_meta_write "$out" true ok "$cost" "$in_tok" "$out_tok" "$lat" ok
  # The answering host goes with the model: the same open-weights model
  # can score differently on different hosts.
  model_meta_set "$out" model_resolved "$(jq '(.model | if type == "string" then . else null end) as $m
    | if $m and (.provider | type) == "string" then "\($m) via \(.provider)" else $m end' "$r")"
  jq -r '.choices[0].message.content // ""' "$r"
}

# _openrouter_common MODEL EFFORT -- JSON fields every request carries.
# MODEL may pin one serving endpoint as MODEL@ENDPOINT (e.g.
# openai/gpt-oss-120b@deepinfra/bf16): open-weights models are served by
# many hosts at different quantizations, so an eval names the one it means.
# A pinned call never falls back to another host.
_openrouter_common() {
  local model="${1%@*}" pin=""
  [ "$model" = "$1" ] || pin="${1##*@}"
  jq -n --arg m "$model" --arg pin "$pin" --arg e "$2" --arg zdr "${IGOR_OPENROUTER_ZDR:-}" '
    {model: $m, provider: ({data_collection: "deny", require_parameters: true}
       + (if $zdr == "1" then {zdr: true} else {} end)
       + (if $pin == "" then {} else {only: [$pin], allow_fallbacks: false} end))}
    + (if $e == "-" then {} else {reasoning: {effort: $e}} end)'
}

# openrouter_call MODEL EFFORT SYSTEM_FILE USER_FILE OUT_DIR
openrouter_call() {
  local model="$1" effort="$2" out="$5" start status text
  mkdir -p "$out"; start=$(now_ms)
  jq -n --argjson c "$(_openrouter_common "$model" "$effort")" --rawfile sys "$3" --rawfile usr "$4" '
    $c + {max_completion_tokens: 16000,
          messages: [{role: "system", content: $sys}, {role: "user", content: $usr}]}' > "$out/.request.json"
  status=$(_openrouter_send "$out/.request.json" "$out")
  text=$(_openrouter_finish "$status" "$(( $(now_ms) - start ))" "$out") || return 1
  printf '%s\n' "$text" > "$out/result.txt"
}

# openrouter_judge MODEL EFFORT QUESTION_FILE STATE_FILE OUT_DIR
openrouter_judge() {
  local model="$1" effort="$2" question="$3" state="$4" out="$5" start status text choice conf
  mkdir -p "$out"; start=$(now_ms)
  jq -n --argjson c "$(_openrouter_common "$model" "$effort")" --slurpfile q "$question" --rawfile st "$state" '
    $q[0] as $q
    | $c + {max_completion_tokens: 4096,
        messages: [
          {role: "system", content: ("You are a precise classifier.\n\n" + $q.instructions + "\n\nChoices:\n"
             + ([$q.criteria | to_entries[] | "- " + .key + ": " + .value] | join("\n"))
             + "\n\nThe input is JSON. Answer with the choice and your confidence from 0 to 1.")},
          {role: "user", content: $st}],
        response_format: {type: "json_schema", json_schema: {name: "decision", strict: true, schema: {
          type: "object", additionalProperties: false, required: ["choice", "confidence"],
          properties: {choice: {type: "string", enum: ($q.criteria | keys_unsorted)},
                       confidence: {type: "number"}}}}}}' > "$out/.request.json"
  status=$(_openrouter_send "$out/.request.json" "$out")
  text=$(_openrouter_finish "$status" "$(( $(now_ms) - start ))" "$out") || return 1
  choice=$(jq -r '.choice // empty' <<<"$text" 2>/dev/null || true)
  if [ -z "$choice" ] || ! jq -e --arg c "$choice" '.criteria | has($c)' "$question" >/dev/null; then
    jq --arg d "judge reply not a valid choice: ${text:0:200}" '.ok = false | .kind = "other" | .detail = $d' \
      "$out/meta.json" > "$out/meta.json.tmp" && command mv -f "$out/meta.json.tmp" "$out/meta.json"
    return 1
  fi
  conf=$(jq '.confidence | if type == "number" and . >= 0 and . <= 1 then . else null end' <<<"$text")
  printf '%s\n' "$choice" > "$out/result.txt"
  model_meta_set "$out" confidence "$conf"
}
