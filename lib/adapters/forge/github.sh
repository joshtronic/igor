#!/usr/bin/env bash
# lib/adapters/forge/github.sh -- GitHub App auth and REST access.
#
# Igor signs a short-lived RS256 JWT with the App's private key (openssl),
# trades it for an installation token, and caches that token per
# installation. Secrets (JWT, token) go to curl on stdin (--config -),
# never argv.
#
# Config: IGOR_GITHUB_APP_ID, IGOR_GITHUB_APP_KEY_FILE,
# IGOR_GITHUB_OWNERS (space-separated account logins an installation may
# belong to), IGOR_GITHUB_API (default https://api.github.com).

GITHUB_STATUS=""

_github_b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }

# github_jwt -- echo an RS256 App JWT (iat=now-60, exp=now+540).
github_jwt() {
  local now header payload sig
  [ -n "${IGOR_GITHUB_APP_ID:-}" ] || { echo "IGOR_GITHUB_APP_ID is not set" >&2; return 1; }
  [ -r "${IGOR_GITHUB_APP_KEY_FILE:-}" ] \
    || { echo "IGOR_GITHUB_APP_KEY_FILE missing or unreadable: ${IGOR_GITHUB_APP_KEY_FILE:-unset}" >&2; return 1; }
  now=$(date +%s)
  header=$(printf '{"alg":"RS256","typ":"JWT"}' | _github_b64url)
  payload=$(jq -nc --argjson n "$now" --arg i "$IGOR_GITHUB_APP_ID" \
    '{iat: ($n - 60), exp: ($n + 540), iss: $i}' | tr -d '\n' | _github_b64url)
  sig=$(printf '%s.%s' "$header" "$payload" \
    | openssl dgst -sha256 -sign "$IGOR_GITHUB_APP_KEY_FILE" | _github_b64url) \
    || { echo "signing the GitHub App JWT failed (IGOR_GITHUB_APP_KEY_FILE)" >&2; return 1; }
  [ -n "$sig" ] || { echo "signing the GitHub App JWT failed (IGOR_GITHUB_APP_KEY_FILE)" >&2; return 1; }
  printf '%s.%s.%s\n' "$header" "$payload" "$sig"
}

# _github_curl BEARER METHOD PATH BODY_FILE OUT_FILE -- one request, with
# retries on transient errors; echoes the HTTP status (000 on a transport
# failure). The bearer goes to curl on stdin.
_github_curl() {
  local bearer="$1" method="$2" path="$3" body="$4" out="$5" status rc attempt wait retry
  local url="${IGOR_GITHUB_API:-https://api.github.com}$path"
  local args=(-sS --config - -X "$method" -H 'Accept: application/vnd.github+json'
    -H 'X-GitHub-Api-Version: 2022-11-28' --max-time 60 -o "$out" -w '%{http_code}')
  [ -z "$body" ] || args+=(-H 'Content-Type: application/json' --data-binary "@$body")
  for attempt in 1 2 3; do
    rc=0
    status=$(printf 'header = "Authorization: Bearer %s"\n' "$bearer" | curl "${args[@]}" "$url" 2>/dev/null) || rc=$?
    [ "$rc" -eq 0 ] || status=000
    # Only idempotent methods are retried after a request may have landed;
    # a POST/PATCH/DELETE is retried only if curl never connected (6, 7) or
    # GitHub said 429 (not processed).
    retry=""
    case "$status" in
      429) retry=1 ;;
      000|500|502|503|504)
        case "$method" in GET|HEAD|PUT) retry=1 ;; esac
        [ "$rc" -ne 6 ] && [ "$rc" -ne 7 ] || retry=1 ;;
    esac
    case "$retry" in
      1)
        [ "$attempt" -lt 3 ] || break
        wait=$(( attempt * 2 )); [ -z "${IGOR_GITHUB_RETRY_WAIT_S:-}" ] || wait="$IGOR_GITHUB_RETRY_WAIT_S"
        sleep "$wait" ;;
      *) break ;;
    esac
  done
  echo "$status"
}

# github_token REPO -- echo an installation token for the installation
# covering OWNER/REPO. Refuses installations outside IGOR_GITHUB_OWNERS.
github_token() {
  local repo="$1" jwt tmp status id login ok o cache exp now tok
  [ -n "${IGOR_GITHUB_OWNERS:-}" ] || { echo "IGOR_GITHUB_OWNERS is not set" >&2; return 1; }
  jwt=$(github_jwt) || return 1
  tmp=$(mktemp -d) || return 1
  status=$(_github_curl "$jwt" GET "/repos/$repo/installation" "" "$tmp/inst.json")
  if [[ "$status" != 2* ]]; then
    echo "GitHub installation lookup for $repo failed: HTTP $status $(jq -r '.message // empty' "$tmp/inst.json" 2>/dev/null)" >&2
    command rm -rf "$tmp"; return 1
  fi
  id=$(jq -r '.id // empty' "$tmp/inst.json"); login=$(jq -r '.account.login // empty' "$tmp/inst.json")
  if [ -z "$id" ] || ! [[ "$id" =~ ^[0-9]+$ ]]; then
    echo "GitHub installation lookup for $repo returned no installation id" >&2
    command rm -rf "$tmp"; return 1
  fi
  ok=""
  for o in $IGOR_GITHUB_OWNERS; do [ "$o" = "$login" ] && ok=1; done
  if [ -z "$ok" ]; then
    echo "GitHub installation for $repo belongs to '$login', not in IGOR_GITHUB_OWNERS ($IGOR_GITHUB_OWNERS)" >&2
    command rm -rf "$tmp"; return 1
  fi
  cache="${IGOR_STATE_DIR:?}/github-token-$id"
  now=$(date +%s)
  if [ -r "$cache" ]; then
    exp=$(jq -r '.expires_at // empty | fromdateiso8601? // empty' "$cache" 2>/dev/null || true)
    tok=$(jq -r '.token // empty' "$cache" 2>/dev/null || true)
    if [ -n "$exp" ] && [ -n "$tok" ] && [ $(( exp - now )) -gt 300 ]; then
      command rm -rf "$tmp"; printf '%s\n' "$tok"; return 0
    fi
  fi
  status=$(_github_curl "$jwt" POST "/app/installations/$id/access_tokens" "" "$tmp/tok.json")
  if [[ "$status" != 2* ]] || ! jq -e '.token and .expires_at' "$tmp/tok.json" >/dev/null 2>&1; then
    echo "GitHub token request for installation $id failed: HTTP $status $(jq -r '.message // empty' "$tmp/tok.json" 2>/dev/null)" >&2
    command rm -rf "$tmp"; return 1
  fi
  mkdir -p "$IGOR_STATE_DIR"
  ( umask 077; jq '{token, expires_at}' "$tmp/tok.json" > "$cache.tmp" && command mv -f "$cache.tmp" "$cache" ) \
    || { command rm -rf "$tmp"; return 1; }
  chmod 600 "$cache"
  tok=$(jq -r '.token' "$tmp/tok.json")
  command rm -rf "$tmp"
  printf '%s\n' "$tok"
}

# github_api METHOD PATH [BODY_FILE] -- body on stdout; returns 1 on non-2xx.
# $GITHUB_STATUS is set, but NOT visible to callers in $(...) (a subshell):
# callers that need the status must use github_api_to or redirect stdout.
# Token choice: /app and /app/* use the App JWT; /repos/OWNER/REPO/... uses
# that repo's installation token; any other path needs GITHUB_REPO=owner/name
# passed per call (GITHUB_REPO=o/r github_api GET /installation/repositories).
github_api() {
  local tmp rc=0
  tmp=$(mktemp) || return 1
  github_api_to "$tmp" "$@" || rc=$?
  cat "$tmp"; command rm -f "$tmp"
  return "$rc"
}

# github_api_to FILE METHOD PATH [BODY_FILE] -- body to FILE; GITHUB_STATUS
# set in the caller's shell; returns 1 on non-2xx.
github_api_to() {
  local file="$1" method="$2" path="$3" body="${4:-}" repo bearer
  GITHUB_STATUS=000
  if [ "$path" = /app ] || [[ "$path" == /app/* ]]; then
    bearer=$(github_jwt) || return 1
  else
    if [[ "$path" =~ ^/repos/([^/]+/[^/?]+) ]]; then
      repo="${BASH_REMATCH[1]}"
    elif [[ "${GITHUB_REPO:-}" =~ ^[^/]+/[^/]+$ ]]; then
      repo="$GITHUB_REPO"
    else
      echo "github_api: path $path needs GITHUB_REPO=owner/name (got '${GITHUB_REPO:-}')" >&2
      return 1
    fi
    bearer=$(github_token "$repo") || return 1
  fi
  GITHUB_STATUS=$(_github_curl "$bearer" "$method" "$path" "$body" "$file")
  [[ "$GITHUB_STATUS" == 2* ]]
}
