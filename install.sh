#!/bin/sh
# Installs the latest all.ptt binary for Linux or macOS.
# Usage: curl -fsSL https://github.com/Bl4ckyou/all.ptt/releases/latest/download/install.sh | sh
set -eu

REPO="${PTT_REPO:-Bl4ckyou/all.ptt}"
BASE="${PTT_HOME:-$HOME/.local/share/ptt}"
BIN_DIR="${PTT_BIN_DIR:-$HOME/.local/bin}"
DESKTOP_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
DESKTOP_FILE="$DESKTOP_DIR/all-ptt.desktop"
MAC_LAUNCHER="$HOME/Applications/all.ptt.command"

fail() {
  echo "all.ptt installer: $*" >&2
  exit 1
}

if [ "${1:-}" = "--uninstall" ]; then
  rm -f "$BIN_DIR/ptt" "$DESKTOP_FILE" "$MAC_LAUNCHER"
  rm -rf "$BASE"
  echo "all.ptt removed."
  exit 0
fi

command -v curl >/dev/null 2>&1 || fail "curl is required."

os=$(uname -s | tr '[:upper:]' '[:lower:]')
case "$os" in
  linux) os=linux ;;
  darwin) os=darwin ;;
  *) fail "unsupported operating system: $os" ;;
esac

arch=$(uname -m)
case "$arch" in
  x86_64|amd64) arch=x64 ;;
  arm64|aarch64) arch=arm64 ;;
  *) fail "unsupported architecture: $arch" ;;
esac

if [ -n "${PTT_VERSION:-}" ]; then
  tag="v${PTT_VERSION#v}"
else
  api="https://api.github.com/repos/$REPO/releases/latest"
  if [ -n "${GITHUB_TOKEN:-}" ]; then
    release=$(curl -fsSL -H "Authorization: Bearer $GITHUB_TOKEN" "$api") || fail "cannot reach GitHub releases."
  else
    release=$(curl -fsSL "$api") || fail "cannot reach GitHub releases."
  fi
  tag=$(printf '%s\n' "$release" | sed -n 's/^[[:space:]]*"tag_name":[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)
  [ -n "$tag" ] || fail "could not read the latest release tag."
fi
version=${tag#v}
asset="ptt-$version-$os-$arch"
base_url="https://github.com/$REPO/releases/download/$tag"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT INT TERM

echo "Downloading all.ptt $version for $os-$arch..."
curl -fsSL "$base_url/$asset" -o "$tmp/$asset" || fail "download failed."
curl -fsSL "$base_url/SHA256SUMS" -o "$tmp/SHA256SUMS" || fail "checksums unavailable."

expected=$(sed -n "s/^\([a-f0-9]\{64\}\)[[:space:]]*\*\?$asset\$/\1/p" "$tmp/SHA256SUMS" | head -n 1)
[ -n "$expected" ] || fail "no checksum for $asset."
if command -v sha256sum >/dev/null 2>&1; then
  actual=$(sha256sum "$tmp/$asset" | awk '{print $1}')
elif command -v shasum >/dev/null 2>&1; then
  actual=$(shasum -a 256 "$tmp/$asset" | awk '{print $1}')
else
  fail "sha256sum or shasum is required."
fi
[ "$actual" = "$expected" ] || fail "checksum mismatch; download rejected."

mkdir -p "$BASE" "$BIN_DIR"
chmod 755 "$tmp/$asset"
mv "$tmp/$asset" "$BASE/ptt"

cat > "$BIN_DIR/ptt" <<EOF
#!/bin/sh
cd "$BASE" || exit 1
exec "$BASE/ptt" "\$@"
EOF
chmod 755 "$BIN_DIR/ptt"

curl -fsSL "$base_url/icon.png" -o "$BASE/icon.png" 2>/dev/null || true

if [ "$os" = linux ]; then
  mkdir -p "$DESKTOP_DIR"
  cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Type=Application
Name=all.ptt
Comment=Local AI, in your language
Exec="$BIN_DIR/ptt" --open
Icon=$BASE/icon.png
Terminal=true
Categories=Utility;Development;
EOF
  chmod 644 "$DESKTOP_FILE"
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$DESKTOP_DIR" 2>/dev/null || true
fi

if [ "$os" = darwin ]; then
  mkdir -p "$HOME/Applications"
  cat > "$MAC_LAUNCHER" <<EOF
#!/bin/sh
exec "$BIN_DIR/ptt" --open
EOF
  chmod 755 "$MAC_LAUNCHER"
fi

echo
echo "all.ptt $version installed."
echo "  binary: $BASE/ptt"
echo "  command: $BIN_DIR/ptt"
if [ "$os" = linux ]; then
  echo "  menu: all.ptt"
fi
if [ "$os" = darwin ]; then
  echo "  app: $MAC_LAUNCHER"
fi
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo "Add $BIN_DIR to PATH to run 'ptt' from a terminal." ;;
esac
echo "Run 'ptt --open' or launch all.ptt, then open http://127.0.0.1:4750"
