/**
 * Host allow-list for the `/api/image` proxy.
 *
 * Same-domain rule (portal host, or a subdomain ending with `.portal`) is unchanged;
 * additionally exact third-party hosts for TMDB artwork and YouTube trailer
 * thumbnails are allowed. Those responses are content-addressed on the CDN,
 * so they get a long immutable Cache-Control.
 */

const EXTERNAL_IMAGE_HOSTS = new Set(['image.tmdb.org', 'img.youtube.com', 'i.ytimg.com']);
const EXTERNAL_IMAGE_CACHE_CONTROL = 'public, max-age=86400, immutable';

function normalizeHost(hostname) {
  return String(hostname || '').trim().toLowerCase();
}

/**
 * @param {string|null|undefined} hostname
 * @returns {boolean}
 */
function isExternalImageHost(hostname) {
  return EXTERNAL_IMAGE_HOSTS.has(normalizeHost(hostname));
}

/**
 * @param {string|null|undefined} hostname - hostname of the requested image URL
 * @param {string|null|undefined} portalHostname - CONFIG.hostname
 * @returns {boolean}
 */
function isAllowedImageHost(hostname, portalHostname) {
  const host = normalizeHost(hostname);
  if (!host) return false;
  if (isExternalImageHost(host)) return true;
  const portal = normalizeHost(portalHostname);
  if (!portal) return false;
  return host === portal || host.endsWith('.' + portal);
}

module.exports = {
  EXTERNAL_IMAGE_HOSTS,
  EXTERNAL_IMAGE_CACHE_CONTROL,
  isExternalImageHost,
  isAllowedImageHost
};
