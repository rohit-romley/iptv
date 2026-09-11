/**
 * Lightweight OpenRouter error types (no Groq dependency).
 */

class OpenRouterConfigurationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'OpenRouterConfigurationError';
  }
}

class OpenRouterAPIError extends Error {
  /**
   * @param {string} message
   * @param {number} statusCode
   * @param {string} [code]
   */
  constructor(message, statusCode, code) {
    super(message);
    this.name = 'OpenRouterAPIError';
    this.statusCode = statusCode;
    this.code = code || 'api_error';
  }
}

class OpenRouterRateLimitError extends OpenRouterAPIError {
  /**
   * @param {string} message
   * @param {number} [retryAfterSeconds]
   */
  constructor(message, retryAfterSeconds) {
    super(message, 429, 'rate_limit');
    this.name = 'OpenRouterRateLimitError';
    this.retryAfterSeconds = Number.isFinite(retryAfterSeconds) ? retryAfterSeconds : 60;
  }
}

module.exports = {
  OpenRouterConfigurationError,
  OpenRouterAPIError,
  OpenRouterRateLimitError
};
