#!/usr/bin/env bash
# lib/adapters/model/jev.sh -- TypeSafe System One (Jev): typed decisions
# with calibrated confidence. Judge only; no free-text calls.
#
# Config: IGOR_JEV_KEY_FILE (API key file, read at use), IGOR_JEV_BASE_URL
# (default https://api.typesafe.ai), IGOR_CALL_TIMEOUT_S (default 300; the
# whole call, retries included, fits inside it), IGOR_JEV_RETRY_CAP_S
# (longest Retry-After honored, default 30), IGOR_JEV_PRICE_PER_BTOK ($ per
# billion input tokens for the cost estimate, default 42).
# The key reaches curl via --config on stdin, never argv.

jev_capabilities() { echo "judge"; }

_JEV_SRC="${BASH_SOURCE[0]}"

jev_version() { printf 'systemone-v1+%s\n' "$(sha256_hex < "$_JEV_SRC" | cut -c1-8)"; }

# jev_judge MODEL EFFORT QUESTION_FILE STATE_FILE OUT_DIR (effort is ignored)
jev_judge() {
  local model="$1" question="$3" state="$4" out="$5"
  local url="${IGOR_JEV_BASE_URL:-https://api.typesafe.ai}/v1/systemone"
  local key tmp status attempt wait start lat choice
  mkdir -p "$out"
  start=$(now_ms)
  key=$(head -n1 "${IGOR_JEV_KEY_FILE:-/nonexistent}" 2>/dev/null || true)
  if [ -z "$key" ]; then
    model_meta_write "$out" false auth null null null 0 "jev key file missing or empty: ${IGOR_JEV_KEY_FILE:-unset}"
    return 1
  fi
  tmp=$(mktemp -d)
  jq -n --arg m "$model" --slurpfile s "$state" --slurpfile q "$question" \
    '{model: $m, state: $s[0], questions: {q: $q[0]}}' > "$tmp/req.json"
  local budget="${IGOR_CALL_TIMEOUT_S:-300}" t0 left
  t0=$(date +%s)
  for attempt in 1 2 3 4; do
    left=$(( budget - ($(date +%s) - t0) ))
    if [ "$left" -le 0 ]; then status=timeout; break; fi
    status=$(printf 'header = "Authorization: Bearer %s"\n' "$key" \
      | curl -sS --config - -X POST -H 'Content-Type: application/json' \
          --max-time "$left" --data-binary "@$tmp/req.json" \
          -o "$tmp/body" -D "$tmp/hdr" -w '%{http_code}' "$url" 2>"$tmp/err") || status=000
    case "$status" in
      429|529)
        [ "$attempt" -lt 4 ] || break
        wait=$(tr -d '\r' < "$tmp/hdr" | awk -F': *' 'tolower($1)=="retry-after"{print $2}')
        [[ "$wait" =~ ^[0-9]+$ ]] || wait=$(awk -v n="$attempt" 'BEGIN{print 0.25 * 2^(n-1)}')
        wait=$(awk -v w="$wait" -v c="${IGOR_JEV_RETRY_CAP_S:-30}" -v l="$(( budget - ($(date +%s) - t0) ))" \
          'BEGIN{m = w; if (c < m) m = c; if (l < m) m = l; if (m < 0) m = 0; print m}')
        sleep "$wait"
        ;;
      *) break ;;
    esac
  done
  lat=$(( $(now_ms) - start ))
  if [ "$status" != 200 ]; then
    local kind=other
    case "$status" in 401|403) kind=auth ;; esac
    model_meta_write "$out" false "$kind" null null null "$lat" \
      "jev HTTP $status after $attempt attempt(s): $(head -c 200 "$tmp/body" 2>/dev/null) $(head -c 200 "$tmp/err")"
    command rm -rf "$tmp"
    return 1
  fi
  choice=$(jq -r '.answers.q.choice // empty' "$tmp/body" 2>/dev/null || true)
  if [ -z "$choice" ] || ! jq -e --arg c "$choice" '.criteria | has($c)' "$question" >/dev/null; then
    model_meta_write "$out" false other null null null "$lat" "jev returned no valid choice: $(head -c 200 "$tmp/body")"
    command rm -rf "$tmp"
    return 1
  fi
  printf '%s\n' "$choice" > "$out/result.txt"
  # Jev doesn't report usage. Estimate input tokens at ~4 bytes each and price
  # them at the published $42 per billion input tokens; flagged as estimated.
  local est_tok est_cost
  est_tok=$(( ($(wc -c < "$tmp/req.json") + 3) / 4 ))
  est_cost=$(awk -v t="$est_tok" -v p="${IGOR_JEV_PRICE_PER_BTOK:-42}" 'BEGIN{printf "%.12f", t * p / 1e9}')
  model_meta_write "$out" true ok "$est_cost" "$est_tok" null "$lat" "ok (cost estimated)" \
    "$(jq '.answers.q.confidence | if type == "number" then . else null end' "$tmp/body")" \
    "$(jq -c '.answers.q.probabilities | if type == "object" then . else null end' "$tmp/body")"
  model_meta_set "$out" model_resolved "$(jq '.model | if type == "string" then . else null end' "$tmp/body")"
  model_meta_set "$out" cost_estimated true
  command rm -rf "$tmp"
}
