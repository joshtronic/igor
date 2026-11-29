#!/usr/bin/env bash
# lib/models.sh -- discover models to grade. OpenRouter's model list is public
# (no key, no data sent), so the research matrix can be refreshed in one
# command as providers ship new models.

# models_openrouter_lowest PROVIDERS SINCE -- for each provider in the comma
# list, the cheapest model released on or after SINCE (YYYY-MM-DD), as a
# MATRIX line. Batch variants, zero-priced and non-text models are skipped;
# models without structured-output support use the openrouter-plain adapter.
models_openrouter_lowest() {
  local providers="$1" since="$2" url="${IGOR_OPENROUTER_BASE_URL:-https://openrouter.ai/api/v1}/models" tmp
  [[ "$since" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || die "since must be YYYY-MM-DD"
  tmp=$(mktemp -d)
  local status
  status=$(curl -sS --proto =https --max-time 30 -o "$tmp/models.json" -w '%{http_code}' "$url" 2>"$tmp/err" < /dev/null) || status=000
  if [ "$status" != 200 ]; then
    local err; err=$(head -c 200 "$tmp/err"); command rm -rf "$tmp"
    die "openrouter models list: HTTP $status $err"
  fi
  jq -r --arg p "$providers" --arg since "$since" '
    ($p | split(",")) as $want
    | ($since + "T00:00:00Z" | fromdateiso8601) as $t
    | [.data[]
       | select(.id | test(":"; "x") | not)
       | select(.id | test("image|audio|tts|realtime|search|embed|lyria|guard"; "i") | not)
       | select((.created // 0) >= $t)
       | (.id | split("/")[0]) as $prov | select($want | index($prov))
       | ((.pricing.prompt // "0") | tonumber? // 0) as $in | ((.pricing.completion // "0") | tonumber? // 0) as $out
       | select($in > 0 and $out > 0)
       | {prov: $prov, id, price: ($in + $out),
          structured: ((.supported_parameters // []) | index("structured_outputs") != null)}]
    | group_by(.prov)[] | sort_by(.price) | first
    | "MATRIX=" + (if .structured then "openrouter" else "openrouter-plain" end) + ":" + .id + ":-"' "$tmp/models.json"
  command rm -rf "$tmp"
}

cmd_models() {
  case "${1:-}" in
    openrouter)
      local providers="openai,google,anthropic,amazon,x-ai,mistralai,meta-llama,qwen" since=""
      shift
      while [ $# -gt 0 ]; do
        case "$1" in
          --providers) providers="${2:?--providers needs a value}"; shift 2 ;;
          --since) since="${2:?--since needs a value}"; shift 2 ;;
          *) die "unknown option: $1" ;;
        esac
      done
      models_openrouter_lowest "$providers" "${since:-$(date -u -d '1 year ago' +%F 2>/dev/null || date -u -v-1y +%F)}"
      ;;
    *) die "usage: igor models openrouter [--providers a,b,c] [--since YYYY-MM-DD]" ;;
  esac
}
