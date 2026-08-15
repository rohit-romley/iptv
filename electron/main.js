const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const net = require('net');
const { NativePlaybackManager } = require('./native-playback');
const {
  NativePlaybackError,
  NativePlaybackErrorCode,
  asNativePlaybackError
} = require('./native-playback-errors');

const logFile = '/tmp/iptv-app.log';
const log = (...args) => {
  try {
    const ts = new Date().toISOString();
    const msg = args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ');
    fs.appendFileSync(logFile, `[${ts}] ${msg}\n`);
    console.log(...args);
  } catch (e) {
    console.error('Log error:', e);
  }
};

const REQUIRED_CONFIG_KEYS = ['STB_HOSTNAME', 'STB_MAC', 'STB_SERIAL_NUMBER', 'STB_DEVICE_ID'];

log('[MAIN] App starting');
log('[MAIN] Platform:', process.platform);
log('[MAIN] Electron version:', process.versions.electron);

const gotTheLock = app.requestSingleInstanceLock();
log('[MAIN] Got lock:', gotTheLock);

if (!gotTheLock) {
  log('[MAIN] App already running. Quitting.');
  app.quit();
  return;
}

app.on('second-instance', () => {
  log('[MAIN] Second instance detected');
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

let mainWindow;
let backendServer = null;
let backendPort = null;
let nativePlayback = null;
let backendStatus = {
  initialized: false,
  serverReady: false,
  windowReady: false,
  windowUrl: null,
  healthReady: false,
  lastError: null
};

function findAvailablePort(start, end) {
  return new Promise((resolve, reject) => {
    const tryPort = (port) => {
      if (port > end) {
        reject(new Error(`No available port in range ${start}-${end}`));
        return;
      }

      const server = net.createServer();
      server.once('error', () => tryPort(port + 1));
      server.once('listening', () => {
        server.close(() => resolve(port));
      });
      server.listen(port, '127.0.0.1');
    };
    tryPort(start);
  });
}

function loadEmbeddedConfig() {
  const configCandidates = [
    path.join(__dirname, '..', 'config.json'),
    path.join(process.cwd(), 'config.json')
  ];

  for (const candidate of configCandidates) {
    if (!fs.existsSync(candidate)) {
      continue;
    }

    const raw = fs.readFileSync(candidate, 'utf8');
    const parsed = JSON.parse(raw);
    const missing = REQUIRED_CONFIG_KEYS.filter((key) => !parsed[key]);
    if (missing.length > 0) {
      throw new Error(`Config missing required keys: ${missing.join(', ')}`);
    }

    log('[MAIN] Loaded embedded config from', candidate);
    return parsed;
  }

  throw new Error('Unable to locate bundled config.json');
}

function waitForHealth(port, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const healthUrl = `http://127.0.0.1:${port}/health`;

    const check = async () => {
      try {
        const res = await fetch(healthUrl);
        if (res.ok) {
          const data = await res.json();
          if (data && data.status === 'ok') {
            backendStatus.healthReady = true;
            log('[MAIN] Health check passed:', JSON.stringify(data));
            resolve(data);
            return;
          }
        }
      } catch (_err) {
        // Retry until timeout.
      }

      if (Date.now() - startedAt >= timeoutMs) {
        reject(new Error(`Health check timeout after ${timeoutMs}ms (${healthUrl})`));
        return;
      }
      setTimeout(check, 1000);
    };

    check();
  });
}

function startBackendServer(config) {
  return new Promise(async (resolve, reject) => {
    try {
      const port = await findAvailablePort(3000, 9000);
      process.env.HOST = '127.0.0.1';
      process.env.PORT = String(port);
      process.env.NODE_ENV = 'production';
      process.env.DB_DIR = path.join(app.getPath('userData'), 'db');

      const { configure, startServer } = require('../server');
      configure(config);

      const server = startServer(port, (err, instance) => {
        if (err) {
          reject(err);
          return;
        }
        backendServer = instance || server;
        backendPort = port;
        backendStatus.serverReady = true;
        log('[MAIN] Backend server started on', `127.0.0.1:${port}`);
        resolve(port);
      });
    } catch (err) {
      reject(err);
    }
  });
}

function stopBackendServer() {
  return new Promise((resolve) => {
    if (!backendServer || typeof backendServer.close !== 'function') {
      resolve();
      return;
    }

    backendServer.close(() => {
      log('[MAIN] Backend server stopped');
      backendServer = null;
      resolve();
    });
  });
}

function createMainWindow(port) {
  const appUrl = `http://127.0.0.1:${port}`;

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.webContents.on('did-finish-load', () => {
    const loadedUrl = mainWindow.webContents.getURL();
    backendStatus.windowReady = true;
    backendStatus.windowUrl = loadedUrl;
    log('[MAIN] window-ready', loadedUrl);
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  log('[MAIN] BrowserWindow created');
  mainWindow.loadURL(appUrl);
  log('[MAIN] loadURL called with', appUrl);
}

async function initializeApp() {
  const config = loadEmbeddedConfig();
  const port = await startBackendServer(config);
  await waitForHealth(port, 30000);
  createMainWindow(port);
  backendStatus.initialized = true;
}

function registerIpcHandlers() {
  ipcMain.handle('get-port', () => backendPort);
  ipcMain.handle('get-status', () => ({
    ...backendStatus,
    port: backendPort
  }));

  ipcMain.handle('playback:start', async (_event, payload = {}) => {
    try {
      const state = await nativePlayback.start(payload);
      return { ok: true, state };
    } catch (err) {
      const nativeErr = asNativePlaybackError(err, NativePlaybackErrorCode.NATIVE_START_FAILURE);
      return {
        ok: false,
        error: nativeErr.toJSON()
      };
    }
  });

  ipcMain.handle('playback:stop', async () => {
    try {
      const state = await nativePlayback.stop('renderer-request');
      return { ok: true, state };
    } catch (err) {
      const nativeErr = asNativePlaybackError(err);
      return {
        ok: false,
        error: nativeErr.toJSON()
      };
    }
  });

  ipcMain.handle('playback:getState', () => {
    try {
      return { ok: true, state: nativePlayback.getState() };
    } catch (err) {
      const nativeErr = asNativePlaybackError(err);
      return {
        ok: false,
        error: nativeErr.toJSON()
      };
    }
  });
  // Alias used by renderer/tests as canonical state endpoint.
  ipcMain.handle('playback:state', () => {
    try {
      return { ok: true, state: nativePlayback.getState() };
    } catch (err) {
      const nativeErr = asNativePlaybackError(err);
      return {
        ok: false,
        error: nativeErr.toJSON()
      };
    }
  });

  ipcMain.handle('playback:getPosition', async () => {
    try {
      const position = await nativePlayback.getPosition();
      return { ok: true, position };
    } catch (err) {
      const nativeErr = asNativePlaybackError(err);
      return {
        ok: false,
        error: nativeErr.toJSON()
      };
    }
  });
}

log('[MAIN] About to whenReady');

app.whenReady().then(() => {
  log('[MAIN] whenReady fired');
  nativePlayback = new NativePlaybackManager({
    log: (...args) => log(...args),
    sendEvent: (event) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('playback:event', event);
      }
    }
  });

  registerIpcHandlers();
  initializeApp().catch(async (err) => {
    backendStatus.lastError = err.message;
    log('[MAIN] Initialization failed:', err.message);
    await stopBackendServer();
    dialog.showErrorBox('Startup Failed', `Could not start IPTV Web Player:\n\n${err.message}`);
    app.quit();
  });
});

app.on('before-quit', () => {
  if (nativePlayback) {
    nativePlayback.stop('app-quit').catch((err) => {
      const nativeErr = err instanceof NativePlaybackError
        ? err
        : asNativePlaybackError(err, NativePlaybackErrorCode.NATIVE_RUNTIME_FAILURE);
      log('[MAIN] Native playback stop failed:', nativeErr.toJSON());
    });
  }
  stopBackendServer().catch(() => {});
});

app.on('window-all-closed', () => {
  log('[MAIN] window-all-closed');
  if (process.platform !== 'darwin') {
    if (nativePlayback) {
      nativePlayback.stop('all-windows-closed').catch(() => {});
    }
    stopBackendServer().finally(() => app.quit());
  }
});

app.on('activate', () => {
  log('[MAIN] activate');
  if (BrowserWindow.getAllWindows().length === 0 && backendPort) {
    createMainWindow(backendPort);
  }
});

log('[MAIN] Setup complete');
