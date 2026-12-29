#!/usr/bin/env bash
# Installs Igor, or upgrades it to the latest release:
#   bash -c "$(curl -fsSL https://raw.githubusercontent.com/joshtronic/igor/main/install.sh)"
# IGOR_VERSION picks a release tag; IGOR_ARCHIVE a source archive URL;
# IGOR_ENGINE=pi sets the machine to pi: it installs pi (with npm, into
# ~/.local) instead of Claude Code.
set -euo pipefail

repo=joshtronic/igor
releases=${XDG_DATA_HOME:-$HOME/.local/share}/igor/releases
bin=$HOME/.local/bin

fail() {
  printf 'igor install: %s\n' "$*" >&2
  exit 1
}

missing=
for tool in curl gh git tar tmux; do
  command -v "$tool" >/dev/null || missing="$missing $tool"
done
[ -z "$missing" ] || fail "install these first:$missing"

if ! command -v bun >/dev/null && [ ! -x "$HOME/.bun/bin/bun" ]; then
  echo 'Installing Bun…'
  curl -fsSL https://bun.sh/install | bash >/dev/null
fi
bun_bin=$(command -v bun || echo "$HOME/.bun/bin/bun")

version=${IGOR_VERSION:-$(
  curl -fsSL "https://api.github.com/repos/$repo/releases/latest" |
    sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p'
)}
[ -n "$version" ] || fail 'could not find the latest release'
archive=${IGOR_ARCHIVE:-https://github.com/$repo/archive/refs/tags/$version.tar.gz}

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -fsSL "$archive" | tar xz -C "$tmp" --strip-components 1

dir=$releases/$version
rm -rf "$releases"
mkdir -p "$dir" "$bin"
cp -R "$tmp/src" "$tmp/package.json" "$tmp/tsconfig.json" "$dir/"
cat >"$bin/igor" <<EOF
#!/bin/sh
exec "$bun_bin" "$dir/src/cli/main.ts" "\$@"
EOF
chmod 755 "$bin/igor"

echo "Installed Igor $version at $bin/igor"

[ -z "${IGOR_ENGINE:-}" ] || "$bin/igor" engine "$IGOR_ENGINE"
engine=${IGOR_ENGINE:-$("$bin/igor" engine 2>/dev/null || echo claude)}
if [ "$engine" != pi ] && ! command -v claude >/dev/null &&
  [ ! -x "$bin/claude" ]; then
  echo 'Installing Claude Code…'
  curl -fsSL https://claude.ai/install.sh | bash >/dev/null
fi
if [ "$engine" = pi ] && ! command -v pi >/dev/null && [ ! -x "$bin/pi" ] &&
  command -v npm >/dev/null; then
  echo 'Installing pi…'
  npm install -g --prefix "$HOME/.local" @earendil-works/pi-coding-agent >/dev/null
fi
case ":$PATH:" in
*":$bin:"*) ;;
*) echo "Add $bin to your PATH." ;;
esac

echo 'Checking this machine…'
PATH="$bin:$PATH" "$bin/igor" doctor || echo 'Fix each ❌ line above, then run igor doctor again.'
