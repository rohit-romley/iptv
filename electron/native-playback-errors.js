const NativePlaybackErrorCode = Object.freeze({
  NATIVE_NOT_AVAILABLE: 'NATIVE_NOT_AVAILABLE',
  NATIVE_START_FAILURE: 'NATIVE_START_FAILURE',
  NATIVE_START_TIMEOUT: 'NATIVE_START_TIMEOUT',
  NATIVE_DECODE_FAILURE: 'NATIVE_DECODE_FAILURE',
  NATIVE_EXIT_EARLY: 'NATIVE_EXIT_EARLY',
  NATIVE_RUNTIME_FAILURE: 'NATIVE_RUNTIME_FAILURE',
  NATIVE_IPC_FAILURE: 'NATIVE_IPC_FAILURE',
  NATIVE_BAD_REQUEST: 'NATIVE_BAD_REQUEST'
});

class NativePlaybackError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'NativePlaybackError';
    this.code = code;
    this.details = details;
  }

  toJSON() {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      details: this.details
    };
  }
}

function asNativePlaybackError(err, fallbackCode = NativePlaybackErrorCode.NATIVE_RUNTIME_FAILURE) {
  if (err instanceof NativePlaybackError) {
    return err;
  }

  const message = err && err.message ? err.message : 'Unknown native playback error';
  return new NativePlaybackError(fallbackCode, message, {
    cause: err && err.stack ? err.stack : String(err)
  });
}

module.exports = {
  NativePlaybackError,
  NativePlaybackErrorCode,
  asNativePlaybackError
};
