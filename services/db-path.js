const path = require('path');
const fs = require('fs');
const os = require('os');

function getPlatformDataRoot() {
  if (process.platform === 'win32') {
    return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support');
  }
  return process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
}

function getSafeFallbackDbDir() {
  return path.join(getPlatformDataRoot(), 'iptv-web-player', 'db');
}

function ensureDirectoryExists(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function resolveDbDir() {
  const explicitDir = process.env.DB_DIR;
  const primaryDbDir = explicitDir && explicitDir.trim()
    ? explicitDir.trim()
    : path.join(__dirname, '../db');

  const shouldAvoidPrimary = primaryDbDir.includes('app.asar');
  const targetDbDir = shouldAvoidPrimary ? getSafeFallbackDbDir() : primaryDbDir;

  try {
    ensureDirectoryExists(targetDbDir);
    return targetDbDir;
  } catch (err) {
    if (targetDbDir !== primaryDbDir) {
      throw err;
    }

    // Fallback for packaged/read-only locations when no explicit DB_DIR was passed.
    const fallbackDbDir = getSafeFallbackDbDir();
    ensureDirectoryExists(fallbackDbDir);
    return fallbackDbDir;
  }
}

function resolveDbPath(fileName) {
  return path.join(resolveDbDir(), fileName);
}

module.exports = { resolveDbDir, resolveDbPath };
