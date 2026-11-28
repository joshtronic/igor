#!/usr/bin/env bash
# lib/adapters/model/anthropic-api.sh -- the Anthropic Messages API, one-shot.
#
# For calls and judges: one request, one response, exact tokens, a priced
# cost, and refusals reported by stop_reason. Billed per token to a dedicated
# Console API key (never the subscription; claude -p stays for agentic turns).
#
# Config: IGOR_ANTHROPIC_API_KEY_FILE (read at use; sent to curl on stdin,
# never argv), IGOR_ANTHROPIC_BASE_URL (default https://api.anthropic.com),
# IGOR_CALL_TIMEOUT_S (default 300; retries fit inside it),
# IGOR_ANTHROPIC_RETRY_CAP_S (longest retry wait honored, default 30).

_ANTHROPIC_API_SRC="${BASH_SOURCE[0]}"
_ANTHROPIC_API_VERSION=2026-10-21

anthropic_api_capabilities() { echo "call judge effort cost tokens"; }

anthropic_api_version() { printf 'messages-%s+%s\n' "$_ANTHROPIC_API_VERSION" "$(sha256_hex < "$_ANTHROPIC_API_SRC" | cut -c1-8)"; }

# _anthropic_api_price MODEL -- "input output cache_read cache_write" in $ per
# million tokens, or nothing for an unknown model (cost is then unknown).
# Source: Anthropic pricing as of 2026-11. Cache reads/writes are priced as
# published where listed, else at the standard 0.1x / 1.25x of input.
_anthropic_api_price() {
  case "$1" in
    claude-haiku-5-5)  echo "0.10 0.50 0.01 0.125" ;;
    claude-sonnet-5-5) echo "2.00 10.00 0.10 2.50" ;;
    claude-opus-5-5)   echo "4.00 20.00 0.20 5.00" ;;
    claude-fable-5-2)  echo "8.00 40.00 0.20 10.00" ;;
  esac
}

# _anthropic_api_send MODEL BODY_FILE OUT_DIR -- POST with retries; leaves the
# response in OUT_DIR/.response.json and echoes the HTTP status.
_anthropic_api_send() {
  local body="$2" out="$3" key status attempt wait left t0 budget="${IGOR_CALL_TIMEOUT_S:-300}"
  local url="${IGOR_ANTHROPIC_BASE_URL:-https://api.anthropic.com}/v1/messages"
  key=$(head -n1 "${IGOR_ANTHROPIC_API_KEY_FILE:-/nonexistent}" 2>/dev/null || true)
  [ -n "$key" ] || { echo nokey; return; }
  t0=$(date +%s)
  for attempt in 1 2 3 4; do
    left=$(( budget - ($(date +%s) - t0) ))
    [ "$left" -gt 0 ] || { echo timeout; return; }
    status=$(printf 'header = "x-api-key: %s"\n' "$key" \
      | curl -sS --config - -X POST -H "anthropic-version: $_ANTHROPIC_API_VERSION" \
          -H 'content-type: application/json' --max-time "$left" --data-binary "@$body" \
          -o "$out/.response.json" -D "$out/.headers" -w '%{http_code}' "$url" 2>"$out/.curl-err") || status=000
    case "$status" in
      429|500|502|503|529)
        [ "$attempt" -lt 4 ] || break
        wait=$(tr -d '\r' < "$out/.headers" | awk -F': *' 'tolower($1)=="retry-after"{print $2}')
        [[ "$wait" =~ ^[0-9]+$ ]] || wait=$(awk -v n="$attempt" 'BEGIN{print 2^(n-1)}')
        wait=$(awk -v w="$wait" -v c="${IGOR_ANTHROPIC_RETRY_CAP_S:-30}" -v l="$(( budget - ($(date +%s) - t0) ))" \
          'BEGIN{m = w; if (c < m) m = c; if (l < m) m = l; if (m < 0) m = 0; print m}')
        sleep "$wait" ;;
      *) break ;;
    esac
  done
  echo "$status"
}

# _anthropic_api_finish MODEL STATUS LATENCY OUT_DIR -- turn the HTTP result
# into meta.json; prints the response text on success. Returns 1 on failure.
_anthropic_api_finish() {
  local model="$1" status="$2" lat="$3" out="$4" r="$4/.response.json" price cost in_tok out_tok
  if [ "$status" = nokey ]; then
    model_meta_write "$out" false auth null null null 0 "anthropic API key file missing or empty: ${IGOR_ANTHROPIC_API_KEY_FILE:-unset}"
    return 1
  fi
  if [ "$status" != 200 ]; then
    local kind=other
    case "$status" in 401|403) kind=auth ;; 429) kind=limit ;; esac
    model_meta_write "$out" false "$kind" null null null "$lat" \
      "anthropic HTTP $status: $(jq -r '.error.message // empty' "$r" 2>/dev/null | head -c 200) $(head -c 200 "$out/.curl-err" 2>/dev/null)"
    return 1
  fi
  in_tok=$(jq '.usage | (.input_tokens // 0) + (.cache_read_input_tokens // 0) + (.cache_creation_input_tokens // 0)' "$r")
  out_tok=$(jq '.usage.output_tokens // 0' "$r")
  price=$(_anthropic_api_price "$model")
  if [ -n "$price" ]; then
    cost=$(jq -n --argjson u "$(jq -c .usage "$r")" --arg p "$price" '
      ($p | split(" ") | map(tonumber)) as [$i, $o, $cr, $cw]
      | ((($u.input_tokens // 0) * $i) + (($u.output_tokens // 0) * $o)
         + (($u.cache_read_input_tokens // 0) * $cr) + (($u.cache_creation_input_tokens // 0) * $cw)) / 1000000')
  else
    cost=null
  fi
  case "$(jq -r '.stop_reason' "$r")" in
    refusal)
      model_meta_write "$out" false refusal "$cost" "$in_tok" "$out_tok" "$lat" \
        "refusal: $(jq -r '.stop_details.category // "uncategorized"' "$r")"
      return 1 ;;
    max_tokens)
      model_meta_write "$out" false other "$cost" "$in_tok" "$out_tok" "$lat" "hit max_tokens"
      return 1 ;;
  esac
  model_meta_write "$out" true ok "$cost" "$in_tok" "$out_tok" "$lat" ok
  model_meta_set "$out" model_resolved "$(jq '.model | if type == "string" then . else null end' "$r")"
  jq -r '[.content[] | select(.type == "text") | .text] | join("")' "$r"
}

# anthropic_api_call MODEL EFFORT SYSTEM_FILE USER_FILE OUT_DIR
anthropic_api_call() {
  local model="$1" effort="$2" out="$5" start status text
  mkdir -p "$out"; start=$(now_ms)
  jq -n --arg m "$model" --arg e "$effort" --rawfile sys "$3" --rawfile usr "$4" '
    {model: $m, max_tokens: 16000, system: $sys, messages: [{role: "user", content: $usr}]}
    + (if $e == "-" then {} else {output_config: {effort: $e}} end)' > "$out/.request.json"
  status=$(_anthropic_api_send "$model" "$out/.request.json" "$out")
  text=$(_anthropic_api_finish "$model" "$status" "$(( $(now_ms) - start ))" "$out") || return 1
  printf '%s\n' "$text" > "$out/result.txt"
}

# anthropic_api_judge MODEL EFFORT QUESTION_FILE STATE_FILE OUT_DIR -- one
# structured-output call whose schema allows only the criteria keys.
anthropic_api_judge() {
  local model="$1" effort="$2" question="$3" state="$4" out="$5" start status text choice conf
  mkdir -p "$out"; start=$(now_ms)
  jq -n --arg m "$model" --arg e "$effort" --slurpfile q "$question" --rawfile st "$state" '
    $q[0] as $q
    | {model: $m, max_tokens: 4096,
       system: ("You are a precise classifier.\n\n" + $q.instructions + "\n\nChoices:\n"
                + ([$q.criteria | to_entries[] | "- " + .key + ": " + .value] | join("\n"))
                + "\n\nThe input is JSON. Answer with the choice and your confidence from 0 to 1."),
       messages: [{role: "user", content: $st}],
       output_config: ({format: {type: "json_schema", schema: {
         type: "object", additionalProperties: false, required: ["choice", "confidence"],
         properties: {choice: {type: "string", enum: ($q.criteria | keys_unsorted)},
                      confidence: {type: "number"}}}}}
         + (if $e == "-" then {} else {effort: $e} end))}' > "$out/.request.json"
  status=$(_anthropic_api_send "$model" "$out/.request.json" "$out")
  text=$(_anthropic_api_finish "$model" "$status" "$(( $(now_ms) - start ))" "$out") || return 1
  choice=$(jq -r '.choice // empty' <<<"$text" 2>/dev/null || true)
  if [ -z "$choice" ] || ! jq -e --arg c "$choice" '.criteria | has($c)' "$question" >/dev/null; then
    jq --arg d "judge reply not a valid choice: ${text:0:200}" '.ok = false | .kind = "other" | .detail = $d' \
      "$out/meta.json" > "$out/meta.json.tmp" && command mv -f "$out/meta.json.tmp" "$out/meta.json"
    return 1
  fi
  conf=$(jq '.confidence | if type == "number" and . >= 0 and . <= 1 then . else null end' <<<"$text")
  printf '%s\n' "$choice" > "$out/result.txt"
  jq --argjson c "$conf" '.confidence = $c' "$out/meta.json" > "$out/meta.json.tmp" \
    && command mv -f "$out/meta.json.tmp" "$out/meta.json"
}
