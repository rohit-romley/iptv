/**
 * IPTV Streaming Proxy Server
 * 
 * Handles Stalker Portal authentication and serves fresh-token URLs.
 * Built with all lessons learned from QiTV development.
 * 
 * Key features:
 * - Proper device fingerprinting (TVIP s605)
 * - Token caching with expiration tracking
 * - VOD workaround (file list + IPTV token)
 * - Rate limiting protection
 * - HTTP 200 AND 206 acceptance
 */

const express = require('express');
const fetch = require('node-fetch');
const https = require('https');
const path = require('path');
require('dotenv').config(); // Load environment variables from .env file
const remoteCommands = require('./services/remote-commands');
const tvDebugLog = require('./services/tv-debug-log');
const demoPortal = require('./services/demo-portal');

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';

// Create an HTTPS agent that ignores certificate errors (IPTV providers often have expired/self-signed certs)
const httpsAgent = new https.Agent({
    rejectUnauthorized: false
});

// Skip ngrok browser warning page
app.use((req, res, next) => {
    res.setHeader('ngrok-skip-browser-warning', 'true');
    next();
});

// =============================================================================
// CONFIGURATION (Lessons learned: exact device fingerprinting required)
// =============================================================================

const isMainModule = require.main === module;

function validateEnvVars() {
    if (demoPortal.isDemoCatalogEnabled()) {
        console.log('[CONFIG] DEMO_CATALOG is on — live STB credentials are optional');
        return true;
    }

    const requiredEnvVars = ['STB_HOSTNAME', 'STB_MAC', 'STB_SERIAL_NUMBER', 'STB_DEVICE_ID'];
    const missingVars = requiredEnvVars.filter(varName => !process.env[varName]);
    if (missingVars.length > 0) {
        console.error('❌ ERROR: Missing required environment variables:');
        missingVars.forEach(varName => {
            console.error(`   - ${varName}`);
        });
        console.error('\n💡 For local development: Create a .env file (see .env.example)');
        console.error('💡 For production: Set these in Render.com dashboard (see DEPLOYMENT.md)');
        console.error('💡 Or set DEMO_CATALOG=1 to browse a portal-shaped dummy catalog');
        return false;
    }
    return true;
}

const CONFIG = {
    hostname: process.env.STB_HOSTNAME || 'localhost',
    port: process.env.STB_PORT || 80,
    contextPath: process.env.STB_CONTEXT_PATH || '/stalker_portal',
    mac: process.env.STB_MAC || '',

    userAgent: 'Tvip/5.0.98 s605',
    xUserAgent: 'Model: TVIP s605; Link: Ethernet',

    serialNumber: process.env.STB_SERIAL_NUMBER || '',
    deviceId: process.env.STB_DEVICE_ID || '',

    requestDelay: 500,
    tokenExpiry: 240,
};

let BASE_URL = `http://${CONFIG.hostname}:${CONFIG.port}${CONFIG.contextPath}`;
let API_ENDPOINT = `${BASE_URL}/server/load.php`;

function configure(overrides) {
    const keyMap = {
        'STB_HOSTNAME': 'hostname',
        'STB_PORT': 'port',
        'STB_CONTEXT_PATH': 'contextPath',
        'STB_MAC': 'mac',
        'STB_SERIAL_NUMBER': 'serialNumber',
        'STB_DEVICE_ID': 'deviceId',
        'OPENSUBTITLES_API_KEY': 'openSubtitlesApiKey',
        'SUBTITLE_DEFAULT_LANGUAGE': 'subtitleDefaultLanguage'
    };
    
    const mapped = {};
    for (const [key, value] of Object.entries(overrides)) {
        if (keyMap[key]) {
            mapped[keyMap[key]] = value;
        } else if (key in CONFIG) {
            mapped[key] = value;
        }
    }
    
    Object.assign(CONFIG, mapped);
    BASE_URL = `http://${CONFIG.hostname}:${CONFIG.port}${CONFIG.contextPath}`;
    API_ENDPOINT = `${BASE_URL}/server/load.php`;
}

module.exports = { configure, startServer };

if (isMainModule) {
    if (!validateEnvVars()) {
        process.exit(1);
    }
    console.log(`[CONFIG] Base URL: ${BASE_URL}`);
    console.log(`[CONFIG] MAC: ${CONFIG.mac}`);
}

// =============================================================================
// TOKEN MANAGEMENT (Lessons learned: tokens expire in ~3-5 minutes)
// =============================================================================

let authToken = '';
let authTokenTime = 0;
let streamToken = '';
let streamTokenTime = 0;

function isAuthTokenExpired() {
    return !authToken || (Date.now() - authTokenTime) > (CONFIG.tokenExpiry * 1000);
}

function isStreamTokenExpired() {
    return !streamToken || (Date.now() - streamTokenTime) > (CONFIG.tokenExpiry * 1000);
}

// =============================================================================
// HTTP HEADERS (Lessons learned: exact headers required for auth)
// =============================================================================

function getHeaders() {
    // EXACT headers matching QiTV's create_headers function
    const cookieParts = [
        `mac=${CONFIG.mac}`,
        'stb_lang=en',
        'timezone=UTC',
        'PHPSESSID=null',  // Required by portal
    ];

    // Add serial number and device ID to cookie if present
    if (CONFIG.serialNumber) {
        cookieParts.push(`sn=${CONFIG.serialNumber}`);
    }
    if (CONFIG.deviceId) {
        cookieParts.push(`device_id=${CONFIG.deviceId}`);
    }

    return {
        'User-Agent': CONFIG.userAgent,
        'Accept-Charset': 'UTF-8,*;q=0.8',  // Missing before!
        'X-User-Agent': CONFIG.xUserAgent,
        'Host': `${CONFIG.hostname}:${CONFIG.port}`,  // Missing before!
        'Range': 'bytes=0-',  // Missing before!
        'Accept': '*/*',
        'Referer': `http://${CONFIG.hostname}:${CONFIG.port}${CONFIG.contextPath}/`,  // Missing before!
        'Cookie': cookieParts.join('; ') + ';',
        'Authorization': `Bearer ${authToken}`,
    };
}

// =============================================================================
// API HELPERS (Lessons learned: accept 200 AND 206, always add JsHttpRequest)
// =============================================================================

async function apiRequest(params, retries = 3) {
    // Demo short-circuit: same load.php type/action envelopes, no live portal.
    if (demoPortal.isDemoCatalogEnabled()) {
        return demoPortal.handleLoadPhp(params);
    }

    const queryString = new URLSearchParams({
        ...params,
        'JsHttpRequest': '1-xml'  // CRITICAL: Always required
    }).toString();

    const url = `${API_ENDPOINT}?${queryString}`;

    for (let attempt = 1; attempt <= retries; attempt++) {
        try {
            // Rate limiting delay
            await sleep(CONFIG.requestDelay);

            const response = await fetch(url, {
                headers: getHeaders(),
                timeout: 15000
            });

            // LESSON LEARNED: Portal returns 206 as success!
            if (response.status !== 200 && response.status !== 206) {
                if (response.status === 429) {
                    console.log(`[API] Rate limited, waiting ${attempt * 30}s...`);
                    await sleep(attempt * 30000);
                    continue;
                }
                throw new Error(`HTTP ${response.status}`);
            }

            return await response.json();
        } catch (err) {
            console.error(`[API] Attempt ${attempt} failed:`, err.message);
            if (attempt === retries) throw err;
            await sleep(attempt * 1000);
        }
    }
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// =============================================================================
// AUTHENTICATION (Lessons learned: handshake → get_profile flow)
// =============================================================================

async function authenticate() {
    if (!isAuthTokenExpired()) {
        console.log('[AUTH] Using cached auth token');
        return true;
    }

    console.log('[AUTH] Performing handshake...');

    // Generate random initial token
    authToken = randomToken(32);
    authTokenTime = Date.now();

    try {
        // Step 1: Handshake
        const handshakeResult = await apiRequest({
            type: 'stb',
            action: 'handshake',
            prehash: '2614ddf9829ba9d284f389d88e8c669d81f6a5c2',
            token: ''
        });

        authToken = handshakeResult?.js?.token;
        if (!authToken) {
            throw new Error('No token in handshake response');
        }
        authTokenTime = Date.now();
        console.log(`[AUTH] Got auth token: ${authToken.substring(0, 16)}...`);

        // Step 2: Verify with get_profile
        const profileResult = await apiRequest({
            type: 'stb',
            action: 'get_profile',
            hd: '1'
        });

        if (!profileResult?.js?.id && !profileResult?.js?.name) {
            throw new Error('Profile verification failed');
        }

        console.log(`[AUTH] Authenticated successfully (ID: ${profileResult.js.id})`);
        return true;

    } catch (err) {
        console.error('[AUTH] Authentication failed:', err.message);
        authToken = '';
        return false;
    }
}

function randomToken(length) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let result = '';
    for (let i = 0; i < length; i++) {
        result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
}

// =============================================================================
// STREAM TOKEN (Lessons learned: get from IPTV create_link, works for VOD too!)
// =============================================================================

async function getStreamToken(forceRefresh = false) {
    if (!forceRefresh && !isStreamTokenExpired()) {
        console.log('[TOKEN] Using cached stream token');
        return streamToken;
    }

    console.log('[TOKEN] Fetching fresh stream token...');

    await authenticate();

    // Get first channel to create a link
    const channelsResult = await apiRequest({
        type: 'itv',
        action: 'get_all_channels'
    });

    const channels = channelsResult?.js?.data || [];
    if (!channels.length) {
        throw new Error('No channels available');
    }

    // Create link for first channel to get stream token
    const firstCmd = channels[0].cmd;
    const linkResult = await apiRequest({
        type: 'itv',
        action: 'create_link',
        cmd: firstCmd
    });

    const streamUrl = linkResult?.js?.cmd || '';

    const tokenMatch = streamUrl.match(/[?&]token=([0-9a-fA-F]+)/);

    if (!tokenMatch) {
        throw new Error('No token in stream URL');
    }

    streamToken = tokenMatch[1];
    streamTokenTime = Date.now();

    console.log(`[TOKEN] Got stream token: ${streamToken.substring(0, 16)}...`);

    return streamToken;
}

// =============================================================================
// CONTENT FETCHING
// =============================================================================

// Cache for categories and channels
let channelsCache = null;
let channelsCacheTime = 0;
let categoriesCache = {};
const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes

async function getChannels() {
    if (channelsCache && (Date.now() - channelsCacheTime) < CACHE_DURATION) {
        return channelsCache;
    }

    await authenticate();

    const result = await apiRequest({
        type: 'itv',
        action: 'get_all_channels'
    });

    channelsCache = result?.js?.data || [];
    channelsCacheTime = Date.now();

    console.log(`[CHANNELS] Cached ${channelsCache.length} channels`);
    return channelsCache;
}

async function getCategories(type = 'itv') {
    const cacheKey = type;
    if (categoriesCache[cacheKey] && (Date.now() - categoriesCache[cacheKey].time) < CACHE_DURATION) {
        return categoriesCache[cacheKey].data;
    }

    await authenticate();

    // Use 'get_genres' for itv (live TV), 'get_categories' for vod/series
    const action = type === 'itv' ? 'get_genres' : 'get_categories';

    const result = await apiRequest({
        type: type,
        action: action
    });

    const categories = Array.isArray(result?.js) ? result.js : [];
    categoriesCache[cacheKey] = { data: categories, time: Date.now() };

    console.log(`[CATEGORIES] Cached ${categories.length} categories for ${type} (action: ${action})`);
    return categories;
}

async function getVodList(categoryId = '*', page = 1, searchQuery = null) {
    await authenticate();

    const params = {
        type: 'vod',
        action: 'get_ordered_list',
        category: categoryId,
        sortby: 'added',
        order: 'desc',  // Try descending order (latest first)
        p: String(page)
    };

    // Add server-side search query if provided (like QiTV)
    if (searchQuery && searchQuery.trim() !== '') {
        params.search = searchQuery.trim();
    }

    const result = await apiRequest(params);

    const js = result?.js || {};
    let data = js.data || [];
    const totalItems = js.total_items || 0;
    const maxPageItems = js.max_page_items || 14; // Default from QiTV
    const pageCount = maxPageItems > 0 ? Math.ceil(totalItems / maxPageItems) : 0;

    // Sort by "added" date (descending) to show newest movies first (like QiTV does)
    // The API sortby='added' doesn't guarantee descending order, so we sort client-side
    if (data.length > 0) {
        data = data.sort((a, b) => {
            const aAdded = a.added || '';
            const bAdded = b.added || '';

            // Sort descending (latest first) - string comparison works for ISO dates
            return bAdded.localeCompare(aAdded);
        });
    }

    return {
        movies: data,
        total_items: totalItems,
        max_page_items: maxPageItems,
        page_count: pageCount,
        current_page: page
    };
}

const seriesCache = require('./services/series-cache');

/**
 * Check if a VOD item is a series with seasons (not a standalone movie)
 */
async function isSeries(movieId) {
    try {
        // Check cache first
        const cached = seriesCache.getSeriesInfo(movieId);
        if (cached !== null) {
            console.log(`[SERIES] Cache HIT for series info: ${movieId} (is_series: ${cached})`);
            return cached;
        }

        await authenticate();

        const fileListResult = await apiRequest({
            type: 'vod',
            action: 'get_ordered_list',
            movie_id: movieId,
            season_id: '0',
            episode_id: '0',
            p: '1'
        });

        const fileData = fileListResult?.js?.data || fileListResult?.js || [];

        if (!fileData.length) {
            seriesCache.setSeriesInfo(movieId, false);
            return false;
        }

        const firstEntry = Array.isArray(fileData) ? fileData[0] : fileData;

        // Check if this has seasons (like QiTV does)
        const isSeriesItem = firstEntry && (firstEntry.is_season || (firstEntry.season_number !== undefined && !firstEntry.url && !firstEntry.cmd));

        // Save to cache
        seriesCache.setSeriesInfo(movieId, isSeriesItem);

        return isSeriesItem;
    } catch (err) {
        console.error(`[SERIES] Error checking if ${movieId} is series:`, err.message);
        return false;
    }
}

/**
 * Fetch all seasons for a series (like QiTV does)
 */
async function getSeriesSeasons(seriesId) {
    // Check cache first
    const cached = seriesCache.getSeasons(seriesId);
    if (cached) {
        console.log(`[SERIES] Cache HIT for seasons: ${seriesId} (${cached.length} seasons)`);
        return cached;
    }

    await authenticate();

    const fileListResult = await apiRequest({
        type: 'vod',
        action: 'get_ordered_list',
        movie_id: seriesId,
        season_id: '0',
        episode_id: '0',
        p: '1'
    });

    const fileData = fileListResult?.js?.data || fileListResult?.js || [];

    if (!fileData.length) {
        return [];
    }

    // Format seasons (like QiTV does)
    const seasons = [];
    for (const seasonEntry of (Array.isArray(fileData) ? fileData : [fileData])) {
        if (seasonEntry && typeof seasonEntry === 'object') {
            seasons.push({
                id: seasonEntry.id || seasonEntry.season_number,
                video_id: seasonEntry.video_id || seriesId,
                name: seasonEntry.name || seasonEntry.season_name || `Season ${seasonEntry.season_number || '?'}`,
                season_number: seasonEntry.season_number || 1,
                episode_count: seasonEntry.season_series || 0,
                is_season: true
            });
        }
    }

    // Save to cache
    seriesCache.setSeasons(seriesId, seasons);

    return seasons;
}

/**
 * Fetch all episodes for a season (like QiTV does)
 * Handles pagination to fetch ALL episodes across all pages
 */
async function getSeasonEpisodes(seriesId, seasonId) {
    // Check cache first
    const cached = seriesCache.getEpisodes(seriesId, seasonId);
    if (cached) {
        console.log(`[SERIES] Cache HIT for episodes: ${seriesId}/S${seasonId} (${cached.length} episodes)`);
        return cached;
    }

    await authenticate();

    // Fetch first page to get pagination info
    const firstPageResult = await apiRequest({
        type: 'vod',
        action: 'get_ordered_list',
        movie_id: seriesId,
        season_id: seasonId,
        episode_id: '0',
        p: '1'
    });

    const jsData = firstPageResult?.js || {};
    const firstPageEpisodes = jsData?.data || (Array.isArray(jsData) ? jsData : []);
    const totalItems = parseInt(jsData?.total_items || 0);
    const maxPageItems = parseInt(jsData?.max_page_items || 14); // Default page size is typically 14

    if (!firstPageEpisodes.length) {
        return [];
    }

    // Collect all episode data
    let allEpisodeData = [...firstPageEpisodes];

    // Calculate total pages and fetch remaining pages if needed
    if (totalItems > maxPageItems) {
        const totalPages = Math.ceil(totalItems / maxPageItems);
        console.log(`[VOD] Fetching all ${totalPages} pages for ${totalItems} episodes (season ${seasonId})`);

        // Fetch remaining pages (pages 2 to totalPages)
        const pagePromises = [];
        for (let page = 2; page <= totalPages; page++) {
            pagePromises.push(
                apiRequest({
                    type: 'vod',
                    action: 'get_ordered_list',
                    movie_id: seriesId,
                    season_id: seasonId,
                    episode_id: '0',
                    p: String(page)
                }).then(result => {
                    return result?.js?.data || [];
                }).catch(err => {
                    console.error(`[VOD] Error fetching page ${page}:`, err.message);
                    return [];
                })
            );
        }

        const additionalPages = await Promise.all(pagePromises);
        for (const pageData of additionalPages) {
            allEpisodeData = allEpisodeData.concat(pageData);
        }

        console.log(`[VOD] Fetched ${allEpisodeData.length} total episodes for season ${seasonId}`);
    }

    // Format episodes (like QiTV does)
    const episodes = [];
    for (let idx = 0; idx < allEpisodeData.length; idx++) {
        const ep = allEpisodeData[idx];
        if (!ep || typeof ep !== 'object') continue;

        // Extract episode number
        let episodeNumber = ep.series_number || ep.episode_num || ep.num || (idx + 1);
        if (typeof episodeNumber === 'string' && episodeNumber.match(/^\d+$/)) {
            episodeNumber = parseInt(episodeNumber);
        }

        episodes.push({
            id: ep.id,
            season_id: seasonId,
            number: String(episodeNumber),
            name: ep.name || `Episode ${episodeNumber}`,
            ename: ep.name || `Episode ${episodeNumber}`,
            episode_id: ep.id,
            is_episode: true,
            series: episodeNumber
        });
    }

    // Save to cache
    seriesCache.setEpisodes(seriesId, seasonId, episodes);

    return episodes;
}

// =============================================================================
// STREAM URL GENERATION
// =============================================================================

async function createLiveStreamUrl(channelCmd) {
    await authenticate();

    const result = await apiRequest({
        type: 'itv',
        action: 'create_link',
        cmd: channelCmd
    });

    const url = result?.js?.cmd || '';
    if (!url || !url.includes('http')) {
        throw new Error('Invalid stream URL');
    }

    // Cache the token from this response
    const tokenMatch = url.match(/[?&]token=([0-9a-fA-F]+)/);
    if (tokenMatch) {
        streamToken = tokenMatch[1];
        streamTokenTime = Date.now();
    }

    return url;
}

// LESSON LEARNED: VOD create_link is BROKEN - use file list + IPTV token
// Handle episode playback (similar to QiTV's LinkCreatorWorker)
async function createEpisodeStreamUrl(seriesId, seasonId, episodeId, pin = '0000') {
    await authenticate();

    // Get episode file list (like QiTV does)
    const episodeFileResult = await apiRequest({
        type: 'vod',
        action: 'get_ordered_list',
        movie_id: seriesId,
        season_id: seasonId,
        episode_id: episodeId,
        p: '1',
        password: pin
    });

    // [SUBTITLE MYSTERY] Log the complete Stalker portal response to check for subtitles
    console.log(`[VOD EPISODE] [STALKER RESPONSE CHECK] Full response structure:`, JSON.stringify(episodeFileResult?.js, null, 2).substring(0, 2000));

    // Check for any subtitle-related fields in the response
    const jsData = episodeFileResult?.js || {};
    const subtitleFields = ['subtitles', 'subtitle', 'srt', 'sub', 'subs', 'caption', 'captions', 'text_tracks'];
    for (const field of subtitleFields) {
        if (jsData[field] !== undefined) {
            console.log(`[VOD EPISODE] [STALKER SUBTITLES] ⚠️ Found "${field}" in response:`, JSON.stringify(jsData[field]));
        }
        if (jsData.data?.[0]?.[field] !== undefined) {
            console.log(`[VOD EPISODE] [STALKER SUBTITLES] ⚠️ Found "${field}" in data[0]:`, JSON.stringify(jsData.data[0][field]));
        }
    }

    // Log all keys in the response for debugging
    console.log(`[VOD EPISODE] [STALKER SUBTITLES] Response keys:`, Object.keys(jsData));
    if (jsData.data?.[0]) {
        console.log(`[VOD EPISODE] [STALKER SUBTITLES] data[0] keys:`, Object.keys(jsData.data[0]));
    }

    const epData = episodeFileResult?.js?.data || episodeFileResult?.js || [];

    if (!epData.length) {
        const err = new Error('No file entries for this episode');
        err.code = 'PIN_REQUIRED';
        throw err;
    }

    // Find the stream URL from the episode file data
    let vodUrl = '';
    for (const entry of (Array.isArray(epData) ? epData : [epData])) {
        if (!entry || typeof entry !== 'object') continue;

        for (const field of ['cmd', 'url', 'path', 'stream_url', 'link']) {
            const candidate = entry[field];
            if (candidate && typeof candidate === 'string' && (candidate.includes('http') || candidate.startsWith('/'))) {
                vodUrl = candidate;
                break;
            }
        }
        if (vodUrl) break;
    }

    if (!vodUrl) {
        const entry0 = Array.isArray(epData) ? epData[0] : epData;
        const availableKeys = entry0 ? Object.keys(entry0) : [];
        console.error(`[VOD EPISODE] File entry keys: ${availableKeys.join(', ')}`);
        const err = new Error('No playable URL in episode file entries');
        err.code = 'PIN_REQUIRED';
        throw err;
    }

    // Get fresh token (force refresh for each episode - tokens are locked to URLs)
    const token = await getStreamToken(true);

    // Append token to URL
    let finalUrl = vodUrl;
    if (!vodUrl.includes('token=')) {
        const separator = vodUrl.includes('?') ? '&' : '?';
        finalUrl = `${vodUrl}${separator}token=${token}`;
    }

    console.log(`[VOD EPISODE] Created stream URL for series=${seriesId}, season=${seasonId}, episode=${episodeId}: ${finalUrl.substring(0, 100)}...`);
    return finalUrl;
}

async function createVodStreamUrl(movieId, pin = '0000') {
    await authenticate();

    // Step 1: Get file list for this movie
    const fileListResult = await apiRequest({
        type: 'vod',
        action: 'get_ordered_list',
        movie_id: movieId,
        season_id: '0',
        episode_id: '0',
        p: '1',
        password: pin
    });

    // [SUBTITLE MYSTERY] Log the complete Stalker portal response to check for subtitles
    console.log(`[VOD MOVIE] [STALKER RESPONSE CHECK] Full response structure:`, JSON.stringify(fileListResult?.js, null, 2).substring(0, 2000));

    // Check for any subtitle-related fields in the response
    const jsData = fileListResult?.js || {};
    const subtitleFields = ['subtitles', 'subtitle', 'srt', 'sub', 'subs', 'caption', 'captions', 'text_tracks'];
    for (const field of subtitleFields) {
        if (jsData[field] !== undefined) {
            console.log(`[VOD MOVIE] [STALKER SUBTITLES] ⚠️ Found "${field}" in response:`, JSON.stringify(jsData[field]));
        }
        if (jsData.data?.[0]?.[field] !== undefined) {
            console.log(`[VOD MOVIE] [STALKER SUBTITLES] ⚠️ Found "${field}" in data[0]:`, JSON.stringify(jsData.data[0][field]));
        }
    }

    // Log all keys in the response for debugging
    console.log(`[VOD MOVIE] [STALKER SUBTITLES] Response keys:`, Object.keys(jsData));
    if (jsData.data?.[0]) {
        console.log(`[VOD MOVIE] [STALKER SUBTITLES] data[0] keys:`, Object.keys(jsData.data[0]));
    }

    const fileData = fileListResult?.js?.data || fileListResult?.js || [];

    if (!fileData.length) {
        const err = new Error('No file entries for this movie');
        err.code = 'PIN_REQUIRED';
        throw err;
    }

    // Check if this is a series (has seasons) - skip season entries
    const firstEntry = Array.isArray(fileData) ? fileData[0] : fileData;

    if (firstEntry && (firstEntry.is_season || (firstEntry.season_number !== undefined && !firstEntry.url && !firstEntry.cmd))) {
        throw new Error('This is a series with seasons, not a standalone movie. Please select a specific episode.');
    }

    // Find URL in file entry (try multiple fields)
    // Skip season/episode entries when looking for direct URLs
    let vodUrl = '';
    for (const entry of (Array.isArray(fileData) ? fileData : [fileData])) {
        // Skip season/episode entries
        if (entry.is_season || entry.is_episode) {
            continue;
        }

        for (const field of ['cmd', 'url', 'path', 'stream_url', 'link']) {
            const candidate = entry[field];
            if (candidate && typeof candidate === 'string' && (candidate.includes('http') || candidate.startsWith('/'))) {
                vodUrl = candidate;
                break;
            }
        }
        if (vodUrl) break;
    }

    if (!vodUrl) {
        // Log available keys for debugging
        const entry0 = Array.isArray(fileData) ? fileData[0] : fileData;
        const availableKeys = entry0 ? Object.keys(entry0) : [];
        console.error(`[VOD] File entry keys: ${availableKeys.join(', ')}`);
        const err = new Error('No playable URL in file entries');
        err.code = 'PIN_REQUIRED';
        throw err;
    }

    // Step 2: Get fresh token from IPTV (LESSON: tokens expire quickly, refresh for each VOD!)
    // Portal locks tokens to specific stream URLs, so we need a fresh token for each VOD stream
    // CRITICAL: Force refresh for VOD - tokens are locked to specific URLs!
    const token = await getStreamToken(true);

    // Step 3: Append token to VOD URL (check if already has token like QiTV does)
    let finalUrl = vodUrl;
    if (!vodUrl.includes('token=')) {
        const separator = vodUrl.includes('?') ? '&' : '?';
        finalUrl = `${vodUrl}${separator}token=${token}`;
    } else {
    }

    console.log(`[VOD] Created stream URL for movie ${movieId}: ${finalUrl.substring(0, 100)}...`);
    return finalUrl;
}

// =============================================================================
// EXPRESS ROUTES
// =============================================================================

// Serve static files
// For development: either serve the refactored source files directly or use Vite
// For production: serve the built 'dist' folder
const isDev = process.env.NODE_ENV !== 'production';
const distDir = path.join(__dirname, 'dist');
const distIndexExists = require('fs').existsSync(path.join(distDir, 'index.html'));

if (!isDev || distIndexExists) {
    console.log(isDev
        ? '[DEV] Serving built UI from dist (run npm run build to refresh)'
        : '[PROD] Serving from dist folder');
    app.use(express.static(distDir));
} else {
    console.log('[DEV] Development mode (no dist/ yet)');
    console.log('[DEV] Option 1: Run "npm run dev" in a separate terminal (Vite on port 5173)');
    console.log('[DEV] Option 2: Or serve files directly from public folder');
    app.use(express.static(path.join(__dirname, 'public')));
}

function getAppShellPath() {
    const distIndex = path.join(__dirname, 'dist', 'index.html');
    const rootIndex = path.join(__dirname, 'index.html');
    return require('fs').existsSync(distIndex) ? distIndex : rootIndex;
}

function rewriteHlsManifest(manifest, streamBase, options = {}) {
    let rewritten = manifest;

    if (options.stripSubtitles) {
        rewritten = rewritten
            .split(/\r?\n/)
            .filter(line => !/^#EXT-X-MEDIA:.*TYPE=SUBTITLES/i.test(line))
            .map(line => line.replace(/,?SUBTITLES="[^"]*"/gi, ''))
            .join('\n');
    }

    rewritten = rewritten.replace(/^(?!#)(?!http)(.+)$/gm, (match) => {
        if (match.startsWith('http')) return match;
        return (streamBase + match).replace(/^https:\/\//i, 'http://');
    });

    rewritten = rewritten.replace(/URI="(?!https?:\/\/)([^"]+)"/gi, (_match, uri) => {
        return `URI="${(streamBase + uri).replace(/^https:\/\//i, 'http://')}"`;
    });

    return rewritten;
}

app.get('/remote', (req, res) => {
    res.sendFile(getAppShellPath());
});

app.post('/api/remote/command', express.json({ limit: '32kb' }), (req, res) => {
    try {
        const { type, payload } = req.body || {};
        const command = remoteCommands.enqueueCommand(type, payload || {});
        res.status(201).json({ command });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.get('/api/remote/events', (req, res) => {
    const commands = remoteCommands.getEventsAfter(req.query.after);
    res.json({
        latestSeq: remoteCommands.getLatestSeq(),
        commands
    });
});

app.post('/api/remote/status', express.json({ limit: '16kb' }), (req, res) => {
    const status = remoteCommands.updatePlaybackStatus(req.body || {});
    res.json({ status });
});

app.get('/api/remote/status', (req, res) => {
    res.json({ status: remoteCommands.getPlaybackStatus() });
});

app.post('/api/tv-debug/log', express.json({ limit: '32kb' }), (req, res) => {
    const entry = tvDebugLog.addLog(req.body || {});
    res.status(201).json({ entry });
});

app.get('/api/tv-debug/logs', (req, res) => {
    res.json({
        logs: tvDebugLog.getLogs(req.query.after),
        latestId: tvDebugLog.getLogs().at(-1)?.id || 0
    });
});

app.post('/api/tv-debug/clear', (req, res) => {
    res.json(tvDebugLog.clearLogs());
});

app.get('/tv-debug', (req, res) => {
    res.type('html').send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>TV Debug Logs</title>
  <style>
    body { margin: 0; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: #111; color: #eee; }
    header { position: sticky; top: 0; display: flex; gap: 12px; align-items: center; padding: 12px 16px; background: #1d1d1d; border-bottom: 1px solid #333; }
    h1 { margin: 0; font-size: 18px; }
    button { padding: 8px 12px; border: 1px solid #555; background: #2a2a2a; color: #fff; border-radius: 6px; cursor: pointer; }
    #status { margin-left: auto; color: #aaa; font-size: 12px; }
    #logs { padding: 12px; }
    .entry { margin: 0 0 10px; padding: 10px; background: #181818; border: 1px solid #2f2f2f; border-left: 4px solid #666; border-radius: 6px; white-space: pre-wrap; overflow-wrap: anywhere; }
    .warn { border-left-color: #d99a20; }
    .error { border-left-color: #e55353; }
    .time { color: #999; }
    .event { color: #8bd3ff; font-weight: 700; }
  </style>
</head>
<body>
  <header>
    <h1>TV Debug Logs</h1>
    <button id="clear">Clear</button>
    <span id="status">Waiting for logs...</span>
  </header>
  <main id="logs"></main>
  <script>
    var after = 0;
    var logsEl = document.getElementById('logs');
    var statusEl = document.getElementById('status');
    function escapeHtml(value) {
      return String(value).replace(/[&<>"']/g, function (ch) {
        return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch];
      });
    }
    function render(entry) {
      var el = document.createElement('div');
      el.className = 'entry ' + escapeHtml(entry.level || 'info');
      el.innerHTML = '<span class="time">' + new Date(entry.time).toLocaleTimeString() + '</span> ' +
        '<span class="event">' + escapeHtml(entry.event) + '</span>\\n' +
        escapeHtml(JSON.stringify(entry.details || {}, null, 2));
      logsEl.prepend(el);
      while (logsEl.children.length > 120) logsEl.removeChild(logsEl.lastChild);
    }
    async function poll() {
      try {
        var res = await fetch('/api/tv-debug/logs?after=' + after);
        var data = await res.json();
        (data.logs || []).forEach(function (entry) {
          after = Math.max(after, entry.id || 0);
          render(entry);
        });
        statusEl.textContent = 'Latest id: ' + after + ' | ' + new Date().toLocaleTimeString();
      } catch (error) {
        statusEl.textContent = 'Poll failed: ' + error.message;
      } finally {
        setTimeout(poll, 1000);
      }
    }
    document.getElementById('clear').onclick = async function () {
      await fetch('/api/tv-debug/clear', { method: 'POST' });
      logsEl.innerHTML = '';
      after = 0;
    };
    poll();
  </script>
</body>
</html>`);
});

// Health check
app.get('/health', (req, res) => {
    res.json({
        status: 'ok',
        authToken: authToken ? 'cached' : 'none',
        streamToken: streamToken ? 'cached' : 'none',
        channelsCache: channelsCache ? channelsCache.length : 0
    });
});

// Debug endpoint: Expose current auth tokens for testing (PENTEST ONLY)
app.get('/debug/token', async (req, res) => {
    try {
        // Ensure we have a valid token
        await authenticate();

        const tokenInfo = {
            authToken: authToken ? `${authToken.substring(0, 16)}...` : 'none',
            authTokenFull: authToken || 'none',
            authTokenAge: authToken ? Math.floor((Date.now() - authTokenTime) / 1000) : 0,
            authTokenExpired: isAuthTokenExpired(),
            streamToken: streamToken ? `${streamToken.substring(0, 16)}...` : 'none',
            streamTokenFull: streamToken || 'none',
            streamTokenAge: streamToken ? Math.floor((Date.now() - streamTokenTime) / 1000) : 0,
            streamTokenExpired: isStreamTokenExpired(),
            config: {
                mac: CONFIG.mac,
                serialNumber: CONFIG.serialNumber ? `${CONFIG.serialNumber.substring(0, 8)}...` : 'none',
                deviceId: CONFIG.deviceId ? `${CONFIG.deviceId.substring(0, 16)}...` : 'none',
                hostname: CONFIG.hostname,
                port: CONFIG.port,
                contextPath: CONFIG.contextPath
            },
            headers: getHeaders(),
            curlExample: `curl -v \\
  -H "Host: ${CONFIG.hostname}:${CONFIG.port}" \\
  -H "User-Agent: ${CONFIG.userAgent}" \\
  -H "X-User-Agent: ${CONFIG.xUserAgent}" \\
  -H "Authorization: Bearer ${authToken || 'TOKEN'}" \\
  -H "Cookie: ${getHeaders().Cookie}" \\
  -H "Referer: http://${CONFIG.hostname}:${CONFIG.port}${CONFIG.contextPath}/" \\
  "http://${CONFIG.hostname}${CONFIG.contextPath}/server/administrator/"`
        };

        res.json(tokenInfo);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Get M3U playlist (for external players like VLC)
app.get('/playlist.m3u', async (req, res) => {
    try {
        const channels = await getChannels();
        const categories = await getCategories('itv');
        const catMap = {};
        categories.forEach(c => { catMap[String(c.id)] = c.title; });

        // Build M3U with proxy URLs (not direct URLs)
        const baseUrl = `${req.protocol}://${req.get('host')}`;
        let m3u = '#EXTM3U\n';

        for (const ch of channels) {
            const name = (ch.name || 'Unknown').replace(/,/g, ' ');
            const group = catMap[String(ch.tv_genre_id)] || 'Live TV';
            const logo = ch.logo || '';
            const id = ch.id;

            m3u += `#EXTINF:-1 tvg-id="${id}" tvg-name="${name}" tvg-logo="${logo}" group-title="${group}",${name}\n`;
            m3u += `${baseUrl}/stream/${id}\n`;
        }

        res.set('Content-Type', 'application/vnd.apple.mpegurl');
        res.set('Content-Disposition', 'attachment; filename="playlist.m3u"');
        res.send(m3u);

    } catch (err) {
        console.error('[M3U] Error:', err.message);
        res.status(500).send('Error generating playlist');
    }
});

// VOD Playlist M3U (with series episode support like QiTV)
app.get('/vod-playlist.m3u', async (req, res) => {
    try {
        console.log('[VOD M3U] Generating VOD playlist...');

        const categories = await getCategories('vod');
        const baseUrl = `${req.protocol}://${req.get('host')}`;

        let m3u = '#EXTM3U\n';
        let movieCount = 0;
        let episodeCount = 0;

        // Get movies/series from top categories (limit to avoid timeout)
        const topCategories = categories.slice(0, 10); // First 10 categories

        for (const cat of topCategories) {
            if (cat.id === '*') continue; // Skip "All" category

            console.log(`[VOD M3U] Fetching category: ${cat.title}`);
            const vodList = await getVodList(cat.id, 1);

            for (const item of vodList.movies.slice(0, 20)) { // Max 20 items per category
                const itemName = (item.name || 'Unknown').replace(/,/g, ' ');
                const year = item.year || '';
                const logo = item.screenshot_uri || item.logo || '';
                const group = cat.title || 'Movies';

                // Check if this is a series (has seasons/episodes)
                const isSeriesItem = await isSeries(item.id);

                if (isSeriesItem) {
                    // This is a series - fetch all seasons and episodes
                    console.log(`[VOD M3U] Processing series: ${itemName}`);

                    try {
                        const seasons = await getSeriesSeasons(item.id);

                        for (const season of seasons) {
                            console.log(`[VOD M3U]   Fetching ${season.name}...`);
                            const episodes = await getSeasonEpisodes(item.id, season.id);

                            for (const episode of episodes) {
                                const epName = episode.name || `Episode ${episode.number}`;
                                const fullName = `${itemName} - ${season.name} - ${epName}`;
                                const seasonGroup = `${group} › ${itemName}`;

                                // Generate M3U entry with episode URL (using query params like QiTV)
                                m3u += `#EXTINF:-1 tvg-id="${episode.id}" tvg-name="${fullName}" tvg-logo="${logo}" group-title="${seasonGroup}",${fullName}\n`;
                                m3u += `${baseUrl}/vod/${item.id}?season_id=${season.id}&episode_id=${episode.id}\n`;
                                episodeCount++;
                            }

                            // Small delay between seasons
                            await sleep(200);
                        }
                    } catch (err) {
                        console.error(`[VOD M3U] Error processing series ${itemName}:`, err.message);
                        // Continue with next item on error
                    }
                } else {
                    // This is a standalone movie
                    m3u += `#EXTINF:-1 tvg-id="${item.id}" tvg-name="${itemName}" tvg-logo="${logo}" group-title="${group}",${itemName} ${year}\n`;
                    m3u += `${baseUrl}/vod/${item.id}\n`;
                    movieCount++;
                }
            }

            // Small delay between categories
            await sleep(300);
        }

        console.log(`[VOD M3U] Generated playlist with ${movieCount} movies and ${episodeCount} episodes`);

        res.set('Content-Type', 'application/vnd.apple.mpegurl');
        res.set('Content-Disposition', 'attachment; filename="vod-playlist.m3u"');
        res.send(m3u);

    } catch (err) {
        console.error('[VOD M3U] Error:', err.message);
        res.status(500).send('Error generating VOD playlist');
    }
});

// Stream proxy for live channels (proxies and rewrites URLs)
app.get('/stream/:id', async (req, res) => {
    try {
        const channelId = req.params.id;
        const channels = await getChannels();

        const channel = channels.find(ch => String(ch.id) === channelId);
        if (!channel) {
            return res.status(404).send('Channel not found');
        }

        console.log(`[STREAM] Creating link for: ${channel.name}`);
        const streamUrl = await createLiveStreamUrl(channel.cmd);

        // Parse base URL for rewriting relative URLs
        const urlObj = new URL(streamUrl);
        const streamBase = `${urlObj.protocol}//${urlObj.host}${urlObj.pathname.substring(0, urlObj.pathname.lastIndexOf('/') + 1)}`;

        console.log(`[STREAM] Proxying: ${streamUrl}`);
        console.log(`[STREAM] Base for rewrites: ${streamBase}`);

        const streamResponse = await fetch(streamUrl, {
            headers: {
                'User-Agent': CONFIG.userAgent,
                'Referer': BASE_URL + '/',
            },
            agent: streamUrl.startsWith('https') ? httpsAgent : undefined
        });

        if (!streamResponse.ok) {
            console.error(`[STREAM] Upstream error: ${streamResponse.status}`);
            return res.status(streamResponse.status).send('Stream unavailable');
        }

        const contentType = streamResponse.headers.get('content-type') || 'application/vnd.apple.mpegurl';

        // For HLS manifests, rewrite relative URLs to absolute
        if (contentType.includes('mpegurl') || contentType.includes('m3u')) {
            let manifest = await streamResponse.text();

            manifest = rewriteHlsManifest(manifest, streamBase);

            res.set('Content-Type', contentType);
            res.send(manifest);
        } else {
            // For other content, pipe through
            res.set('Content-Type', contentType);
            streamResponse.body.pipe(res);
        }

    } catch (err) {
        console.error('[STREAM] Error:', err.message);
        res.status(500).send('Error creating stream');
    }
});

// VOD proxy (with URL rewriting like live streams)
// Supports both movies and episodes (with season_id and episode_id query params)
// NOTE: This proxy does NOT add/embed subtitles to the video stream!
// Subtitles are rendered separately in the browser using HTML5 <track> elements.
app.get('/vod/:id', async (req, res) => {
    try {
        const movieId = req.params.id;
        const seasonId = req.query.season_id;
        const episodeId = req.query.episode_id;
        const pin = req.query.pin || '0000';

        // Handle episode playback (like QiTV)
        if (seasonId && episodeId) {
            console.log(`[VOD] ========== STREAM REQUEST ==========`);
            console.log(`[VOD] Creating link for episode: series=${movieId}, season=${seasonId}, episode=${episodeId}`);
            console.log(`[VOD] [SUBTITLE MYSTERY] This video stream is proxied AS-IS from Stalker portal`);
            console.log(`[VOD] [SUBTITLE MYSTERY] iptv-proxy does NOT embed/add subtitles to this stream`);
            console.log(`[VOD] [SUBTITLE MYSTERY] If IPTV box shows subtitles, they come from:`);
            console.log(`[VOD] [SUBTITLE MYSTERY]   1. Embedded in video file (soft subs) - check stream info`);
            console.log(`[VOD] [SUBTITLE MYSTERY]   2. IPTV app's own OpenSubtitles integration`);
            console.log(`[VOD] [SUBTITLE MYSTERY]   3. Stalker portal operator added subtitle support`);
            const streamUrl = await createEpisodeStreamUrl(movieId, seasonId, episodeId, pin);
            console.log(`[VOD] [SUBTITLE MYSTERY] Actual stream URL from Stalker: ${streamUrl.substring(0, 100)}...`);
            console.log(`[VOD] [SUBTITLE MYSTERY] Stalker portal: ${process.env.STB_HOSTNAME}`);

            // Parse base URL for rewriting relative URLs
            const urlObj = new URL(streamUrl);
            const streamBase = `${urlObj.protocol}//${urlObj.host}${urlObj.pathname.substring(0, urlObj.pathname.lastIndexOf('/') + 1)}`;

            console.log(`[VOD] Proxying episode: ${streamUrl}`);

            const streamResponse = await fetch(streamUrl, {
                headers: {
                    'User-Agent': CONFIG.userAgent,
                    'Referer': BASE_URL + '/',
                },
                agent: streamUrl.startsWith('https') ? httpsAgent : undefined
            });

            if (!streamResponse.ok) {
                console.error(`[VOD] Upstream error: ${streamResponse.status}`);
                return res.status(streamResponse.status).send('VOD stream unavailable');
            }

            const contentType = streamResponse.headers.get('content-type') || 'application/vnd.apple.mpegurl';

            // For HLS manifests, rewrite relative URLs to absolute
            if (contentType.includes('mpegurl') || contentType.includes('m3u')) {
                let manifest = await streamResponse.text();

                manifest = rewriteHlsManifest(manifest, streamBase);

                res.set('Content-Type', contentType);
                res.send(manifest);
            } else {
                res.set('Content-Type', contentType);
                streamResponse.body.pipe(res);
            }
            return;
        }

        // Regular movie playback
        console.log(`[VOD] Creating link for movie: ${movieId}`);
        const streamUrl = await createVodStreamUrl(movieId, pin);

        // Parse base URL for rewriting relative URLs
        const urlObj = new URL(streamUrl);
        const streamBase = `${urlObj.protocol}//${urlObj.host}${urlObj.pathname.substring(0, urlObj.pathname.lastIndexOf('/') + 1)}`;

        console.log(`[VOD] Proxying: ${streamUrl}`);

        const streamResponse = await fetch(streamUrl, {
            headers: {
                'User-Agent': CONFIG.userAgent,
                'Referer': BASE_URL + '/',
            },
            agent: streamUrl.startsWith('https') ? httpsAgent : undefined
        });

        if (!streamResponse.ok) {
            console.error(`[VOD] Upstream error: ${streamResponse.status}`);
            return res.status(streamResponse.status).send('VOD stream unavailable');
        }

        const contentType = streamResponse.headers.get('content-type') || 'application/vnd.apple.mpegurl';

        // For HLS manifests, rewrite relative URLs to absolute
        if (contentType.includes('mpegurl') || contentType.includes('m3u')) {
            let manifest = await streamResponse.text();

            manifest = rewriteHlsManifest(manifest, streamBase);

            res.set('Content-Type', contentType);
            res.send(manifest);
        } else {
            res.set('Content-Type', contentType);
            streamResponse.body.pipe(res);
        }

    } catch (err) {
        console.error('[VOD] Error:', err.message);
        if (err.code === 'PIN_REQUIRED') {
            return res.status(401).json({ error: 'PIN_REQUIRED', message: 'Adult verification required.' });
        }
        res.status(500).send('Error creating VOD stream');
    }
});

// Native-TV VOD manifest. Some older Samsung players fail on master playlists
// that reference sidecar subtitle renditions, so this strips those entries.
app.get('/vod-native/:id.m3u8', async (req, res) => {
    try {
        const movieId = req.params.id;
        const seasonId = req.query.season_id;
        const episodeId = req.query.episode_id;
        const pin = req.query.pin || '0000';
        const streamUrl = seasonId && episodeId
            ? await createEpisodeStreamUrl(movieId, seasonId, episodeId, pin)
            : await createVodStreamUrl(movieId, pin);

        const urlObj = new URL(streamUrl);
        const streamBase = `${urlObj.protocol}//${urlObj.host}${urlObj.pathname.substring(0, urlObj.pathname.lastIndexOf('/') + 1)}`;

        console.log(`[VOD NATIVE] Proxying TV-native manifest: ${streamUrl}`);

        const streamResponse = await fetch(streamUrl, {
            headers: {
                'User-Agent': CONFIG.userAgent,
                'Referer': BASE_URL + '/',
            },
            agent: streamUrl.startsWith('https') ? httpsAgent : undefined
        });

        if (!streamResponse.ok) {
            console.error(`[VOD NATIVE] Upstream error: ${streamResponse.status}`);
            return res.status(streamResponse.status).send('VOD stream unavailable');
        }

        const contentType = streamResponse.headers.get('content-type') || 'application/vnd.apple.mpegurl';
        if (contentType.includes('mpegurl') || contentType.includes('m3u')) {
            const manifest = rewriteHlsManifest(await streamResponse.text(), streamBase, { stripSubtitles: true });
            res.set('Content-Type', 'application/vnd.apple.mpegurl');
            res.set('Cache-Control', 'no-store');
            res.send(manifest);
        } else {
            res.set('Content-Type', contentType);
            streamResponse.body.pipe(res);
        }
    } catch (err) {
        console.error('[VOD NATIVE] Error:', err.message);
        if (err.code === 'PIN_REQUIRED') {
            return res.status(401).json({ error: 'PIN_REQUIRED', message: 'Adult verification required.' });
        }
        res.status(500).send('Error creating native VOD stream');
    }
});

// Image proxy (to avoid CORS issues)
app.get('/api/image', async (req, res) => {
    try {
        let imageUrl = req.query.url;
        if (!imageUrl) {
            return res.status(400).send('Missing url parameter');
        }

        // Decode URL if encoded
        imageUrl = decodeURIComponent(imageUrl);

        // Demo catalog posters are portal-relative screenshot_uri / logo paths.
        // Serve generated placeholders instead of fetching STB_HOSTNAME (which 403s).
        if (demoPortal.isDemoCatalogEnabled() && demoPortal.isDemoImagePath(imageUrl)) {
            const poster = demoPortal.renderDemoImage(imageUrl);
            res.set('Content-Type', poster.contentType);
            res.set('Cache-Control', 'public, max-age=86400');
            return res.send(poster.body);
        }

        // Construct full URL
        let url;
        try {
            // Try parsing as absolute URL first
            url = new URL(imageUrl);
        } catch (e) {
            // If relative URL (starts with /), prepend base URL
            if (imageUrl.startsWith('/')) {
                url = new URL(imageUrl, BASE_URL);
            } else {
                // Try prepending base URL for other relative URLs
                url = new URL(imageUrl, BASE_URL);
            }
        }

        // Only allow images from the same domain or relative URLs
        const isSameDomain = url.hostname.includes(CONFIG.hostname) ||
            url.hostname === CONFIG.hostname ||
            imageUrl.startsWith('/');

        if (!isSameDomain) {
            console.warn(`[IMAGE PROXY] Blocked cross-domain image: ${url.toString()}`);
            return res.status(403).send('Image proxy only allows same-domain images');
        }

        console.log(`[IMAGE PROXY] Fetching: ${url.toString()}`);

        const imageResponse = await fetch(url.toString(), {
            headers: {
                'User-Agent': CONFIG.userAgent,
                'Referer': BASE_URL + '/',
            }
        });

        if (!imageResponse.ok) {
            console.error(`[IMAGE PROXY] Failed: ${imageResponse.status} for ${url.toString()}`);
            return res.status(imageResponse.status).send('Image not found');
        }

        const contentType = imageResponse.headers.get('content-type') || 'image/jpeg';
        res.set('Content-Type', contentType);
        res.set('Cache-Control', 'public, max-age=86400'); // Cache for 1 day

        imageResponse.body.pipe(res);

    } catch (err) {
        console.error('[IMAGE PROXY] Error:', err.message);
        res.status(500).send('Error loading image');
    }
});

// API: Get channels (with pagination support)
app.get('/api/channels', async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 50; // Default 50 channels per page
        const allChannels = await getChannels();
        const categories = await getCategories('itv');

        // Calculate pagination
        const totalItems = allChannels.length;
        const totalPages = Math.ceil(totalItems / limit);
        const startIndex = (page - 1) * limit;
        const endIndex = startIndex + limit;
        const channels = allChannels.slice(startIndex, endIndex);

        res.json({
            channels,
            categories,
            pagination: {
                page,
                limit,
                total_items: totalItems,
                total_pages: totalPages,
                has_more: page < totalPages
            }
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// API: Get VOD categories
app.get('/api/vod/categories', async (req, res) => {
    try {
        const categories = await getCategories('vod');
        res.json({ categories });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// API: Get VOD list (with pagination support and series detection)
app.get('/api/vod/:categoryId', async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const searchQuery = req.query.search || null;
        const detectSeries = req.query.detect_series === 'true'; // Optional: detect which items are series

        const result = await getVodList(req.params.categoryId, page, searchQuery);

        // Optionally detect series for frontend (can be expensive, so make it opt-in)
        if (detectSeries && result.movies && result.movies.length > 0) {
            console.log('[API VOD] Detecting series in results...');
            const moviesWithSeriesFlag = await Promise.all(
                result.movies.map(async (movie) => {
                    try {
                        const isSer = await isSeries(movie.id);
                        return { ...movie, is_series: isSer };
                    } catch (err) {
                        console.error(`[API VOD] Error detecting series for ${movie.id}:`, err.message);
                        return { ...movie, is_series: false };
                    }
                })
            );
            result.movies = moviesWithSeriesFlag;
        }

        res.json(result);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// API: Get series seasons (for a series/movie ID)
app.get('/api/vod/:seriesId/seasons', async (req, res) => {
    try {
        const seriesId = req.params.seriesId;

        // Check if this is a series
        const isSeriesItem = await isSeries(seriesId);
        if (!isSeriesItem) {
            return res.status(400).json({ error: 'This is not a series' });
        }

        // Get seasons using our helper function (like QiTV does)
        const seasons = await getSeriesSeasons(seriesId);

        if (!seasons.length) {
            return res.status(404).json({ error: 'No seasons found' });
        }

        res.json({ seasons });
    } catch (err) {
        console.error('[API] Error getting seasons:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// API: Get season episodes
app.get('/api/vod/:seriesId/seasons/:seasonId/episodes', async (req, res) => {
    try {
        const seriesId = req.params.seriesId;
        const seasonId = req.params.seasonId;

        // Get episodes using our helper function (like QiTV does)
        const episodes = await getSeasonEpisodes(seriesId, seasonId);

        res.json({ episodes });
    } catch (err) {
        console.error('[API] Error getting episodes:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// API: Get IMDB rating for VOD content
app.get('/api/vod/:id/rating', async (req, res) => {
    try {
        const vodId = req.params.id;

        console.log(`[RATING API] Request for VOD ${vodId}`);

        // Get VOD item details to extract title and year
        await authenticate();

        // Try to get the VOD item from the ordered list
        const vodResult = await apiRequest({
            type: 'vod',
            action: 'get_ordered_list',
            category: '*',
            p: '1'
        });

        // Search for the specific VOD item in the results
        const allMovies = vodResult?.js?.data || [];
        let vodItem = allMovies.find(item => String(item.id) === String(vodId));

        // If not found in first page, try getting it directly
        if (!vodItem) {
            console.log(`[RATING API] VOD ${vodId} not in first page, trying direct fetch...`);
            // Try to get more details - some portals support movie_id parameter
            try {
                const directResult = await apiRequest({
                    type: 'vod',
                    action: 'get_ordered_list',
                    movie_id: vodId,
                    p: '1'
                });
                vodItem = directResult?.js?.data?.[0];
            } catch (directErr) {
                console.log(`[RATING API] Direct fetch failed: ${directErr.message}`);
            }
        }

        if (!vodItem) {
            console.warn(`[RATING API] VOD item ${vodId} not found in portal`);
            // Return N/A instead of error - rating is optional
            return res.json({ rating: 'N/A', provider: null, error: 'Item not found in portal' });
        }

        const title = vodItem.name;
        const year = vodItem.year || vodItem.added?.substring(0, 4); // Fallback to added date year

        if (demoPortal.isDemoCatalogEnabled()) {
            const demoRating = demoPortal.getDemoRating(vodId);
            if (demoRating) {
                return res.json(demoRating);
            }
        }

        console.log(`[RATING API] Fetching rating for: ${title} (${year || 'no year'})`);

        // Fetch rating (uses cache + API)
        const ratingService = require('./services/rating-service');
        const ratingData = await ratingService.getRating(vodId, title, year);

        // #region agent log
        fetch('http://127.0.0.1:7243/ingest/b43476cc-2f02-4258-8f76-be09fa84d6d1', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId: 'debug-session', runId: 'pre-fix', hypothesisId: 'H3', location: 'server.js:/api/vod/:id/rating', message: 'rating endpoint result', data: { vodId, title, year, rating: ratingData?.rating, provider: ratingData?.provider }, timestamp: Date.now() })
        }).catch(() => { });
        // #endregion

        if (!ratingData || ratingData.rating === 'N/A') {
            return res.json({ rating: 'N/A', provider: null });
        }

        res.json(ratingData);

    } catch (err) {
        console.error('[RATING API] Error:', err.message);
        res.status(500).json({ error: err.message, rating: 'N/A' });
    }
});

// =============================================================================
// SUBTITLE API ENDPOINTS
// =============================================================================
// IMPORTANT ARCHITECTURE NOTE:
// - Subtitles are fetched from OpenSubtitles API (api.opensubtitles.com)
// - Subtitles are cached in THIS iptv-proxy server's SQLite database (db/subtitles.db)
// - Subtitles are NOT stored on the Stalker portal (STB_HOSTNAME)
// - If multiple devices see the same subtitles, they're all connecting to THIS iptv-proxy server
// =============================================================================

const { getSubtitleService } = require('./services/subtitle-service');
const subtitleCache = require('./services/subtitle-cache');

// API: Search for subtitles
app.get('/api/subtitles/search', async (req, res) => {
    try {
        const { vodId, title, year, season, episode, language = 'en', refresh = 'false' } = req.query;
        const forceRefresh = refresh === 'true';

        if (!vodId || !title) {
            return res.status(400).json({ error: 'vodId and title are required' });
        }

        // Get client info for debugging cross-device access
        const clientIP = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
        const userAgent = req.headers['user-agent'] || 'unknown';

        console.log(`[SUBTITLES API] ========== SEARCH REQUEST ==========`);
        console.log(`[SUBTITLES API] [CLIENT] IP: ${clientIP}`);
        console.log(`[SUBTITLES API] [CLIENT] User-Agent: ${userAgent.substring(0, 100)}...`);
        console.log(`[SUBTITLES API] Title: ${title}${season ? ` S${season}E${episode}` : ''} (${language})`);
        console.log(`[SUBTITLES API] VOD ID: ${vodId}, Year: ${year || 'N/A'}`);
        console.log(`[SUBTITLES API] Force Refresh: ${forceRefresh}`);
        console.log(`[SUBTITLES API] [STALKER CHECK] Stalker Portal (STB_HOSTNAME): ${process.env.STB_HOSTNAME}`);
        console.log(`[SUBTITLES API] [STALKER CHECK] ⚠️ Subtitles are NOT stored on ${process.env.STB_HOSTNAME}!`);
        console.log(`[SUBTITLES API] [STALKER CHECK] Subtitles source: OpenSubtitles API (api.opensubtitles.com)`);
        console.log(`[SUBTITLES API] [STORAGE] Cache location: THIS iptv-proxy server's SQLite (db/subtitles.db)`);
        console.log(`[SUBTITLES API] [STORAGE] If another device sees this subtitle, they're connecting to THIS iptv-proxy!`);
        console.log(`[SUBTITLES API] [STORAGE] Cache key: vodId=${vodId}, season=${season || 'null'}, episode=${episode || 'null'}, lang=${language}`);

        // Check cache first (unless refresh is requested)
        const cached = subtitleCache.get(vodId, season || null, episode || null, language);
        if (cached && !forceRefresh) {
            console.log('[SUBTITLES API] [STORAGE] ✓ CACHE HIT - Found in SQLite database!');
            console.log(`[SUBTITLES API] [STORAGE] Cache ID: ${cached.id}, Release: ${cached.releaseName || 'Unknown'}`);
            console.log(`[SUBTITLES API] [STORAGE] Cached at: ${new Date(cached.cachedAt).toISOString()}`);
            console.log(`[SUBTITLES API] [STORAGE] This subtitle is available on ALL devices accessing this server`);
            return res.json({
                cached: true,
                results: [{
                    fileId: cached.fileId,
                    language: cached.language,
                    release: cached.releaseName || 'Cached subtitle',
                    cached: true
                }],
                quota: subtitleCache.getQuota()
            });
        }

        if (cached && forceRefresh) {
            console.log('[SUBTITLES API] [STORAGE] Cache exists but REFRESH requested - will search OpenSubtitles API');
        } else {
            console.log('[SUBTITLES API] [STORAGE] ✗ CACHE MISS - Not found in SQLite database');
        }

        // Check quota before searching
        if (subtitleCache.isQuotaExceeded()) {
            return res.status(429).json({
                error: 'Daily download limit reached',
                quota: subtitleCache.getQuota()
            });
        }

        // Search OpenSubtitles
        const subtitleService = getSubtitleService();
        const results = await subtitleService.searchSubtitles({
            query: title,
            season: season ? parseInt(season) : null,
            episode: episode ? parseInt(episode) : null,
            year: year || null,
            languages: language
        });

        // If we have a cached subtitle, include it in the results as the first option
        let allResults = results.map(r => ({
            fileId: r.fileId,
            language: r.language,
            release: r.release,
            downloadCount: r.downloadCount,
            hearingImpaired: r.hearingImpaired,
            fps: r.fps
        }));

        // Prepend cached subtitle to results if it exists
        if (cached) {
            const cachedResult = {
                fileId: cached.fileId,
                language: cached.language,
                release: cached.releaseName || 'Previously downloaded',
                cached: true
            };
            // Remove duplicate if the same fileId exists in search results
            allResults = allResults.filter(r => r.fileId !== cached.fileId);
            allResults.unshift(cachedResult);
        }

        res.json({
            cached: false,
            results: allResults,
            quota: subtitleCache.getQuota()
        });

    } catch (err) {
        console.error('[SUBTITLES API] Search error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// API: Download and cache a subtitle
app.post('/api/subtitles/download', express.json(), async (req, res) => {
    try {
        const { fileId, vodId, season, episode, language, releaseName, offsetMs = 0 } = req.body;

        if (!fileId || !vodId || !language) {
            return res.status(400).json({ error: 'fileId, vodId, and language are required' });
        }

        // Get client info for debugging cross-device access
        const clientIP = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
        const userAgent = req.headers['user-agent'] || 'unknown';

        console.log(`[SUBTITLES API] ========== DOWNLOAD/CACHE REQUEST ==========`);
        console.log(`[SUBTITLES API] [CLIENT] IP: ${clientIP}`);
        console.log(`[SUBTITLES API] [CLIENT] User-Agent: ${userAgent.substring(0, 100)}...`);
        console.log(`[SUBTITLES API] OpenSubtitles File ID: ${fileId}`);
        console.log(`[SUBTITLES API] VOD ID: ${vodId}, Season: ${season || 'N/A'}, Episode: ${episode || 'N/A'}`);
        console.log(`[SUBTITLES API] Language: ${language}, Offset: ${offsetMs}ms`);
        console.log(`[SUBTITLES API] Release: ${releaseName || 'Unknown'}`);
        console.log(`[SUBTITLES API] [STALKER CHECK] ⚠️ NOT uploading to Stalker portal (${process.env.STB_HOSTNAME})`);
        console.log(`[SUBTITLES API] [STALKER CHECK] Subtitle will be stored ONLY on this iptv-proxy server`);
        console.log(`[SUBTITLES API] [STORAGE] Step 1: Checking SERVER-SIDE SQLite cache...`);

        // Check cache first
        const seasonNum = season ? parseInt(season) : null;
        const episodeNum = episode ? parseInt(episode) : null;

        let cached = subtitleCache.get(vodId, seasonNum, episodeNum, language);
        if (cached) {
            console.log('[SUBTITLES API] [STORAGE] ✓ CACHE HIT - Subtitle already in SQLite database');
            console.log(`[SUBTITLES API] [STORAGE] Cache ID: ${cached.id}`);
            console.log(`[SUBTITLES API] [STORAGE] Serving from: db/subtitles.db`);
            console.log(`[SUBTITLES API] [STORAGE] No OpenSubtitles API call needed - saving quota!`);
            console.log(`[SUBTITLES API] [STORAGE] This subtitle is shared across ALL devices accessing this server`);
            return res.json({
                cacheId: cached.id,
                vttUrl: `/api/subtitles/serve/${cached.id}`,
                cached: true,
                quota: subtitleCache.getQuota()
            });
        }

        console.log('[SUBTITLES API] [STORAGE] ✗ CACHE MISS - Not in database, will download from OpenSubtitles');

        // Check quota
        if (subtitleCache.isQuotaExceeded()) {
            console.log('[SUBTITLES API] [QUOTA] Daily limit exceeded - cannot download');
            return res.status(429).json({
                error: 'Daily download limit reached',
                quota: subtitleCache.getQuota()
            });
        }

        // Download from OpenSubtitles
        console.log(`[SUBTITLES API] [STORAGE] Step 2: Downloading from OpenSubtitles API...`);
        const subtitleService = getSubtitleService();
        const srtContent = await subtitleService.downloadSubtitle(fileId);
        console.log(`[SUBTITLES API] [STORAGE] Downloaded SRT content (${srtContent.length} bytes)`);

        // Convert to WebVTT with offset
        console.log(`[SUBTITLES API] [STORAGE] Step 3: Converting SRT → WebVTT format`);
        const vttContent = subtitleService.convertSrtToVtt(srtContent, parseInt(offsetMs) || 0);
        console.log(`[SUBTITLES API] [STORAGE] Converted to VTT (${vttContent.length} bytes)`);

        // Cache it
        console.log(`[SUBTITLES API] [STORAGE] Step 4: Storing in SERVER-SIDE SQLite database...`);
        console.log(`[SUBTITLES API] [STORAGE] Database path: db/subtitles.db`);
        console.log(`[SUBTITLES API] [STORAGE] Cache key: vodId=${vodId}, season=${seasonNum}, episode=${episodeNum}, lang=${language}`);
        subtitleCache.set(vodId, seasonNum, episodeNum, language, fileId, vttContent, releaseName || '');

        // Increment quota
        subtitleCache.incrementQuota();
        const quota = subtitleCache.getQuota();
        console.log(`[SUBTITLES API] [QUOTA] Updated: ${quota.used}/${quota.limit} downloads used today`);

        // Get the cached entry to return its ID
        cached = subtitleCache.get(vodId, seasonNum, episodeNum, language);

        console.log(`[SUBTITLES API] [STORAGE] ✓ SUCCESS - Subtitle cached with ID: ${cached.id}`);
        console.log(`[SUBTITLES API] [STORAGE] This subtitle will now be available on ALL devices accessing this server`);
        console.log(`[SUBTITLES API] [STORAGE] Future requests will serve from cache (no API quota used)`);

        res.json({
            cacheId: cached.id,
            vttUrl: `/api/subtitles/serve/${cached.id}`,
            cached: false,
            quota: subtitleCache.getQuota()
        });

    } catch (err) {
        console.error('[SUBTITLES API] Download error:', err.message);

        if (err.message.includes('Daily download limit')) {
            return res.status(429).json({
                error: err.message,
                quota: subtitleCache.getQuota()
            });
        }

        res.status(500).json({ error: err.message });
    }
});

// API: Serve cached subtitle by ID
app.get('/api/subtitles/serve/:cacheId', async (req, res) => {
    try {
        const cacheId = parseInt(req.params.cacheId);

        // Get client info for debugging cross-device access
        const clientIP = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
        const userAgent = req.headers['user-agent'] || 'unknown';

        console.log(`[SUBTITLES API] ========== SERVE REQUEST ==========`);
        console.log(`[SUBTITLES API] [CLIENT] IP: ${clientIP}`);
        console.log(`[SUBTITLES API] [CLIENT] User-Agent: ${userAgent.substring(0, 100)}...`);
        console.log(`[SUBTITLES API] Cache ID: ${cacheId}`);
        console.log(`[SUBTITLES API] [STALKER CHECK] Serving from THIS iptv-proxy, NOT from ${process.env.STB_HOSTNAME}`);
        console.log(`[SUBTITLES API] [STORAGE] Fetching VTT content from iptv-proxy SQLite database`);
        console.log(`[SUBTITLES API] [STORAGE] Database path: db/subtitles.db`);

        if (!cacheId) {
            console.log(`[SUBTITLES API] [STORAGE] Invalid cache ID`);
            return res.status(400).send('Invalid cache ID');
        }

        // Get from cache by ID
        const stmt = subtitleCache.db.prepare('SELECT vtt_content, vod_id, season_number, episode_number, language FROM subtitle_cache WHERE id = ?');
        const row = stmt.get(cacheId);

        if (!row) {
            console.log(`[SUBTITLES API] [STORAGE] ✗ NOT FOUND - Cache ID ${cacheId} does not exist in database`);
            return res.status(404).send('Subtitle not found');
        }

        console.log(`[SUBTITLES API] [STORAGE] ✓ FOUND - Serving subtitle from SQLite cache`);
        console.log(`[SUBTITLES API] [STORAGE]   VOD ID: ${row.vod_id}`);
        console.log(`[SUBTITLES API] [STORAGE]   Season: ${row.season_number || 'N/A'}, Episode: ${row.episode_number || 'N/A'}`);
        console.log(`[SUBTITLES API] [STORAGE]   Language: ${row.language}`);
        console.log(`[SUBTITLES API] [STORAGE]   Content size: ${row.vtt_content.length} bytes`);
        console.log(`[SUBTITLES API] [STORAGE] This same subtitle is available to ALL devices accessing this server`);

        res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=86400'); // Cache for 1 day
        res.send(row.vtt_content);

    } catch (err) {
        console.error('[SUBTITLES API] Serve error:', err.message);
        res.status(500).send('Error serving subtitle');
    }
});

// API: Get quota information
app.get('/api/subtitles/quota', async (req, res) => {
    try {
        const quota = subtitleCache.getQuota();
        res.json(quota);
    } catch (err) {
        console.error('[SUBTITLES API] Quota error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// API: Update subtitle offset (re-convert with new offset)
app.post('/api/subtitles/offset', express.json(), async (req, res) => {
    try {
        const { cacheId, offsetMs } = req.body;

        if (!cacheId || offsetMs === undefined) {
            return res.status(400).json({ error: 'cacheId and offsetMs are required' });
        }

        // Get original cached subtitle
        const stmt = subtitleCache.db.prepare('SELECT * FROM subtitle_cache WHERE id = ?');
        const row = stmt.get(parseInt(cacheId));

        if (!row) {
            return res.status(404).json({ error: 'Subtitle not found' });
        }

        // We need to get the original SRT to re-convert
        // For now, we'll return an error since we only cache VTT
        // In the future, we could also cache the original SRT
        return res.status(501).json({
            error: 'Offset adjustment not yet implemented. Please re-download subtitle with desired offset.'
        });

    } catch (err) {
        console.error('[SUBTITLES API] Offset error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// API: Delete a cached subtitle
app.delete('/api/subtitles/cache/:cacheId', async (req, res) => {
    try {
        const cacheId = parseInt(req.params.cacheId);

        // Get client info for debugging cross-device access
        const clientIP = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
        const userAgent = req.headers['user-agent'] || 'unknown';

        console.log(`[SUBTITLES API] ========== DELETE REQUEST ==========`);
        console.log(`[SUBTITLES API] [CLIENT] IP: ${clientIP}`);
        console.log(`[SUBTITLES API] [CLIENT] User-Agent: ${userAgent.substring(0, 100)}...`);
        console.log(`[SUBTITLES API] Cache ID to delete: ${cacheId}`);
        console.log(`[SUBTITLES API] [STALKER CHECK] ⚠️ NOT deleting from Stalker portal (${process.env.STB_HOSTNAME})`);
        console.log(`[SUBTITLES API] [STALKER CHECK] Stalker portal has NO subtitle storage - deleting from iptv-proxy only`);
        console.log(`[SUBTITLES API] [STORAGE] This will DELETE subtitle from THIS iptv-proxy's SQLite database`);
        console.log(`[SUBTITLES API] [STORAGE] Database path: db/subtitles.db`);
        console.log(`[SUBTITLES API] [STORAGE] WARNING: Deletion affects ALL devices using THIS iptv-proxy server!`);

        if (!cacheId || isNaN(cacheId)) {
            console.log(`[SUBTITLES API] [STORAGE] Invalid cache ID - aborting delete`);
            return res.status(400).json({ error: 'Valid cacheId is required' });
        }

        // Get subtitle info before deletion for logging
        const stmt = subtitleCache.db.prepare('SELECT vod_id, season_number, episode_number, language, release_name FROM subtitle_cache WHERE id = ?');
        const info = stmt.get(cacheId);
        if (info) {
            console.log(`[SUBTITLES API] [STORAGE] Found subtitle to delete:`);
            console.log(`[SUBTITLES API] [STORAGE]   VOD ID: ${info.vod_id}`);
            console.log(`[SUBTITLES API] [STORAGE]   Season: ${info.season_number || 'N/A'}, Episode: ${info.episode_number || 'N/A'}`);
            console.log(`[SUBTITLES API] [STORAGE]   Language: ${info.language}`);
            console.log(`[SUBTITLES API] [STORAGE]   Release: ${info.release_name || 'Unknown'}`);
        }

        const deleted = subtitleCache.delete(cacheId);

        if (deleted) {
            console.log(`[SUBTITLES API] [STORAGE] ✓ SUCCESS - Subtitle permanently deleted from SQLite database`);
            console.log(`[SUBTITLES API] [STORAGE] Cache ID ${cacheId} no longer exists in db/subtitles.db`);
            console.log(`[SUBTITLES API] [STORAGE] This subtitle is now gone from ALL devices`);
            console.log(`[SUBTITLES API] [STORAGE] Future requests will need to re-download from OpenSubtitles`);
            res.json({
                success: true,
                message: 'Subtitle removed from cache',
                cacheId,
                deletedInfo: info || null
            });
        } else {
            console.log(`[SUBTITLES API] [STORAGE] ✗ FAILED - Subtitle not found in cache (may already be deleted)`);
            res.status(404).json({ error: 'Subtitle not found in cache' });
        }

    } catch (err) {
        console.error('[SUBTITLES API] Delete error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// =============================================================================
// SEARCH API
// =============================================================================

// API: Global search across all content (VOD and Live TV)
app.get('/api/search', async (req, res) => {
    try {
        const query = req.query.q || req.query.query || '';
        const type = req.query.type || 'all'; // 'vod', 'live', or 'all'
        const limit = parseInt(req.query.limit) || 50;

        if (!query || query.trim() === '') {
            return res.json({
                vod: [],
                live: [],
                total: 0
            });
        }

        const searchQuery = query.toLowerCase().trim();
        console.log(`[SEARCH] Global search for: "${searchQuery}" (type: ${type})`);

        let vodResults = [];
        let liveResults = [];

        // Search VOD content (search across ALL categories using '*')
        if (type === 'all' || type === 'vod') {
            try {
                const vodData = await getVodList('*', 1, searchQuery);
                vodResults = vodData.movies || [];
                console.log(`[SEARCH] Found ${vodResults.length} VOD results`);
            } catch (err) {
                console.error('[SEARCH] VOD search error:', err.message);
            }
        }

        // Search Live TV channels
        if (type === 'all' || type === 'live') {
            try {
                const allChannels = await getChannels();
                liveResults = allChannels.filter(ch =>
                    (ch.name || '').toLowerCase().includes(searchQuery)
                );
                console.log(`[SEARCH] Found ${liveResults.length} Live TV results`);
            } catch (err) {
                console.error('[SEARCH] Live TV search error:', err.message);
            }
        }

        // Combine and limit results
        const combinedResults = {
            vod: vodResults.slice(0, limit),
            live: liveResults.slice(0, limit),
            total: vodResults.length + liveResults.length,
            query: searchQuery
        };

        res.json(combinedResults);
    } catch (err) {
        console.error('[SEARCH] Global search error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// =============================================================================
// STALKER PORTAL SUBTITLE DIAGNOSTIC ENDPOINT
// =============================================================================

// API: Probe Stalker portal for subtitle-related data
// Usage: GET /api/debug/stalker-subtitles?vodId=418973&seasonId=123332&episodeId=2592607
app.get('/api/debug/stalker-subtitles', async (req, res) => {
    try {
        const { vodId, seasonId, episodeId } = req.query;

        if (!vodId) {
            return res.status(400).json({ error: 'vodId is required' });
        }

        console.log(`[STALKER SUBTITLE DEBUG] ========== PROBING STALKER PORTAL ==========`);
        console.log(`[STALKER SUBTITLE DEBUG] VOD ID: ${vodId}, Season: ${seasonId || 'N/A'}, Episode: ${episodeId || 'N/A'}`);
        console.log(`[STALKER SUBTITLE DEBUG] Portal: ${process.env.STB_HOSTNAME}`);

        await authenticate();

        const results = {
            portal: process.env.STB_HOSTNAME,
            vodId,
            seasonId,
            episodeId,
            tests: []
        };

        // Test 1: Get VOD file list
        try {
            const fileListResult = await apiRequest({
                type: 'vod',
                action: 'get_ordered_list',
                movie_id: vodId,
                season_id: seasonId || '0',
                episode_id: episodeId || '0',
                p: '1'
            });

            const jsData = fileListResult?.js || {};
            const dataItem = jsData.data?.[0] || {};

            results.tests.push({
                test: 'get_ordered_list',
                success: true,
                responseKeys: Object.keys(jsData),
                dataItemKeys: Object.keys(dataItem),
                subtitleFields: {
                    'subtitles': jsData.subtitles || dataItem.subtitles || null,
                    'subtitle': jsData.subtitle || dataItem.subtitle || null,
                    'srt': jsData.srt || dataItem.srt || null,
                    'sub': jsData.sub || dataItem.sub || null,
                    'subs': jsData.subs || dataItem.subs || null,
                    'caption': jsData.caption || dataItem.caption || null,
                    'captions': jsData.captions || dataItem.captions || null,
                    'text_tracks': jsData.text_tracks || dataItem.text_tracks || null
                },
                // Include full data item for inspection
                fullDataItem: dataItem
            });

            console.log(`[STALKER SUBTITLE DEBUG] get_ordered_list SUCCESS`);
            console.log(`[STALKER SUBTITLE DEBUG] Response keys:`, Object.keys(jsData));
            console.log(`[STALKER SUBTITLE DEBUG] data[0] keys:`, Object.keys(dataItem));
        } catch (err) {
            results.tests.push({
                test: 'get_ordered_list',
                success: false,
                error: err.message
            });
            console.log(`[STALKER SUBTITLE DEBUG] get_ordered_list FAILED:`, err.message);
        }

        // Test 2: Try create_link for VOD (usually broken but might have subtitle info)
        try {
            const createLinkResult = await apiRequest({
                type: 'vod',
                action: 'create_link',
                cmd: `/media/${vodId}.mpg`,
                series: episodeId || '',
                forced_storage: 'undefined',
                disable_ad: '0',
                download: '0'
            });

            const jsData = createLinkResult?.js || {};

            results.tests.push({
                test: 'create_link_vod',
                success: true,
                responseKeys: Object.keys(jsData),
                subtitles: jsData.subtitles || null,
                error: jsData.error || null,
                cmd: jsData.cmd || null,
                fullResponse: jsData
            });

            console.log(`[STALKER SUBTITLE DEBUG] create_link (VOD) response:`, JSON.stringify(jsData));
            if (jsData.subtitles && jsData.subtitles.length > 0) {
                console.log(`[STALKER SUBTITLE DEBUG] ⚠️⚠️⚠️ SUBTITLES FOUND IN STALKER RESPONSE! ⚠️⚠️⚠️`);
                console.log(`[STALKER SUBTITLE DEBUG] Subtitles:`, JSON.stringify(jsData.subtitles));
            }
        } catch (err) {
            results.tests.push({
                test: 'create_link_vod',
                success: false,
                error: err.message
            });
            console.log(`[STALKER SUBTITLE DEBUG] create_link (VOD) FAILED:`, err.message);
        }

        // Test 3: Try to query for subtitles directly (undocumented endpoint test)
        const subtitleActions = ['get_subtitles', 'get_subtitle', 'subtitles', 'get_subs'];
        for (const action of subtitleActions) {
            try {
                const subtitleResult = await apiRequest({
                    type: 'vod',
                    action: action,
                    movie_id: vodId,
                    video_id: vodId
                });

                results.tests.push({
                    test: `vod_${action}`,
                    success: true,
                    response: subtitleResult?.js || subtitleResult
                });

                console.log(`[STALKER SUBTITLE DEBUG] ${action} response:`, JSON.stringify(subtitleResult?.js || subtitleResult));
            } catch (err) {
                results.tests.push({
                    test: `vod_${action}`,
                    success: false,
                    error: err.message
                });
            }
        }

        // Test 4: Check if the HLS manifest has embedded subtitle tracks
        try {
            // Get the stream URL from the file list
            const fileListResult = await apiRequest({
                type: 'vod',
                action: 'get_ordered_list',
                movie_id: vodId,
                season_id: seasonId || '0',
                episode_id: episodeId || '0',
                p: '1'
            });

            const streamUrl = fileListResult?.js?.data?.[0]?.url || fileListResult?.js?.data?.[0]?.cmd;

            if (streamUrl) {
                console.log(`[STALKER SUBTITLE DEBUG] Fetching HLS manifest: ${streamUrl}`);

                // Get a token first
                const token = await getStreamToken();
                const tokenizedUrl = streamUrl.includes('?')
                    ? `${streamUrl}&token=${token}`
                    : `${streamUrl}?token=${token}`;

                const manifestResponse = await fetch(tokenizedUrl, {
                    headers: {
                        'User-Agent': CONFIG.userAgent,
                        'Referer': BASE_URL + '/',
                    }
                });

                if (manifestResponse.ok) {
                    const manifestText = await manifestResponse.text();

                    // Check for subtitle indicators in HLS manifest
                    const subtitleIndicators = {
                        hasSubtitlePlaylist: manifestText.includes('TYPE=SUBTITLES') || manifestText.includes('type=subtitles'),
                        hasClosedCaptions: manifestText.includes('CLOSED-CAPTIONS') || manifestText.includes('closed-captions'),
                        hasWebVTT: manifestText.includes('.vtt') || manifestText.includes('.VTT'),
                        hasSRT: manifestText.includes('.srt') || manifestText.includes('.SRT'),
                        hasSubtitleURI: manifestText.includes('SUBTITLES=') || manifestText.includes('subtitles='),
                        manifestPreview: manifestText.substring(0, 1500)
                    };

                    results.tests.push({
                        test: 'hls_manifest_check',
                        success: true,
                        streamUrl: streamUrl.substring(0, 100) + '...',
                        subtitleIndicators,
                        hasEmbeddedSubtitles: subtitleIndicators.hasSubtitlePlaylist ||
                            subtitleIndicators.hasClosedCaptions ||
                            subtitleIndicators.hasWebVTT ||
                            subtitleIndicators.hasSubtitleURI
                    });

                    if (subtitleIndicators.hasSubtitlePlaylist || subtitleIndicators.hasClosedCaptions) {
                        console.log(`[STALKER SUBTITLE DEBUG] ⚠️⚠️⚠️ HLS MANIFEST HAS SUBTITLE TRACKS! ⚠️⚠️⚠️`);
                    }
                } else {
                    results.tests.push({
                        test: 'hls_manifest_check',
                        success: false,
                        error: `HTTP ${manifestResponse.status}`,
                        streamUrl: streamUrl.substring(0, 100) + '...'
                    });
                }
            }
        } catch (err) {
            results.tests.push({
                test: 'hls_manifest_check',
                success: false,
                error: err.message
            });
            console.log(`[STALKER SUBTITLE DEBUG] HLS manifest check FAILED:`, err.message);
        }

        console.log(`[STALKER SUBTITLE DEBUG] ========== PROBE COMPLETE ==========`);

        res.json(results);

    } catch (err) {
        console.error('[STALKER SUBTITLE DEBUG] Error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// =============================================================================
// START SERVER
// =============================================================================

function startServer(port, callback) {
    const server = app.listen(port, HOST, () => {
        console.log('='.repeat(60));
        console.log('🎬 IPTV Streaming Proxy');
        console.log('='.repeat(60));
        console.log(`Server running on ${HOST}:${port}`);
        console.log(`Web UI: http://localhost:${port}`);
        console.log(`M3U Playlist: http://localhost:${port}/playlist.m3u`);
        if (demoPortal.isDemoCatalogEnabled()) {
            console.log('DEMO_CATALOG=1 — portal client returns fixture load.php envelopes');
        }
        console.log('='.repeat(60));
        console.log('');
        console.log('💡 Authentication happens on first request (lazy auth)');
        console.log('   Just like QiTV - no upfront rate limiting!');
        console.log('');
        if (callback) callback(null, server);
    });
    server.on('error', (err) => {
        if (callback) callback(err);
    });
    return server;
}

if (require.main === module) {
    startServer(PORT);
}

module.exports = { configure, startServer };
