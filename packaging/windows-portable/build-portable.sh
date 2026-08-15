#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PKG_DIR="$ROOT_DIR/packaging/windows-portable"
TMP_DIR="$PKG_DIR/.tmp"
OUT_DIR="$ROOT_DIR/release"
NODE_VERSION="${NODE_VERSION:-20.18.3}"
NODE_DIST="node-v${NODE_VERSION}-win-x64"
NODE_ZIP="${NODE_DIST}.zip"
NODE_URL="https://nodejs.org/dist/v${NODE_VERSION}/${NODE_ZIP}"
BAKED_ENV_FILE="${BAKED_ENV_FILE:-$PKG_DIR/app.env.local}"
RELEASE_NAME="IPTVProxyPortable-v${NODE_VERSION}-win-x64"
RELEASE_DIR="$OUT_DIR/$RELEASE_NAME"

if [[ ! -f "$BAKED_ENV_FILE" ]]; then
  echo "Missing baked config file: $BAKED_ENV_FILE"
  echo "Copy $PKG_DIR/app.env.example to app.env.local and fill real values."
  exit 1
fi

echo "[1/7] Installing dependencies"
npm --prefix "$ROOT_DIR" ci

echo "[2/7] Building production frontend"
npm --prefix "$ROOT_DIR" run build

echo "[3/7] Preparing release folder"
rm -rf "$RELEASE_DIR"
mkdir -p "$RELEASE_DIR/app" "$RELEASE_DIR/config" "$RELEASE_DIR/runtime" "$RELEASE_DIR/logs" "$RELEASE_DIR/run"
mkdir -p "$RELEASE_DIR/app/db"

echo "[4/7] Copying runtime application files"
cp "$ROOT_DIR/server.js" "$RELEASE_DIR/app/"
cp "$ROOT_DIR/package.json" "$RELEASE_DIR/app/"
cp "$ROOT_DIR/package-lock.json" "$RELEASE_DIR/app/"
cp -R "$ROOT_DIR/dist" "$RELEASE_DIR/app/"
cp -R "$ROOT_DIR/services" "$RELEASE_DIR/app/"
cp -R "$ROOT_DIR/node_modules" "$RELEASE_DIR/app/"

echo "[5/7] Copying launcher files and baked config"
cp "$BAKED_ENV_FILE" "$RELEASE_DIR/config/app.env"
cp "$PKG_DIR/templates/Start-IPTV-Proxy.bat" "$RELEASE_DIR/"
cp "$PKG_DIR/templates/Stop-IPTV-Proxy.bat" "$RELEASE_DIR/"
cp "$PKG_DIR/templates/start-server.ps1" "$RELEASE_DIR/"
cp "$PKG_DIR/templates/stop-server.ps1" "$RELEASE_DIR/"
cp "$PKG_DIR/README-WINDOWS.txt" "$RELEASE_DIR/"

echo "[6/7] Downloading Windows Node runtime (if needed)"
mkdir -p "$TMP_DIR"
if [[ ! -f "$TMP_DIR/$NODE_ZIP" ]]; then
  curl -fL "$NODE_URL" -o "$TMP_DIR/$NODE_ZIP"
fi
rm -rf "$TMP_DIR/$NODE_DIST"
unzip -q "$TMP_DIR/$NODE_ZIP" -d "$TMP_DIR"
cp "$TMP_DIR/$NODE_DIST/node.exe" "$RELEASE_DIR/runtime/node.exe"

echo "[7/7] Creating zip archive"
mkdir -p "$OUT_DIR"
(cd "$OUT_DIR" && rm -f "${RELEASE_NAME}.zip" && zip -qr "${RELEASE_NAME}.zip" "$RELEASE_NAME")

echo "Done."
echo "Portable folder: $RELEASE_DIR"
echo "Portable zip:    $OUT_DIR/${RELEASE_NAME}.zip"
