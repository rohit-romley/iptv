const { spawn } = require('child_process');
const net = require('net');
const fs = require('fs');
const path = require('path');

const {
  NativePlaybackError,
  NativePlaybackErrorCode,
  asNativePlaybackError
} = require('./native-playback-errors');

const DEFAULT_STARTUP_TIMEOUT_MS = 8000;
const DEFAULT_RETRY_COUNT = 1;
const START_STABILIZATION_MS = 1200;

class NativePlaybackManager {
  constructor(options = {}) {
    this.log = typeof options.log === 'function' ? options.log : () => {};
    this.sendEvent = typeof options.sendEvent === 'function' ? options.sendEvent : () => {};
    this.spawnImpl = typeof options.spawn === 'function' ? options.spawn : spawn;
    this.setTimeoutImpl = typeof options.setTimeout === 'function' ? options.setTimeout : setTimeout;
    this.clearTimeoutImpl = typeof options.clearTimeout === 'function' ? options.clearTimeout : clearTimeout;

    this.proc = null;
    this.state = {
      status: 'idle',
      engine: 'native-mpv',
      startedAt: null,
      pid: null,
      source: null,
      title: null,
      position: 0,
      lastError: null,
      attempts: 0
    };

    this.ipcSocketPath = null;
    this.stderrBuffer = [];
    this.stopInProgress = false;
  }

  async start(payload = {}) {
    const source = payload.url;
    const title = payload.title || null;
    const startTime = Number.isFinite(payload.startTime) ? Math.max(0, payload.startTime) : 0;
    const startupTimeoutMs = Number.isFinite(payload.startupTimeoutMs)
      ? Math.max(1000, payload.startupTimeoutMs)
      : DEFAULT_STARTUP_TIMEOUT_MS;
    const retries = Number.isFinite(payload.retries)
      ? Math.max(0, Math.floor(payload.retries))
      : DEFAULT_RETRY_COUNT;

    if (!source || typeof source !== 'string') {
      throw new NativePlaybackError(
        NativePlaybackErrorCode.NATIVE_BAD_REQUEST,
        'A valid playback URL is required',
        { payload: { ...payload, url: payload && payload.url ? '[redacted]' : payload && payload.url } }
      );
    }

    await this.stop('replace');

    const mpvPath = await this.findMpvExecutable();
    if (!mpvPath) {
      const err = new NativePlaybackError(
        NativePlaybackErrorCode.NATIVE_NOT_AVAILABLE,
        'mpv executable was not found on this system'
      );
      this.state.lastError = err.toJSON();
      this.emit('error', { error: err.toJSON(), phase: 'find-executable' });
      throw err;
    }

    let lastError = null;
    const maxAttempts = retries + 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      this.state.attempts = attempt;
      try {
        await this.spawnAndAwaitStartup({
          mpvPath,
          source,
          title,
          startTime,
          startupTimeoutMs,
          attempt,
          maxAttempts
        });

        this.state.status = 'playing';
        this.state.startedAt = Date.now();
        this.state.source = source;
        this.state.title = title;
        this.state.position = startTime;
        this.state.lastError = null;
        this.emit('state', this.getState());
        this.emit('started', {
          source,
          title,
          startTime,
          attempt,
          maxAttempts,
          mpvPath,
          pid: this.proc && this.proc.pid
        });
        return this.getState();
      } catch (err) {
        lastError = asNativePlaybackError(err);
        this.state.lastError = lastError.toJSON();
        this.emit('error', {
          error: lastError.toJSON(),
          attempt,
          maxAttempts
        });

        await this.stop('retry-cleanup');

        if (attempt >= maxAttempts) {
          throw lastError;
        }
      }
    }

    throw lastError || new NativePlaybackError(
      NativePlaybackErrorCode.NATIVE_START_FAILURE,
      'Failed to start native playback'
    );
  }

  async stop(reason = 'manual') {
    if (this.stopInProgress) {
      return this.getState();
    }

    this.stopInProgress = true;
    try {
      const proc = this.proc;
      if (!proc) {
        this.state.status = 'idle';
        this.state.pid = null;
        return this.getState();
      }

      this.state.status = 'stopping';
      this.emit('state', this.getState());

      try {
        await this.sendMpvCommand(['quit']);
      } catch (_err) {
        // Best-effort graceful quit.
      }

      await new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };

        const killTimer = this.setTimeoutImpl(() => {
          try {
            proc.kill('SIGKILL');
          } catch (_e) {
            // ignore
          }
          finish();
        }, 1200);

        proc.once('exit', () => {
          this.clearTimeoutImpl(killTimer);
          finish();
        });

        try {
          proc.kill('SIGTERM');
        } catch (_e) {
          this.clearTimeoutImpl(killTimer);
          finish();
        }
      });

      this.cleanupAfterProcess();
      this.state.status = 'idle';
      this.state.pid = null;
      this.emit('stopped', { reason });
      this.emit('state', this.getState());
      return this.getState();
    } finally {
      this.stopInProgress = false;
    }
  }

  async getPosition() {
    if (!this.proc) {
      return this.state.position || 0;
    }

    try {
      const response = await this.sendMpvCommand(['get_property', 'time-pos']);
      const value = response && typeof response.data === 'number' ? response.data : 0;
      if (Number.isFinite(value) && value >= 0) {
        this.state.position = value;
      }
      return this.state.position;
    } catch (_err) {
      return this.state.position || 0;
    }
  }

  getState() {
    return {
      ...this.state,
      isActive: Boolean(this.proc)
    };
  }

  async findMpvExecutable() {
    // Test harnesses may inject spawn behavior without a real mpv binary present.
    if (this.spawnImpl !== spawn) {
      return 'mpv';
    }

    const envCandidate = process.env.MPV_PATH;
    if (envCandidate && this.isExecutablePath(envCandidate)) {
      return envCandidate;
    }

    const candidates = this.getMpvCandidates();
    for (const candidate of candidates) {
      if (await this.commandExists(candidate)) {
        return candidate;
      }
      if (this.isExecutablePath(candidate)) {
        return candidate;
      }
    }

    return null;
  }

  getMpvCandidates() {
    const platform = process.platform;
    const candidates = ['mpv'];

    if (platform === 'win32') {
      candidates.push('mpv.exe');
      candidates.push(path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'mpv', 'mpv.exe'));
      candidates.push(path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'mpv', 'mpv.exe'));
      candidates.push(path.join(process.env.LOCALAPPDATA || 'C:\\Users\\Default\\AppData\\Local', 'mpv', 'mpv.exe'));
    } else if (platform === 'darwin') {
      candidates.push('/opt/homebrew/bin/mpv');
      candidates.push('/usr/local/bin/mpv');
      candidates.push('/Applications/mpv.app/Contents/MacOS/mpv');
    } else {
      candidates.push('/usr/bin/mpv');
      candidates.push('/usr/local/bin/mpv');
      candidates.push('/snap/bin/mpv');
    }

    return Array.from(new Set(candidates));
  }

  isExecutablePath(candidate) {
    if (!candidate || !path.isAbsolute(candidate)) {
      return false;
    }

    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return true;
    } catch (_err) {
      return false;
    }
  }

  commandExists(command) {
    return new Promise((resolve) => {
      const checker = process.platform === 'win32' ? 'where' : 'which';
      const proc = this.spawnImpl(checker, [command], { stdio: 'ignore' });
      proc.once('error', () => resolve(false));
      proc.once('exit', (code) => resolve(code === 0));
    });
  }

  getIpcSocketPath() {
    const unique = `${process.pid}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    if (process.platform === 'win32') {
      return `\\\\.\\pipe\\iptv-mpv-${unique}`;
    }

    return path.join('/tmp', `iptv-mpv-${unique}.sock`);
  }

  async spawnAndAwaitStartup({ mpvPath, source, title, startTime, startupTimeoutMs, attempt, maxAttempts }) {
    this.cleanupAfterProcess();
    this.stderrBuffer = [];

    this.ipcSocketPath = this.getIpcSocketPath();

    const args = [
      '--no-terminal',
      '--force-window=yes',
      '--keep-open=no',
      '--idle=no',
      '--input-ipc-server', this.ipcSocketPath,
      '--msg-level=all=warn'
    ];

    if (title) {
      args.push('--title', String(title));
    }

    if (Number.isFinite(startTime) && startTime > 0) {
      args.push('--start', String(startTime));
    }

    args.push(source);

    this.log('[NATIVE] Starting mpv', { mpvPath, attempt, maxAttempts });

    let proc;
    try {
      proc = this.spawnImpl(mpvPath, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (err) {
      throw new NativePlaybackError(
        NativePlaybackErrorCode.NATIVE_START_FAILURE,
        'Failed to spawn mpv process',
        { cause: err.message }
      );
    }

    this.proc = proc;
    this.state.status = 'starting';
    this.state.pid = proc.pid || null;

    if (proc.stdout && typeof proc.stdout.on === 'function') {
      proc.stdout.on('data', (chunk) => {
        const text = String(chunk || '').trim();
        if (text) {
          this.emit('log', { stream: 'stdout', message: text });
        }
      });
    } else {
      this.emit('log', { stream: 'stdout', message: 'mpv stdout stream unavailable' });
    }

    if (proc.stderr && typeof proc.stderr.on === 'function') {
      proc.stderr.on('data', (chunk) => {
        const text = String(chunk || '').trim();
        if (!text) return;
        this.stderrBuffer.push(text);
        if (this.stderrBuffer.length > 100) {
          this.stderrBuffer.shift();
        }
        this.emit('log', { stream: 'stderr', message: text });
      });
    } else {
      this.emit('log', { stream: 'stderr', message: 'mpv stderr stream unavailable' });
    }

    await new Promise((resolve, reject) => {
      let settled = false;

      const settle = (fn, value) => {
        if (settled) return;
        settled = true;
        this.clearTimeoutImpl(startupTimer);
        this.clearTimeoutImpl(stabilizationTimer);
        proc.removeListener('error', onError);
        proc.removeListener('exit', onExit);
        fn(value);
      };

      const onError = (err) => {
        settle(reject, new NativePlaybackError(
          NativePlaybackErrorCode.NATIVE_START_FAILURE,
          'mpv failed to start',
          { cause: err.message }
        ));
      };

      const onExit = (code, signal) => {
        const stderr = this.stderrBuffer.join('\n');
        const decodeFailure = /decode|codec|video output|failed to open|ffmpeg|avcodec/i.test(stderr);
        const errorCode = decodeFailure
          ? NativePlaybackErrorCode.NATIVE_DECODE_FAILURE
          : NativePlaybackErrorCode.NATIVE_EXIT_EARLY;

        settle(reject, new NativePlaybackError(
          errorCode,
          `mpv exited before startup stabilized (code=${code}, signal=${signal || 'none'})`,
          { code, signal, stderr }
        ));
      };

      const startupTimer = this.setTimeoutImpl(() => {
        settle(reject, new NativePlaybackError(
          NativePlaybackErrorCode.NATIVE_START_TIMEOUT,
          `mpv startup timed out after ${startupTimeoutMs}ms`,
          { stderr: this.stderrBuffer.join('\n') }
        ));
      }, startupTimeoutMs);

      const stabilizationTimer = this.setTimeoutImpl(() => {
        settle(resolve);
      }, START_STABILIZATION_MS);

      proc.once('error', onError);
      proc.once('exit', onExit);
    });

    proc.on('exit', (code, signal) => {
      const wasStopping = this.state.status === 'stopping' || this.stopInProgress;
      const stderr = this.stderrBuffer.join('\n');
      const decodeFailure = /decode|codec|video output|failed to open|ffmpeg|avcodec/i.test(stderr);

      this.cleanupAfterProcess();
      this.state.pid = null;
      this.state.status = 'idle';

      if (!wasStopping) {
        const errorCode = decodeFailure
          ? NativePlaybackErrorCode.NATIVE_DECODE_FAILURE
          : NativePlaybackErrorCode.NATIVE_RUNTIME_FAILURE;
        const err = new NativePlaybackError(
          errorCode,
          `mpv exited during playback (code=${code}, signal=${signal || 'none'})`,
          { code, signal, stderr }
        );
        this.state.lastError = err.toJSON();
        this.emit('error', { error: err.toJSON(), phase: 'runtime-exit' });
      }

      this.emit('state', this.getState());
    });
  }

  sendMpvCommand(commandArray) {
    return new Promise((resolve, reject) => {
      if (!this.ipcSocketPath) {
        reject(new NativePlaybackError(
          NativePlaybackErrorCode.NATIVE_IPC_FAILURE,
          'No active mpv IPC socket'
        ));
        return;
      }

      const socket = net.createConnection(this.ipcSocketPath);
      let resolved = false;
      let buffer = '';

      const finalize = (fn, value) => {
        if (resolved) return;
        resolved = true;
        try {
          socket.end();
          socket.destroy();
        } catch (_e) {
          // ignore
        }
        fn(value);
      };

      socket.setTimeout(1000);

      socket.on('connect', () => {
        const payload = JSON.stringify({ command: commandArray }) + '\n';
        socket.write(payload);
      });

      socket.on('data', (chunk) => {
        buffer += String(chunk);
        if (!buffer.includes('\n')) {
          return;
        }

        const line = buffer.split('\n').find(Boolean);
        if (!line) {
          return;
        }

        try {
          const parsed = JSON.parse(line);
          if (parsed.error && parsed.error !== 'success') {
            finalize(reject, new NativePlaybackError(
              NativePlaybackErrorCode.NATIVE_IPC_FAILURE,
              `mpv IPC command failed: ${parsed.error}`,
              { command: commandArray, response: parsed }
            ));
            return;
          }
          finalize(resolve, parsed);
        } catch (err) {
          finalize(reject, new NativePlaybackError(
            NativePlaybackErrorCode.NATIVE_IPC_FAILURE,
            'Failed to parse mpv IPC response',
            { cause: err.message, raw: line }
          ));
        }
      });

      socket.on('timeout', () => {
        finalize(reject, new NativePlaybackError(
          NativePlaybackErrorCode.NATIVE_IPC_FAILURE,
          'Timed out waiting for mpv IPC response',
          { command: commandArray }
        ));
      });

      socket.on('error', (err) => {
        finalize(reject, new NativePlaybackError(
          NativePlaybackErrorCode.NATIVE_IPC_FAILURE,
          'Failed to connect to mpv IPC socket',
          { cause: err.message, socketPath: this.ipcSocketPath }
        ));
      });
    });
  }

  cleanupAfterProcess() {
    this.proc = null;

    if (this.ipcSocketPath && process.platform !== 'win32') {
      try {
        if (fs.existsSync(this.ipcSocketPath)) {
          fs.unlinkSync(this.ipcSocketPath);
        }
      } catch (_err) {
        // ignore
      }
    }

    this.ipcSocketPath = null;
  }

  emit(type, payload) {
    this.sendEvent({
      type,
      timestamp: new Date().toISOString(),
      ...payload
    });
  }
}

module.exports = {
  NativePlaybackManager,
  DEFAULT_STARTUP_TIMEOUT_MS,
  DEFAULT_RETRY_COUNT
};
