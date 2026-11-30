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

# ---------------------------------------------------------------------------
# Forge adapter. All REPO arguments are owner/name. Every function builds
# JSON with jq (never string concatenation) and is check-then-act so a
# crashed step can simply be run again.
#
# Config: IGOR_OPERATOR_LOGIN (the human whose label/approval counts).
# The label (IGOR_LABEL, default "igor") is passed in by callers.

FORGE_STATUS_MARKER='<!-- igor:status -->'

# GitHub refuses a body over 65,536 characters; every PR body and comment Igor
# posts is cut to 60,000 with a visible marker. jq counts characters, and the
# body travels by file (--rawfile), never argv.
# shellcheck disable=SC2016  # a jq program
_FORGE_CAP_DEF='def cap: "\n\n[truncated by Igor at 60000 characters]" as $m
  | if length > 60000 then .[0:(60000 - ($m | length))] + $m else . end;'

# _forge_rejected -- 0 when the last request got a 4xx other than 429: GitHub
# refused the content, so retrying will not help (callers get return code 2).
_forge_rejected() { [[ "$GITHUB_STATUS" == 4* && "$GITHUB_STATUS" != 429 ]]; }

# forge_bot_login -- the App's "<slug>[bot]" login, from GET /app, cached.
forge_bot_login() {
  local cache="${IGOR_STATE_DIR:?}/github-bot-login" slug tmp
  if [ -s "$cache" ]; then cat "$cache"; return 0; fi
  tmp=$(mktemp) || return 1
  if ! github_api_to "$tmp" GET /app; then
    echo "forge_bot_login: GET /app failed: HTTP $GITHUB_STATUS" >&2
    command rm -f "$tmp"; return 1
  fi
  slug=$(jq -r '.slug // empty' "$tmp"); command rm -f "$tmp"
  [ -n "$slug" ] || { echo "forge_bot_login: /app returned no slug" >&2; return 1; }
  mkdir -p "$IGOR_STATE_DIR"
  printf '%s[bot]\n' "$slug" > "$cache.tmp" && command mv -f "$cache.tmp" "$cache"
  printf '%s[bot]\n' "$slug"
}

# _forge_get_all FILE PATH [newest] -- GET every page (per_page=100, up to 10
# pages) and write one flat JSON array to FILE (never via argv or a variable,
# so size is not bounded by the exec argument limit). With "newest", keep reading past
# page 10 (to 100) while pages are full, but retain only the last 10 pages:
# for timelines and reviews the recent events are the ones that matter.
_forge_get_all() {
  local outf="$1" path="$2" mode="${3:-}" sep='?' dir page=1 max=10 n i
  [[ "$path" == *\?* ]] && sep='&'
  [ "$mode" = newest ] && max=100
  dir=$(mktemp -d) || return 1
  while [ "$page" -le "$max" ]; do
    if ! github_api_to "$dir/p$page" GET "${path}${sep}per_page=100&page=$page"; then
      echo "GET $path page $page failed: HTTP $GITHUB_STATUS" >&2
      command rm -rf "$dir"; return 1
    fi
    n=$(jq 'if type=="array" then length else 0 end' "$dir/p$page") || { command rm -rf "$dir"; return 1; }
    [ "$n" -ge 100 ] || break
    if [ "$mode" = newest ] && [ "$page" -gt 10 ]; then command rm -f "$dir/p$(( page - 10 ))"; fi
    page=$(( page + 1 ))
  done
  local files=()
  for i in $(seq 1 "$page"); do [ -f "$dir/p$i" ] && files+=("$dir/p$i"); done
  jq -s 'add // []' "${files[@]}" > "$outf" || { command rm -rf "$dir"; return 1; }
  command rm -rf "$dir"
}

# forge_issues_ready REPO LABEL -- open issues with LABEL that the operator
# (or the App) authored, labeled (latest `labeled` event) and that carry the
# template headings. JSON array of {number, title, body}. Any API or jq
# failure returns non-zero (broken must not look like "no work").
forge_issues_ready() {
  local repo="$1" label="$2" op="${IGOR_OPERATOR_LOGIN:-}" bot tmp n ok rc=0
  local nums=()
  [ -n "$op" ] || { echo "IGOR_OPERATOR_LOGIN is not set" >&2; return 1; }
  bot=$(forge_bot_login) || return 1
  tmp=$(mktemp -d) || return 1
  _forge_get_all "$tmp/issues" "/repos/$repo/issues?state=open&labels=$(jq -rn --arg l "$label" '$l|@uri')" || rc=1
  if [ "$rc" -eq 0 ]; then
    jq -r --arg op "$op" --arg bot "$bot" '
      .[] | select(has("pull_request") | not)
      | select((.user.login == $op or .user.login == $bot)
          and ((.body // "") | test("(^|\n)## Outcomes[ \t]*(\r?\n|$)") and test("(^|\n)## Acceptance[ \t]*(\r?\n|$)")))
      | .number' "$tmp/issues" > "$tmp/cands" || rc=1
  fi
  if [ "$rc" -eq 0 ]; then
    while IFS= read -r n; do
      [ -n "$n" ] || continue
      _forge_get_all "$tmp/tl" "/repos/$repo/issues/$n/timeline" newest || { rc=1; break; }
      ok=$(jq --arg l "$label" --arg op "$op" --arg bot "$bot" -r '
        [.[] | select(.event=="labeled" and .label.name==$l)] | last
        | ((.actor.login // "") as $a | $a == $op or $a == $bot)' "$tmp/tl") || { rc=1; break; }
      [ "$ok" = true ] && nums+=("$n")
    done < "$tmp/cands"
  fi
  if [ "$rc" -eq 0 ]; then
    printf '%s\n' "${nums[@]+"${nums[@]}"}" | jq -Rn '[inputs | select(length>0) | tonumber]' > "$tmp/nums" || rc=1
  fi
  if [ "$rc" -eq 0 ]; then
    jq -c --slurpfile nums "$tmp/nums" \
      '[.[] | select(.number as $n | $nums[0] | index($n)) | {number, title, body: (.body // "")}]' "$tmp/issues" || rc=1
  fi
  command rm -rf "$tmp"
  return "$rc"
}

# forge_status_upsert REPO ISSUE BODY_FILE -- one comment, marked and edited
# in place. Only the App's own comment counts as the status comment.
forge_status_upsert() {
  local repo="$1" issue="$2" file="$3" bot cf id tmp rc=0
  bot=$(forge_bot_login) || return 1
  cf=$(mktemp) || return 1
  _forge_get_all "$cf" "/repos/$repo/issues/$issue/comments" || { command rm -f "$cf"; return 1; }
  id=$(jq -r --arg bot "$bot" --arg m "$FORGE_STATUS_MARKER" \
    '[.[] | select(.user.login==$bot and ((.body // "") | contains($m)))] | first | .id // empty' "$cf") \
    || { command rm -f "$cf"; return 1; }
  command rm -f "$cf"
  tmp=$(mktemp) || return 1
  jq -n --arg m "$FORGE_STATUS_MARKER" --rawfile b "$file" \
    "$_FORGE_CAP_DEF"' {body: (if ($b | contains($m)) then $b else $m + "\n" + $b end | cap)}' > "$tmp" \
    || { command rm -f "$tmp"; return 1; }
  if [ -n "$id" ]; then
    github_api PATCH "/repos/$repo/issues/comments/$id" "$tmp" >/dev/null || rc=1
  else
    github_api POST "/repos/$repo/issues/$issue/comments" "$tmp" >/dev/null || rc=1
  fi
  command rm -f "$tmp"
  return "$rc"
}

# forge_comment REPO NUMBER BODY_FILE -- 1 on a failure worth retrying, 2 when
# GitHub rejected the comment (a 4xx other than 429).
forge_comment() {
  local repo="$1" number="$2" file="$3" tmp rc=0
  tmp=$(mktemp) || return 1
  jq -n --rawfile b "$file" "$_FORGE_CAP_DEF"' {body: ($b | cap)}' > "$tmp" || { command rm -f "$tmp"; return 1; }
  if ! github_api_to /dev/null POST "/repos/$repo/issues/$number/comments" "$tmp"; then
    rc=1
    if _forge_rejected; then rc=2; fi
  fi
  command rm -f "$tmp"
  return "$rc"
}

# forge_pr_open REPO HEAD BASE TITLE BODY_FILE -- print the PR number,
# reusing an open PR from the same head branch. Returns 1 on a failure worth
# retrying, 2 when GitHub rejected the pull request (a 4xx other than 429).
forge_pr_open() {
  local repo="$1" head="$2" base="$3" title="$4" file="$5" owner="${1%%/*}" q existing tmp out rc=0
  q="$head"; [[ "$head" == *:* ]] || q="$owner:$head"
  existing=$(github_api GET "/repos/$repo/pulls?state=open&per_page=100&head=$(jq -rn --arg q "$q" '$q|@uri')") || return 1
  existing=$(jq -r --arg h "${head#*:}" '[.[] | select(.head.ref==$h)] | first | .number // empty' <<<"$existing")
  if [ -n "$existing" ]; then printf '%s\n' "$existing"; return 0; fi
  tmp=$(mktemp) || return 1
  out=$(mktemp) || { command rm -f "$tmp"; return 1; }
  jq -n --arg t "$title" --arg h "$head" --arg b "$base" --rawfile body "$file" \
    "$_FORGE_CAP_DEF"' {title: $t, head: $h, base: $b, body: ($body | cap)}' > "$tmp" || { command rm -f "$tmp" "$out"; return 1; }
  if ! github_api_to "$out" POST "/repos/$repo/pulls" "$tmp"; then
    rc=1
    if _forge_rejected; then rc=2; fi
  fi
  command rm -f "$tmp"
  if [ "$rc" -eq 0 ]; then jq -r '.number' "$out" || rc=1; fi
  command rm -f "$out"
  return "$rc"
}

# forge_pr_state REPO PR -- {state, merged, head_sha, approved,
# changes_requested, feedback}. approved: an APPROVED review by the operator
# on the current head SHA with no later CHANGES_REQUESTED by the operator.
# head_changes_requested: the operator's CHANGES_REQUESTED reviews on the
# current head ({id, commit_id, submitted_at}); an approval of this head is
# revoked by any such review it has not seen. feedback: operator review
# bodies and inline comments only.
forge_pr_state() {
  local repo="$1" pr="$2" op="${IGOR_OPERATOR_LOGIN:-}" d rc=0
  [ -n "$op" ] || { echo "IGOR_OPERATOR_LOGIN is not set" >&2; return 1; }
  d=$(mktemp -d) || return 1
  github_api_to "$d/pull" GET "/repos/$repo/pulls/$pr" \
    && _forge_get_all "$d/reviews" "/repos/$repo/pulls/$pr/reviews" newest \
    && _forge_get_all "$d/inline" "/repos/$repo/pulls/$pr/comments" newest || rc=1
  if [ "$rc" -eq 0 ]; then
    jq -n --arg op "$op" --slurpfile pull "$d/pull" --slurpfile reviews "$d/reviews" --slurpfile inline "$d/inline" '
      $pull[0] as $pull | $reviews[0] as $reviews | $inline[0] as $inline
      | ($pull.head.sha) as $sha
      | [$reviews[] | select(.user.login==$op and (.state=="APPROVED" or .state=="CHANGES_REQUESTED"))] as $dec
      | ([range(0; $dec | length) | select($dec[.].state=="APPROVED" and $dec[.].commit_id==$sha)] | last) as $ai
      | {
          state: $pull.state,
          merged: ($pull.merged // false),
          head_sha: $sha,
          approved: ($ai != null and ([$dec[($ai + 1):][] | select(.state=="CHANGES_REQUESTED")] | length) == 0),
          changes_requested: (($dec | last | .state // "") == "CHANGES_REQUESTED"),
          head_changes_requested: [$reviews | to_entries[]
            | select(.value.user.login==$op and .value.state=="CHANGES_REQUESTED" and .value.commit_id==$sha)
            | {id: (.value.id // ("i" + (.key | tostring))), commit_id: .value.commit_id, submitted_at: (.value.submitted_at // null)}],
          feedback: (
            [$reviews[] | select(.user.login==$op and ((.body // "") != ""))
              | {type: "review", state, body}]
            + [$inline[] | select(.user.login==$op and ((.body // "") != ""))
              | {type: "inline", path, line, body}])
        }' || rc=1
  fi
  command rm -rf "$d"
  return "$rc"
}

# forge_pr_merge REPO PR SHA -- merge pinned to SHA. Idempotent: already
# merged at SHA is success (no PUT); head moved is 1 (no PUT); a failed PUT
# is re-checked, since the merge may have landed with the response lost.
# 1 is a refusal; 69 means GitHub could not be asked at all.
forge_pr_merge() {
  local repo="$1" pr="$2" sha="$3" tmp pull
  pull=$(github_api GET "/repos/$repo/pulls/$pr") || return 69
  case "$(jq -r --arg s "$sha" '
    if .merged == true then (if .head.sha == $s then "merged" else "other" end)
    elif .head.sha != $s then "moved" else "open" end' <<<"$pull")" in
    merged) return 0 ;;
    open) ;;
    *) echo "merge of $repo#$pr at $sha refused: head is not at that sha or PR merged elsewhere" >&2; return 1 ;;
  esac
  tmp=$(mktemp) || return 1
  jq -n --arg s "$sha" '{sha: $s, merge_method: "merge"}' > "$tmp" || { command rm -f "$tmp"; return 1; }
  if github_api_to /dev/null PUT "/repos/$repo/pulls/$pr/merge" "$tmp"; then
    command rm -f "$tmp"; return 0
  fi
  command rm -f "$tmp"
  echo "merge of $repo#$pr at $sha refused: HTTP $GITHUB_STATUS" >&2
  pull=$(github_api GET "/repos/$repo/pulls/$pr") || return 69
  jq -e --arg s "$sha" '.merged == true and .head.sha == $s' <<<"$pull" >/dev/null
}

# forge_issue_close REPO ISSUE
forge_issue_close() {
  local repo="$1" issue="$2" tmp rc=0
  tmp=$(mktemp) || return 1
  jq -n '{state: "closed", state_reason: "completed"}' > "$tmp"
  github_api PATCH "/repos/$repo/issues/$issue" "$tmp" >/dev/null || rc=1
  command rm -f "$tmp"
  return "$rc"
}

# forge_check REPO SHA NAME STATE SUMMARY -- commit status on the exact SHA
# (stale when new commits land). Skipped if that SHA already shows it.
forge_check() {
  local repo="$1" sha="$2" name="$3" state="$4" summary="$5" cur tmp rc=0
  case "$state" in success|failure|pending|error) ;; *)
    echo "forge_check: bad state '$state'" >&2; return 1 ;; esac
  summary="${summary:0:140}"
  cur=$(github_api GET "/repos/$repo/commits/$sha/status?per_page=100") || return 1
  if jq -e --arg n "$name" --arg s "$state" --arg d "$summary" \
    '.statuses | any(.context==$n and .state==$s and (.description // "")==$d)' <<<"$cur" >/dev/null; then
    return 0
  fi
  tmp=$(mktemp) || return 1
  jq -n --arg s "$state" --arg n "$name" --arg d "$summary" '{state: $s, context: $n, description: $d}' > "$tmp"
  github_api POST "/repos/$repo/statuses/$sha" "$tmp" >/dev/null || rc=1
  command rm -f "$tmp"
  return "$rc"
}

# forge_installation_has REPO -- 0 when the App's installation covers REPO,
# 1 when it does not, 2 when GitHub could not be asked.
forge_installation_has() {
  local repo="$1" tmp rc=0
  tmp=$(mktemp) || return 2
  if ! GITHUB_REPO="$repo" github_api_to "$tmp" GET "/installation/repositories?per_page=100"; then
    command rm -f "$tmp"; return 2
  fi
  jq -e --arg r "$repo" '.repositories | any(.full_name == $r)' "$tmp" >/dev/null || rc=1
  command rm -f "$tmp"
  return "$rc"
}

# forge_default_branch REPO
forge_default_branch() {
  local b
  b=$(github_api GET "/repos/$1" | jq -r '.default_branch // empty') || return 1
  [ -n "$b" ] || return 1
  printf '%s\n' "$b"
}

# forge_pr_merge_sha REPO PR -- the merge commit's SHA of a merged PR.
forge_pr_merge_sha() {
  local s
  s=$(github_api GET "/repos/$1/pulls/$2" | jq -r 'if .merged == true then (.merge_commit_sha // empty) else empty end') || return 1
  [ -n "$s" ] || return 1
  printf '%s\n' "$s"
}

# forge_pr_mergeable REPO PR -- true | false | unknown (GitHub still computing).
forge_pr_mergeable() {
  local out
  out=$(github_api GET "/repos/$1/pulls/$2") || return 1
  jq -r 'if .mergeable == true then "true" elif .mergeable == false then "false" else "unknown" end' <<<"$out"
}

# forge_status_get REPO ISSUE FILE -- the body of the App's own status comment
# on ISSUE into FILE (empty when there is none). A marker in anyone else's
# comment is never returned.
forge_status_get() {
  local repo="$1" issue="$2" file="$3" bot cf
  bot=$(forge_bot_login) || return 1
  cf=$(mktemp) || return 1
  _forge_get_all "$cf" "/repos/$repo/issues/$issue/comments" || { command rm -f "$cf"; return 1; }
  jq -r --arg bot "$bot" --arg m "$FORGE_STATUS_MARKER" \
    '[.[] | select(.user.login==$bot and ((.body // "") | contains($m)))] | first | .body // ""' "$cf" > "$file" \
    || { command rm -f "$cf"; return 1; }
  command rm -f "$cf"
}

# forge_prs_for_issue REPO ISSUE PREFIX -- pull requests that link ISSUE (#N in
# the body, or a head branch PREFIX<N>-...): JSON [{number, state, merged,
# head_sha, head_ref, merge_commit_sha, author}].
forge_prs_for_issue() {
  local repo="$1" issue="$2" prefix="$3" f rc=0
  f=$(mktemp) || return 1
  _forge_get_all "$f" "/repos/$repo/pulls?state=all" newest || { command rm -f "$f"; return 1; }
  jq -c --argjson n "$issue" --arg p "$prefix" '
    [.[] | select(((.body // "") | test("(^|[^0-9A-Za-z])#\($n)([^0-9]|$)")) or (.head.ref | startswith("\($p)\($n)-")))
         | {number, state, merged: ((.merged // false) or ((.merged_at // null) != null)),
            head_sha: .head.sha, head_ref: .head.ref, merge_commit_sha: (.merge_commit_sha // null), author: .user.login}]' "$f" || rc=1
  command rm -f "$f"
  return "$rc"
}

# forge_issue_timeline REPO ISSUE -- [{event, actor, at}] (recent events).
forge_issue_timeline() {
  local f rc=0
  f=$(mktemp) || return 1
  _forge_get_all "$f" "/repos/$1/issues/$2/timeline" newest || { command rm -f "$f"; return 1; }
  jq -c '[.[] | {event, actor: (.actor.login // ""), at: (.created_at // "")}]' "$f" || rc=1
  command rm -f "$f"
  return "$rc"
}

# forge_issue_reopen REPO ISSUE
forge_issue_reopen() {
  local tmp rc=0
  tmp=$(mktemp) || return 1
  jq -n '{state: "open"}' > "$tmp"
  github_api PATCH "/repos/$1/issues/$2" "$tmp" >/dev/null || rc=1
  command rm -f "$tmp"
  return "$rc"
}
