/**
 * OpenRouter chat client that cycles the approved free-model allowlist.
 * Ported from Eduable for CommonJS; omits high-effort reasoning by default.
 */

const {
  OPENROUTER_API_URL,
  OPENROUTER_DEFAULT_MODEL,
  OPENROUTER_DEFAULT_REFERER,
  OPENROUTER_DEFAULT_TITLE,
  OPENROUTER_FREE_MODELS,
  OPENROUTER_MODELS_PAYLOAD_MAX,
  OPENROUTER_RETRYABLE_STATUS_CODES,
  OPENROUTER_TIMEOUT_MS
} = require('./constants');
const {
  OpenRouterAPIError,
  OpenRouterConfigurationError,
  OpenRouterRateLimitError
} = require('./errors');

function isRetryableStatus(status) {
  return OPENROUTER_RETRYABLE_STATUS_CODES.includes(status);
}

function remainingModels(startIndex) {
  return OPENROUTER_FREE_MODELS.slice(startIndex, startIndex + OPENROUTER_MODELS_PAYLOAD_MAX);
}

class OpenRouterClient {
  /**
   * @param {{ apiKey?: string, referer?: string, title?: string, fetchImpl?: typeof fetch }} [opts]
   */
  constructor(opts = {}) {
    const apiKey = opts.apiKey !== undefined ? opts.apiKey : process.env.OPENROUTER_API_KEY;
    if (!apiKey) {
      throw new OpenRouterConfigurationError('OPENROUTER_API_KEY is required');
    }
    this.apiKey = apiKey;
    this.referer =
      opts.referer ||
      process.env.OPENROUTER_HTTP_REFERER ||
      OPENROUTER_DEFAULT_REFERER;
    this.title =
      opts.title ||
      process.env.OPENROUTER_APP_TITLE ||
      OPENROUTER_DEFAULT_TITLE;
    this.fetchImpl = opts.fetchImpl || global.fetch;
    if (typeof this.fetchImpl !== 'function') {
      throw new OpenRouterConfigurationError('fetch is not available');
    }
  }

  /**
   * @param {Array<{ role: string, content: string }>} messages
   * @param {{
   *   temperature?: number,
   *   max_tokens?: number,
   *   reasoning?: false | { exclude: true },
   * }} [options]
   * @returns {Promise<{
   *   id?: string,
   *   model?: string,
   *   choices: Array<{ message: { role?: string, content?: string }, finish_reason?: string }>,
   *   usage?: { prompt_tokens?: number, completion_tokens?: number, total_tokens?: number }
   * }>}
   */
  async createChatCompletion(messages, options = {}) {
    let lastError = null;
    let lastWasRateLimit = false;

    for (let index = 0; index < OPENROUTER_FREE_MODELS.length; index += 1) {
      const model = OPENROUTER_FREE_MODELS[index] || OPENROUTER_DEFAULT_MODEL;
      const models = remainingModels(index);
      console.info('OpenRouter attempt', { model, remaining: models.length });

      try {
        const result = await this._attempt(messages, options, model, models);
        if (result.kind === 'retry') {
          lastError = result.error;
          lastWasRateLimit = result.error instanceof OpenRouterRateLimitError;
          continue;
        }
        console.info('OpenRouter served', { model: result.servedModel });
        return result.value;
      } catch (error) {
        if (
          error instanceof OpenRouterAPIError &&
          (error.statusCode === 400 || error.statusCode === 401 || error.statusCode === 403)
        ) {
          throw error;
        }
        throw error;
      }
    }

    if (lastWasRateLimit && lastError instanceof OpenRouterRateLimitError) {
      throw lastError;
    }
    throw (
      lastError ||
      new OpenRouterAPIError('All OpenRouter free models failed', 503, 'all_models_failed')
    );
  }

  /**
   * Build request body. Default: omit `reasoning` entirely (no high effort).
   * Pass `reasoning: { exclude: true }` to send exclude-only, or `reasoning: false` to omit.
   */
  _buildBody(messages, options, model, models) {
    const body = {
      model,
      models,
      messages,
      temperature: options.temperature !== undefined ? options.temperature : 0.7,
      max_tokens: options.max_tokens !== undefined ? options.max_tokens : 2048,
      stream: false
    };

    if (options.reasoning && typeof options.reasoning === 'object' && options.reasoning.exclude === true) {
      body.reasoning = { exclude: true };
    }
    // Intentionally never attach effort: "high".

    return body;
  }

  async _attempt(messages, options, model, models) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), OPENROUTER_TIMEOUT_MS);

    try {
      const body = this._buildBody(messages, options, model, models);
      const response = await this.fetchImpl(OPENROUTER_API_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': this.referer,
          'X-Title': this.title
        },
        body: JSON.stringify(body),
        signal: controller.signal
      });

      if (response.status === 401 || response.status === 403) {
        const errorBody = await response.json().catch(() => ({}));
        throw new OpenRouterAPIError(
          (errorBody.error && errorBody.error.message) || `OpenRouter HTTP ${response.status}`,
          response.status,
          'auth_or_bad_request'
        );
      }

      if (response.status === 400) {
        const errorBody = await response.json().catch(() => ({}));
        throw new OpenRouterAPIError(
          (errorBody.error && errorBody.error.message) || `OpenRouter HTTP ${response.status}`,
          response.status,
          'auth_or_bad_request'
        );
      }

      if (isRetryableStatus(response.status)) {
        const errorBody = await response.json().catch(() => ({}));
        const message =
          (errorBody.error && errorBody.error.message) || `OpenRouter HTTP ${response.status}`;
        if (response.status === 429) {
          const retryAfter = Number.parseInt(response.headers.get('retry-after') || '60', 10);
          return { kind: 'retry', error: new OpenRouterRateLimitError(message, retryAfter) };
        }
        return {
          kind: 'retry',
          error: new OpenRouterAPIError(message, response.status, 'retryable')
        };
      }

      if (!response.ok) {
        const errorBody = await response.json().catch(() => ({}));
        throw new OpenRouterAPIError(
          (errorBody.error && errorBody.error.message) || `OpenRouter HTTP ${response.status}`,
          response.status,
          'api_error'
        );
      }

      const payload = await response.json();
      const message = payload.choices && payload.choices[0] && payload.choices[0].message;
      const content = message && message.content;
      const hasContent = typeof content === 'string' && content.length > 0;
      if (!hasContent) {
        return {
          kind: 'retry',
          error: new OpenRouterAPIError('OpenRouter returned empty content', 502, 'empty_body')
        };
      }
      return { kind: 'ok', value: payload, servedModel: payload.model || model };
    } catch (error) {
      if (error instanceof OpenRouterAPIError) {
        if (error.statusCode === 400 || error.statusCode === 401 || error.statusCode === 403) {
          throw error;
        }
        return { kind: 'retry', error };
      }
      if (error instanceof Error && error.name === 'AbortError') {
        return {
          kind: 'retry',
          error: new OpenRouterAPIError('OpenRouter request timed out', 408, 'timeout')
        };
      }
      return {
        kind: 'retry',
        error: new OpenRouterAPIError(
          error instanceof Error ? error.message : 'OpenRouter request failed',
          503,
          'network_error'
        )
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}

module.exports = {
  OpenRouterClient,
  remainingModels
};
