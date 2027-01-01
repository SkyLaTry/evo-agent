#!/usr/bin/env bash
# EVO - standalone installer (Linux / macOS, no Bun, no git, no build step)
#
#   curl -fsSL https://github.com/SkyLaTry/evo-agent/releases/latest/download/install.sh | bash
#
# Installs the prebuilt evo binary from the GitHub release into
#   $PREFIX/lib/evo/bin/evo   (the binary)
#   $PREFIX/bin/evo           (the command on PATH; $PREFIX defaults to ~/.local)
# ...the same layout script/install-evo.ts uses, so both install paths agree.
#
# Environment overrides:
#   EVO_VERSION=2.6.8   install a pinned version (default: latest release)
#   EVO_BASE_URL=...    release base URL (mirrors / local testing)
#   EVO_PREFIX=...      install prefix (default: ~/.local)
set -euo pipefail

REPO="SkyLaTry/evo-agent"
BASE="${EVO_BASE_URL:-https://github.com/$REPO/releases}"
PREFIX="${EVO_PREFIX:-$HOME/.local}"

OS="$(uname -s)"
case "$OS" in
  Linux) OS="linux" ;;
  Darwin) OS="darwin" ;;
  *)
    echo "EVO does not support $OS." >&2
    echo "Prebuilt binaries cover Linux (x64, arm64) and macOS (x64, arm64)." >&2
    exit 1
    ;;
esac

ARCH="$(uname -m)"
case "$ARCH" in
  x86_64 | amd64) ARCH="x64" ;;
  arm64 | aarch64) ARCH="arm64" ;;
  *)
    echo "EVO does not support this CPU architecture ($ARCH)." >&2
    exit 1
    ;;
esac

if [ "$OS" = "linux" ] && [ -f /etc/alpine-release ]; then
  echo "Prebuilt EVO binaries for Linux are glibc-only; Alpine (musl) is not covered yet." >&2
  echo "Use the source install instead: bun run script/install-evo.ts" >&2
  exit 1
fi

TARGET="$OS-$ARCH"
ASSET="evo-$TARGET"

if [ -n "${EVO_VERSION:-}" ]; then
  PREFIX_URL="$BASE/download/v${EVO_VERSION#v}"
else
  PREFIX_URL="$BASE/latest/download"
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

download() {
  url="$1"
  out="$2"
  echo "Downloading $url"
  if command -v curl >/dev/null 2>&1; then
    curl --fail --location --silent --show-error --output "$out" "$url"
  elif command -v wget >/dev/null 2>&1; then
    wget --quiet --output-document="$out" "$url"
  else
    echo "Neither curl nor wget found; one is required to download EVO." >&2
    exit 1
  fi
}

download "$PREFIX_URL/$ASSET" "$TMP/$ASSET"
download "$PREFIX_URL/SHA256SUMS" "$TMP/SHA256SUMS"

EXPECTED="$(awk -v f="$ASSET" '$2 == f { print $1; exit }' "$TMP/SHA256SUMS")"
if [ -z "$EXPECTED" ]; then
  echo "SHA256SUMS has no entry for $ASSET" >&2
  exit 1
fi
if command -v sha256sum >/dev/null 2>&1; then
  ACTUAL="$(sha256sum "$TMP/$ASSET" | awk '{ print $1 }')"
else
  ACTUAL="$(shasum -a 256 "$TMP/$ASSET" | awk '{ print $1 }')"
fi
EXPECTED="$(echo "$EXPECTED" | tr '[:upper:]' '[:lower:]')"
ACTUAL="$(echo "$ACTUAL" | tr '[:upper:]' '[:lower:]')"
if [ "$EXPECTED" != "$ACTUAL" ]; then
  echo "Checksum mismatch for $ASSET" >&2
  echo "  expected: $EXPECTED" >&2
  echo "  actual:   $ACTUAL" >&2
  exit 1
fi
echo "Checksum OK."

mkdir -p "$PREFIX/lib/evo/bin" "$PREFIX/bin"
# Stage then rename: replacing the binary while a service runs it must not fail.
cp "$TMP/$ASSET" "$PREFIX/lib/evo/bin/evo"
chmod 755 "$PREFIX/lib/evo/bin/evo"
ln -sfn "../lib/evo/bin/evo" "$PREFIX/bin/evo"

case ":$PATH:" in
  *":$PREFIX/bin:"*) ;;
  *)
    echo ""
    echo "Note: $PREFIX/bin is not on your PATH yet. Add this to your shell profile:"
    echo "  export PATH=\"$PREFIX/bin:\$PATH\""
    ;;
esac

echo ""
"$PREFIX/bin/evo" --version
echo "EVO installed: $PREFIX/bin/evo"