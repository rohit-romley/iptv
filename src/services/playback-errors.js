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
  /** The first manifest never parsed within VideoPlayer.manifestTimeoutMs. */
  MANIFEST_TIMEOUT: 'MANIFEST_TIMEOUT',
  /** A manifest wait was cancelled because a newer loadSource replaced the session. */
  LOAD_SUPERSEDED: 'LOAD_SUPERSEDED',
  UNSUPPORTED_PLAYBACK: 'UNSUPPORTED_PLAYBACK'
};

/** Codes that mean "the stream itself could not be started", not "wrong item type". */
const STREAM_FAILURE_CODES = new Set([
  PLAYBACK_ERROR_CODES.FALLBACK_EXHAUSTED,
  PLAYBACK_ERROR_CODES.MANIFEST_TIMEOUT
]);

/**
 * True when a play() rejection is a stream failure (fallback exhausted or the
 * manifest timed out) as opposed to e.g. a routing/"not a series" error.
 * Duck-typed on `code` so it also works for errors that crossed a module
 * boundary or were re-created by a test harness.
 * @param {unknown} error
 * @returns {boolean}
 */
export function isStreamFailure(error) {
  if (!error || typeof error !== 'object') return false;
  return STREAM_FAILURE_CODES.has(error.code);
}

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
