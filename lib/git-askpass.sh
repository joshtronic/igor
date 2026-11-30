#!/usr/bin/env bash
# lib/git-askpass.sh -- GIT_ASKPASS helper. Prints the first line of
# $IGOR_GIT_TOKEN_FILE so the token never rides on argv or in a URL.
# Git calls it for both the username and password prompt; GitHub accepts
# an installation token as the password with any username, so the same
# answer serves both.
# bin/igor sources every lib/*.sh; do nothing when sourced.
(return 0 2>/dev/null) && return 0
set -euo pipefail
[ -n "${IGOR_GIT_TOKEN_FILE:-}" ] && [ -r "$IGOR_GIT_TOKEN_FILE" ] || exit 1
IFS= read -r line < "$IGOR_GIT_TOKEN_FILE" || [ -n "$line" ]
printf '%s\n' "$line"
