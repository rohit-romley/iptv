import { PlaybackEngine } from './playback-engine.js';
import { PLAYBACK_MODES, PLAYBACK_ERROR_CODES } from './playback-errors.js';

// Canonical state labels used across the app/test contracts.
export const PLAYBACK_STATES = {
  Native: PLAYBACK_MODES.NATIVE,
  Fallback: PLAYBACK_MODES.FALLBACK,
  Failed: PLAYBACK_MODES.FAILED
};

// Compatibility error-code registry for contract tests and diagnostics.
export const PLAYBACK_ENGINE_ERROR_CODES = {
  CONTENT_SHAPE_MISMATCH: 'CONTENT_SHAPE_MISMATCH',
  NATIVE_START_FAILURE: PLAYBACK_ERROR_CODES.NATIVE_START_FAILURE,
  NATIVE_DECODE_FAILURE: 'NATIVE_DECODE_FAILURE',
  TOKEN_URL_FAILURE: 'TOKEN_URL_FAILURE',
  FALLBACK_EXHAUSTED: PLAYBACK_ERROR_CODES.FALLBACK_EXHAUSTED
};

// Telemetry envelope contract fields for diagnostics.
export const PLAYBACK_TELEMETRY_FIELDS = {
  contentId: 'contentId',
  categoryId: 'categoryId',
  isSeries: 'isSeries',
  seasonId: 'seasonId',
  episodeId: 'episodeId',
  engine: 'engine',
  errorCode: 'errorCode',
  manifestInfo: 'manifestInfo',
  fallbackUsed: 'fallbackUsed'
};

export class PlaybackEngineManager extends PlaybackEngine {
  async transitionToFallback(args) {
    return this.switchToFallback(args);
  }
}

export default PlaybackEngineManager;
