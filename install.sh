#!/usr/bin/env bash
# Installs Igor, or upgrades it to the latest release:
#   bash -c "$(curl -fsSL https://raw.githubusercontent.com/joshtronic/igor/main/install.sh)"
# IGOR_VERSION picks a release tag; IGOR_ARCHIVE a source archive URL;
# It installs pi with npm, into ~/.local, when pi is missing.
# A first install runs igor setup. --server (Linux) also makes this machine a server
# and runs `igor work` as the systemd user service igor.
set -euo pipefail

server=
case "${1:-}" in
'') ;;
--server) server=1 ;;
*)
  printf 'usage: install.sh [--server]\n' >&2
  exit 2
  ;;
esac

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
if [ -n "$server" ]; then
  [ "$(uname -s)" = Linux ] ||
    fail 'a server install needs Linux and systemd; a Mac runs Igor in personal mode'
  command -v systemctl >/dev/null || fail 'a server install needs systemctl'
fi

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
# keep the release the igor command runs now, for a rollback; drop the rest
previous=$(sed -n 's|^exec "[^"]*" "\(.*\)/src/cli/main.ts".*|\1|p' "$bin/igor" 2>/dev/null || true)
for old in "$releases"/*; do
  [ -d "$old" ] && [ "$old" != "$previous" ] || continue
  rm -rf "$old"
done
rm -rf "$dir"
mkdir -p "$dir" "$bin"
cp -R "$tmp/src" "$tmp/package.json" "$tmp/tsconfig.json" "$dir/"
if [ -d "$tmp/skills" ]; then
  cp -R "$tmp/skills" "$dir/"
fi
cat >"$bin/igor" <<EOF
#!/bin/sh
exec "$bun_bin" "$dir/src/cli/main.ts" "\$@"
EOF
chmod 755 "$bin/igor"

echo "Installed Igor $version at $bin/igor"

if ! command -v pi >/dev/null && [ ! -x "$bin/pi" ] &&
  command -v npm >/dev/null; then
  echo 'Installing pi…'
  npm install -g --prefix "$HOME/.local" @earendil-works/pi-coding-agent >/dev/null
fi
case ":$PATH:" in
*":$bin:"*) ;;
*) echo "Add $bin to your PATH." ;;
esac

if [ -z "$previous" ] || [ -n "$server" ]; then
  PATH="$bin:$PATH" "$bin/igor" setup ${server:+--server}
fi

if [ -n "$server" ]; then
  units=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
  mkdir -p "$units"
  cat >"$units/igor.service" <<EOF
[Unit]
Description=Igor
After=network-online.target

[Service]
ExecStart=$bin/igor work
Restart=always
RestartSec=10
Environment=PATH=$bin:$(dirname "$bun_bin"):/usr/local/bin:/usr/bin:/bin

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable igor.service
  systemctl --user restart igor.service
  echo 'Igor runs as the igor service: systemctl --user status igor'
fi

echo 'Checking this machine…'
PATH="$bin:$PATH" "$bin/igor" doctor || echo 'Fix each ❌ line above, then run igor doctor again.'
