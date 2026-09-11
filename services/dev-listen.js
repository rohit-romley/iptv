/**
 * Dev/local listen helpers: probe /health, reuse a healthy Express, or pick the next port.
 * Used by `node server.js` and `scripts/dev-local.cjs` so EADDRINUSE is never a silent exit 0.
 */

const http = require('http');

const HEALTH_TIMEOUT_MS = 1500;

/**
 * @param {unknown} body
 * @returns {boolean}
 */
function isHealthyProxyBody(body) {
  return !!(body && typeof body === 'object' && body.status === 'ok');
}

/**
 * @param {number} port
 * @param {{ host?: string, timeoutMs?: number, path?: string }} [opts]
 * @returns {Promise<{ inUse: boolean, healthy: boolean, timedOut?: boolean, statusCode?: number, code?: string, body?: object|null }>}
 */
function probeHealth(port, opts = {}) {
  const timeoutMs = opts.timeoutMs != null ? Number(opts.timeoutMs) : HEALTH_TIMEOUT_MS;
  const host = opts.host || '127.0.0.1';
  const requestPath = opts.path || '/health';

  return new Promise((resolve) => {
    const req = http.get({
      host,
      port: Number(port),
      path: requestPath,
      timeout: timeoutMs
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        let body = null;
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch (_) {
          body = null;
        }
        resolve({
          inUse: true,
          healthy: res.statusCode === 200 && isHealthyProxyBody(body),
          statusCode: res.statusCode,
          body
        });
      });
    });

    req.on('timeout', () => {
      req.destroy();
      resolve({ inUse: true, healthy: false, timedOut: true });
    });

    req.on('error', (err) => {
      if (err && (err.code === 'ECONNREFUSED' || err.code === 'EHOSTUNREACH' || err.code === 'ENOTFOUND')) {
        resolve({ inUse: false, healthy: false, code: err.code });
        return;
      }
      resolve({ inUse: true, healthy: false, code: err && err.code });
    });
  });
}

/**
 * @param {{ preferredPort: number, maxAttempts?: number, probe?: Function }} opts
 * @returns {Promise<{ port: number, action: 'reuse'|'listen' }>}
 */
async function resolveDevBackend(opts) {
  const preferredPort = Number(opts.preferredPort);
  const maxAttempts = opts.maxAttempts != null ? Number(opts.maxAttempts) : 10;
  const probe = opts.probe || probeHealth;

  const attempts = [];
  for (let i = 0; i < maxAttempts; i += 1) {
    const port = preferredPort + i;
    const health = await probe(port);
    if (health && health.healthy) {
      return { port, action: 'reuse' };
    }
    if (!health || !health.inUse) {
      return { port, action: 'listen' };
    }
    attempts.push(port);
  }

  throw new Error(
    `No healthy or free port from ${preferredPort} to ${preferredPort + maxAttempts - 1}`
      + (attempts.length ? ` (busy: ${attempts.join(', ')})` : '')
  );
}

function holdProcess(message) {
  if (message) console.log(message);
  setInterval(() => {}, 1 << 30);
}

module.exports = {
  HEALTH_TIMEOUT_MS,
  isHealthyProxyBody,
  probeHealth,
  resolveDevBackend,
  holdProcess
};
