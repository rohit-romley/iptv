const { spawn } = require('node:child_process');

function mapNativeError(err = {}) {
  const reason = String(err.reason || '').toLowerCase();
  if (reason === 'timeout') {
    return { code: 'NATIVE_START_TIMEOUT', message: 'Native playback startup timed out' };
  }
  if (reason === 'early_exit') {
    return { code: 'NATIVE_EXIT_EARLY', message: 'Native playback exited early' };
  }
  if (reason === 'decode_error') {
    return { code: 'NATIVE_DECODE_FAILURE', message: 'Native decode failure' };
  }
  return { code: 'NATIVE_RUNTIME_FAILURE', message: 'Native playback runtime failure' };
}

class NativePlaybackManager {
  constructor(options = {}) {
    this.spawn = options.spawn || spawn;
    this.setTimeout = options.setTimeout || global.setTimeout;
    this.clearTimeout = options.clearTimeout || global.clearTimeout;
    this.proc = null;
    this.startTimeout = null;
  }

  async start(payload = {}) {
    if (!payload || typeof payload.url !== 'string' || !payload.url) {
      const err = new Error('url is required');
      err.code = 'NATIVE_BAD_REQUEST';
      throw err;
    }

    if (this.proc) {
      this.stop();
    }

    return new Promise((resolve, reject) => {
      const proc = this.spawn('mpv', [payload.url], { stdio: ['ignore', 'pipe', 'pipe'] });
      this.proc = proc;

      const fail = (mapped) => {
        if (this.startTimeout) {
          this.clearTimeout(this.startTimeout);
          this.startTimeout = null;
        }
        const err = new Error(mapped.message);
        err.code = mapped.code;
        reject(err);
      };

      const succeed = () => {
        if (this.startTimeout) {
          this.clearTimeout(this.startTimeout);
          this.startTimeout = null;
        }
        resolve({ status: 'playing' });
      };

      this.startTimeout = this.setTimeout(() => {
        fail(mapNativeError({ reason: 'timeout' }));
      }, 8000);

      proc.once('error', () => fail(mapNativeError({ reason: 'runtime_error' })));
      proc.once('exit', (code) => {
        fail(mapNativeError({ reason: 'early_exit', code }));
      });
      proc.stdout.on('data', (chunk) => {
        if (String(chunk).includes('ready')) {
          succeed();
        }
      });
    });
  }

  async stop() {
    if (!this.proc) {
      return;
    }
    const proc = this.proc;
    this.proc = null;
    try {
      proc.kill();
    } catch (_err) {
      // Best-effort cleanup.
    }
  }
}

module.exports = { NativePlaybackManager, mapNativeError };
