#!/usr/bin/env bash
# YODIA local-AI full stack — ONE command, everything automatic (Linux; macOS partial).
#
#   curl -fsSL https://github.com/SkyLaTry/evo-agent/releases/latest/download/install-fullstack.sh | bash
#
# What happens (every download checksum-verified):
#   [1/4] EVO agent engine     -> ~/.local/bin/evo
#   [2/4] YSR local router     -> ~/.yodia-smart-router/bin/ysr (+ ~/.local/bin/ysr)
#   [3/4] Inference engine     -> llama-server pack matched to your GPU (CUDA > Vulkan > CPU)
#   [4/4] Autostart            -> systemd user service; the router also starts right now
# EVO detects the running router automatically at 127.0.0.1:18765 — nothing else to do.
#
# Flags / environment:
#   --no-autostart | EVO_NO_AUTOSTART=1     skip the service (still starts the router now)
#   EVO_VERSION / YSR_VERSION               pin versions (default: latest release)
#   EVO_RELEASE_BASE / YSR_RELEASE_BASE     release bases (mirrors / local testing)
#   EVO_PREFIX                              EVO install prefix (default ~/.local)
#
# macOS: EVO + router install fine; the engine CDN has no macOS packs yet —
# set YSR_LLAMA_SERVER to your own llama-server, or use LM Studio/Ollama peers.
set -euo pipefail

EVO_REPO="SkyLaTry/evo-agent"
YSR_REPO="SkyLaTry/yodia-smart-router"
EVO_BASE="${EVO_RELEASE_BASE:-https://github.com/$EVO_REPO/releases}"
YSR_BASE="${YSR_RELEASE_BASE:-https://github.com/$YSR_REPO/releases}"
PREFIX="${EVO_PREFIX:-$HOME/.local}"
YSR_DATA="${YSR_HOME:-$HOME/.yodia-smart-router}"
PORT="${YSR_PORT:-18765}"
NO_AUTOSTART="${EVO_NO_AUTOSTART:-0}"

for arg in "$@"; do
  case "$arg" in
    --no-autostart) NO_AUTOSTART=1 ;;
  esac
done

OS="$(uname -s)"
case "$OS" in
  Linux) OS="linux" ;;
  Darwin) OS="darwin" ;;
  *) echo "Unsupported OS: $OS" >&2; exit 1 ;;
esac
ARCH="$(uname -m)"
case "$ARCH" in
  x86_64 | amd64) ARCH="x64" ;;
  arm64 | aarch64) ARCH="arm64" ;;
  *) echo "Unsupported CPU architecture: $ARCH" >&2; exit 1 ;;
esac
if [ "$OS" = "linux" ] && [ -f /etc/alpine-release ]; then
  echo "Alpine (musl) is not covered by the prebuilt binaries yet." >&2
  echo "Use the source installs instead (see the repository READMEs)." >&2
  exit 1
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

fetch() {
  # fetch URL OUTFILE
  echo "Downloading $1"
  if command -v curl >/dev/null 2>&1; then
    curl --fail --location --silent --show-error --output "$2" "$1"
  elif command -v wget >/dev/null 2>&1; then
    wget --quiet --output-document="$2" "$1"
  else
    echo "Neither curl nor wget found; one is required." >&2
    exit 1
  fi
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{ print $1 }'
  else
    shasum -a 256 "$1" | awk '{ print $1 }'
  fi
}

check_sha() {
  # check_sha FILE EXPECTED_HEX
  local expected actual
  expected="$(echo "$2" | tr '[:upper:]' '[:lower:]')"
  actual="$(sha256_of "$1" | tr '[:upper:]' '[:lower:]')"
  if [ "$expected" != "$actual" ]; then
    echo "Checksum mismatch for $1" >&2
    echo "  expected: $expected" >&2
    echo "  actual:   $actual" >&2
    exit 1
  fi
}

# [1/4] ------------------------------------------------------------------- EVO
echo "[1/4] EVO agent engine"
EVO_ASSET="evo-$OS-$ARCH"
if [ -n "${EVO_VERSION:-}" ]; then
  EVO_URL="$EVO_BASE/download/v${EVO_VERSION#v}"
else
  EVO_URL="$EVO_BASE/latest/download"
fi
fetch "$EVO_URL/$EVO_ASSET" "$TMP/evo"
fetch "$EVO_URL/SHA256SUMS" "$TMP/evo-sums"
EVO_EXPECTED="$(awk -v f="$EVO_ASSET" '$2 == f { print $1; exit }' "$TMP/evo-sums")"
if [ -z "$EVO_EXPECTED" ]; then
  echo "SHA256SUMS has no entry for $EVO_ASSET" >&2
  exit 1
fi
check_sha "$TMP/evo" "$EVO_EXPECTED"
echo "Checksum OK."
mkdir -p "$PREFIX/lib/evo/bin" "$PREFIX/bin"
cp "$TMP/evo" "$PREFIX/lib/evo/bin/evo"
chmod 755 "$PREFIX/lib/evo/bin/evo"
ln -sfn "../lib/evo/bin/evo" "$PREFIX/bin/evo"
"$PREFIX/bin/evo" --version

# [2/4] ------------------------------------------------------------------- YSR
echo ""
echo "[2/4] Yodia Smart Router (local-first LLM router)"
YSR_ASSET="ysr-$OS-$ARCH"
if [ -n "${YSR_VERSION:-}" ]; then
  YSR_URL="$YSR_BASE/download/v${YSR_VERSION#v}"
else
  YSR_URL="$YSR_BASE/latest/download"
fi
fetch "$YSR_URL/$YSR_ASSET" "$TMP/ysr"
fetch "$YSR_URL/$YSR_ASSET.sha256" "$TMP/ysr-sum"
check_sha "$TMP/ysr" "$(awk '{ print $1; exit }' "$TMP/ysr-sum")"
echo "Checksum OK."
mkdir -p "$YSR_DATA/bin"
cp "$TMP/ysr" "$YSR_DATA/bin/ysr"
chmod 755 "$YSR_DATA/bin/ysr"
ln -sfn "$YSR_DATA/bin/ysr" "$PREFIX/bin/ysr"

# [3/4] ------------------------------------------------------------------- engine
echo ""
echo "[3/4] Inference engine (matched to your GPU — this can be a large download)"
if "$PREFIX/bin/ysr" engine update; then
  echo "Engine ready."
else
  echo "Warning: engine download failed. The router still works with LM Studio/Ollama" >&2
  echo "peers or a manual YSR_LLAMA_SERVER. Retry any time: ysr engine update" >&2
fi
if [ "$OS" = "darwin" ]; then
  echo "Note: no macOS engine packs yet — set YSR_LLAMA_SERVER or use LM Studio/Ollama." >&2
fi

# [4/4] ------------------------------------------------------------------- service
echo ""
echo "[4/4] Router service"

router_healthy() {
  curl -fsS --max-time 3 "http://127.0.0.1:$PORT/health" >/dev/null 2>&1
}

start_detached() {
  mkdir -p "$YSR_DATA/logs"
  nohup "$YSR_DATA/bin/ysr" serve >>"$YSR_DATA/logs/serve.log" 2>&1 &
  disown 2>/dev/null || true
  echo "Router started (detached). Logs: $YSR_DATA/logs/serve.log"
}

if router_healthy; then
  echo "A router is already running on port $PORT — EVO will use it; not starting a second one."
elif [ "$NO_AUTOSTART" != "1" ] && [ "$OS" = "linux" ] && command -v systemctl >/dev/null 2>&1; then
  UNIT_DIR="$HOME/.config/systemd/user"
  mkdir -p "$UNIT_DIR"
  cat >"$UNIT_DIR/yodia-smart-router.service" <<EOF
[Unit]
Description=Yodia Smart Router (local-first LLM router for EVO)
After=network.target

[Service]
Environment=YSR_PORT=$PORT
ExecStart=$YSR_DATA/bin/ysr serve
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
EOF
  if systemctl --user daemon-reload 2>/dev/null && systemctl --user enable --now yodia-smart-router.service 2>/dev/null; then
    echo "Installed systemd user service 'yodia-smart-router' — starts at login, running now."
  else
    echo "systemd user service unavailable here — starting the router now instead." >&2
    start_detached
  fi
else
  start_detached
fi

# Wait for the router to answer, then report.
for _ in 1 2 3 4 5 6 7 8 9 10; do
  router_healthy && break
  sleep 2
done
if router_healthy; then
  echo "Router healthy: http://127.0.0.1:$PORT/health"
else
  echo "Warning: the router is not answering yet — check $YSR_DATA/logs/serve.log" >&2
fi

case ":$PATH:" in
  *":$PREFIX/bin:"*) ;;
  *)
    echo ""
    echo "Note: $PREFIX/bin is not on your PATH yet. Add this to your shell profile:"
    echo "  export PATH=\"$PREFIX/bin:\$PATH\""
    ;;
esac

echo ""
echo "All set. Open a NEW terminal and run: evo"
echo "YSR models appear in EVO automatically (provider 'yodia-smart-router')."
echo "First model:  ysr models pull-smoke   (or import your own GGUFs: ysr models import <file>)"