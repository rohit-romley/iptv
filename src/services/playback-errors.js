export const PLAYBACK_MODES = {
  NATIVE: 'NATIVE',
  FALLBACK: 'FALLBACK',
  FAILED: 'FAILED'
};

export const PLAYBACK_ERROR_CODES = {
  NATIVE_UNAVAILABLE: 'NATIVE_UNAVAILABLE',
  NATIVE_START_FAILURE: 'NATIVE_START_FAILURE',
  NATIVE_RUNTIME_FAILURE: 'NATIVE_RUNTIME_FAILURE',
  FALLBACK_LOAD_FAILURE: 'FALLBACK_LOAD_FAILURE',
  FALLBACK_EXHAUSTED: 'FALLBACK_EXHAUSTED',
  UNSUPPORTED_PLAYBACK: 'UNSUPPORTED_PLAYBACK'
};

export class PlaybackError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'PlaybackError';
    this.code = options.code || PLAYBACK_ERROR_CODES.UNSUPPORTED_PLAYBACK;
    this.mode = options.mode || PLAYBACK_MODES.FAILED;
    this.cause = options.cause;
    this.response = options.response;
    this.details = options.details;
  }
}

export function normalizePlaybackError(error, defaults = {}) {
  if (error instanceof PlaybackError) {
    return error;
  }

  return new PlaybackError(error?.message || defaults.message || 'Playback failed', {
    code: defaults.code,
    mode: defaults.mode,
    cause: error,
    response: error?.response,
    details: error?.details
  });
}
