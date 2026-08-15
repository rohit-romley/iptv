#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

PORT="${PORT:-3000}"
HOST="${HOST:-0.0.0.0}"
LAN_IP="${LAN_IP:-}"

if [[ -z "$LAN_IP" ]]; then
  LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || true)"
fi

if [[ -z "$LAN_IP" ]]; then
  LAN_IP="$(ipconfig getifaddr en1 2>/dev/null || true)"
fi

if [[ -z "$LAN_IP" ]]; then
  LAN_IP="YOUR_MAC_IP"
fi

if [[ ! -f "dist/index.html" ]]; then
  echo "Production build not found. Building first..."
  npm run build
fi

echo ""
echo "Starting IPTV TV server..."
echo ""
echo "TV URL:     http://${LAN_IP}:${PORT}/?tv=legacy"
echo "Remote URL: http://${LAN_IP}:${PORT}/remote"
echo "Debug URL:  http://${LAN_IP}:${PORT}/tv-debug"
echo ""
echo "Keep this terminal window open while watching."
echo "Press Ctrl+C here to stop the server."
echo ""

HOST="$HOST" PORT="$PORT" NODE_ENV=production npm start
