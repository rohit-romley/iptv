/**
 * Rating Service
 * 
 * Fetches IMDB ratings from OMDb (primary) and TMDB (fallback)
 * Implements fuzzy title matching and aggressive caching
 */

const fetch = require('node-fetch');
const ratingCache = require('./rating-cache');
const { cleanTitleForApi, isGarbageRatingTitle } = require('./title-clean');
const { pickBestTmdbMatch, cleanedTitleWithoutYear } = require('./title-matcher');

// API keys from environment
const OMDB_API_KEY = process.env.OMDB_API_KEY;
const TMDB_API_KEY = process.env.TMDB_API_KEY;
const TMDB_READ_TOKEN = process.env.TMDB_READ_TOKEN;

// TMDB vote_average with 1-2 votes yields junk stars (10.0 / 1.0). Refuse to
// serve a TMDB rating below this many votes — N/A beats a wrong star badge.
const TMDB_MIN_VOTES_FOR_RATING = 5;

/**
 * Query title for OMDb/TMDB: portal tags removed AND trailing (YYYY) removed.
 * The year travels in the dedicated y=/year param; leaving "(2025)" inside an
 * exact-title query makes OMDb `t=` miss and pollutes TMDB matching.
 */
function queryTitleForApi(title) {
    const stripped = cleanedTitleWithoutYear(title);
    return stripped || cleanTitleForApi(title);
}

function hasRatingApiKeys() {
    return !!(OMDB_API_KEY || TMDB_API_KEY || TMDB_READ_TOKEN);
}

/**
 * Normalize title for better matching
 * Removes punctuation, articles, metadata, and normalizes whitespace
 */
function normalizeTitle(title) {
    if (!title) return '';
    
    return title
        .toLowerCase()
        // Remove common metadata patterns
        .replace(/\s*\(english\)\s*/gi, '')     // Remove (English)
        .replace(/\s*\(4k\)\s*/gi, '')          // Remove (4K)
        .replace(/\s*\(uhd\)\s*/gi, '')         // Remove (UHD)
        .replace(/\s*\(hd\)\s*/gi, '')          // Remove (HD)
        .replace(/\s*\(1080p\)\s*/gi, '')       // Remove (1080p)
        .replace(/\s*\(720p\)\s*/gi, '')        // Remove (720p)
        .replace(/\s*\(\d{4}\)\s*$/gi, '')      // Remove year at end like (2025)
        // Replace punctuation with space
        .replace(/[:\-–—_.]/g, ' ')
        // Collapse multiple spaces
        .replace(/\s+/g, ' ')
        // Remove articles
        .replace(/\b(the|a|an)\b/g, '')
        .trim();
}

/** @deprecated Use cleanTitleForApi */
function cleanTitleForAPI(title) {
    return cleanTitleForApi(title);
}

/**
 * Record why a provider lookup produced no rating. `diag` is an optional
 * caller-owned object; the last reason written wins.
 */
function noteReason(diag, reason) {
    if (diag) diag.reason = reason;
}

/**
 * Fetch rating from OMDb API
 * @param {string} title - Movie/series title
 * @param {string} year - Release year
 * @param {string} type - 'movie' or 'series'
 * @param {object} [diag] - Optional; receives `reason` when null is returned
 * @returns {object|null} - Rating data or null
 */
async function fetchFromOMDb(title, year, type = 'movie', diag = null) {
    if (!OMDB_API_KEY) {
        console.warn('[OMDB] API key not configured');
        noteReason(diag, 'no_key');
        return null;
    }
    
    try {
        // Clean the title before querying (year goes in y=, not in the title)
        const cleanTitle = queryTitleForApi(title);

        // Try exact title match first
        let url = `http://www.omdbapi.com/?apikey=${OMDB_API_KEY}&t=${encodeURIComponent(cleanTitle)}`;
        
        if (year) {
            url += `&y=${year}`;
        }
        
        if (type) {
            url += `&type=${type}`;
        }
        
        console.log(`[OMDB] Fetching: ${cleanTitle} (${year || 'no year'})`);
        
        const response = await fetch(url, { timeout: 10000 });
        
        if (!response.ok) {
            console.error(`[OMDB] HTTP error: ${response.status}`);
            noteReason(diag, 'http_error');
            return null;
        }
        
        const data = await response.json();
        
        if (data.Response === 'False') {
            console.log(`[OMDB] Not found: ${data.Error}`);
            noteReason(diag, 'not_found');
            
            // If exact match fails, try search
            if (data.Error.includes('not found')) {
                return await searchOMDb(cleanTitle, year, type);
            }
            
            return null;
        }
        
        // Extract rating data
        const rating = data.imdbRating;
        
        if (!rating || rating === 'N/A') {
            console.log(`[OMDB] No rating available for: ${title}`);
            noteReason(diag, 'no_rating');
            return null;
        }
        
        console.log(`[OMDB] Found: ${data.Title} (${data.Year}) - ${rating}`);
        
        return {
            imdbId: data.imdbID,
            rating: rating,
            votes: data.imdbVotes,
            year: data.Year,
            genre: data.Genre,
            plot: data.Plot,
            poster: data.Poster !== 'N/A' ? data.Poster : null,
            provider: 'omdb'
        };
        
    } catch (err) {
        console.error('[OMDB] Fetch error:', err.message);
        noteReason(diag, 'fetch_error');
        return null;
    }
}

/**
 * Search OMDb for best match
 * @param {string} title - Movie/series title
 * @param {string} year - Release year
 * @param {string} type - 'movie' or 'series'
 * @returns {object|null}
 */
async function searchOMDb(title, year, type = 'movie') {
    try {
        const normalizedTitle = normalizeTitle(title);
        
        let url = `http://www.omdbapi.com/?apikey=${OMDB_API_KEY}&s=${encodeURIComponent(title)}`;
        
        if (type) {
            url += `&type=${type}`;
        }
        
        console.log(`[OMDB] Searching: ${title}`);
        
        const response = await fetch(url, { timeout: 10000 });
        const data = await response.json();
        
        if (data.Response === 'False' || !data.Search) {
            console.log(`[OMDB] Search failed: ${data.Error}`);
            return null;
        }
        
        // Find best match based on normalized title and year
        let bestMatch = null;
        let bestScore = 0;
        
        for (const result of data.Search) {
            const resultNormalized = normalizeTitle(result.Title);
            
            // Calculate simple similarity score
            let score = 0;
            
            // Title match (higher score for better match)
            if (resultNormalized === normalizedTitle) {
                score += 100;
            } else if (resultNormalized.includes(normalizedTitle) || normalizedTitle.includes(resultNormalized)) {
                score += 50;
            }
            
            // Year match (bonus)
            if (year && result.Year === year) {
                score += 30;
            }
            
            // Type match (bonus)
            if (result.Type === type) {
                score += 10;
            }
            
            if (score > bestScore) {
                bestScore = score;
                bestMatch = result;
            }
        }
        
        if (bestMatch && bestScore > 50) {
            console.log(`[OMDB] Best match: ${bestMatch.Title} (${bestMatch.Year}) - score: ${bestScore}`);
            
            // Fetch full details for the best match
            return await fetchFromOMDb(bestMatch.Title, bestMatch.Year, bestMatch.Type);
        }
        
        console.log(`[OMDB] No good match found (best score: ${bestScore})`);
        return null;
        
    } catch (err) {
        console.error('[OMDB] Search error:', err.message);
        return null;
    }
}

/**
 * Fetch rating from TMDB API (fallback)
 * @param {string} title - Movie/series title
 * @param {string} year - Release year
 * @param {string} type - 'movie' or 'series'
 * @param {object} [diag] - Optional; receives `reason` when null is returned
 * @returns {object|null}
 */
async function fetchFromTMDB(title, year, type = 'movie', diag = null) {
    if (!TMDB_READ_TOKEN && !TMDB_API_KEY) {
        console.warn('[TMDB] API key not configured');
        noteReason(diag, 'no_key');
        return null;
    }
    
    try {
        // Clean the title before querying (year goes in year=, not in the title)
        const cleanTitle = queryTitleForApi(title);
        const mediaType = type === 'series' ? 'tv' : 'movie';
        
        // Search for the title
        let searchUrl = `https://api.themoviedb.org/3/search/${mediaType}?query=${encodeURIComponent(cleanTitle)}`;
        
        if (year) {
            searchUrl += mediaType === 'tv' ? `&first_air_date_year=${year}` : `&year=${year}`;
        }
        
        console.log(`[TMDB] Searching: ${cleanTitle} (${year || 'no year'})`);
        
        const headers = TMDB_READ_TOKEN ? {
            'Authorization': `Bearer ${TMDB_READ_TOKEN}`,
            'Accept': 'application/json'
        } : {
            'Accept': 'application/json'
        };
        
        if (!TMDB_READ_TOKEN) {
            searchUrl += `&api_key=${TMDB_API_KEY}`;
        }
        
        const searchResponse = await fetch(searchUrl, {
            headers,
            timeout: 10000
        });
        
        if (!searchResponse.ok) {
            console.error(`[TMDB] Search HTTP error: ${searchResponse.status}`);
            noteReason(diag, 'http_error');
            return null;
        }
        
        const searchData = await searchResponse.json();
        
        if (!searchData.results || searchData.results.length === 0) {
            console.log('[TMDB] No results found');
            noteReason(diag, 'not_found');
            return null;
        }
        
        // NEVER take results[0] blindly — strict title+year match only.
        const picked = pickBestTmdbMatch(cleanTitle, year || null, searchData.results);
        if (!picked) {
            console.log(`[TMDB] No confident match for: ${cleanTitle} (${year || 'no year'})`);
            noteReason(diag, 'no_match');
            return null;
        }
        const tmdbId = picked.tmdb_id;

        console.log(`[TMDB] Found: ${picked.title} (${picked.year || 'no year'}, ID: ${tmdbId}, ${picked.reason})`);
        
        // Fetch detailed info including external IDs
        let detailUrl = `https://api.themoviedb.org/3/${mediaType}/${tmdbId}?append_to_response=external_ids`;
        
        if (!TMDB_READ_TOKEN) {
            detailUrl += `&api_key=${TMDB_API_KEY}`;
        }
        
        const detailResponse = await fetch(detailUrl, {
            headers,
            timeout: 10000
        });
        
        if (!detailResponse.ok) {
            console.error(`[TMDB] Detail HTTP error: ${detailResponse.status}`);
            noteReason(diag, 'http_error');
            return null;
        }
        
        const detailData = await detailResponse.json();
        
        // TMDB uses vote_average (0-10), we convert to match IMDB format
        const rating = detailData.vote_average ? detailData.vote_average.toFixed(1) : null;

        if (!rating || rating === '0.0') {
            console.log('[TMDB] No rating available');
            noteReason(diag, 'no_rating');
            return null;
        }

        const voteCount = Number(detailData.vote_count) || 0;
        if (voteCount < TMDB_MIN_VOTES_FOR_RATING) {
            console.log(`[TMDB] Too few votes (${voteCount}) for: ${picked.title} — refusing ${rating}`);
            noteReason(diag, 'low_votes');
            return null;
        }
        
        console.log(`[TMDB] Rating: ${rating}/10`);
        
        return {
            imdbId: detailData.external_ids?.imdb_id || null,
            rating: rating,
            votes: detailData.vote_count ? detailData.vote_count.toString() : null,
            year: detailData.release_date?.substring(0, 4) || detailData.first_air_date?.substring(0, 4) || null,
            genre: detailData.genres?.map(g => g.name).join(', ') || null,
            plot: detailData.overview || null,
            poster: detailData.poster_path ? `https://image.tmdb.org/t/p/w500${detailData.poster_path}` : null,
            provider: 'tmdb'
        };
        
    } catch (err) {
        console.error('[TMDB] Fetch error:', err.message);
        noteReason(diag, 'fetch_error');
        return null;
    }
}

/**
 * A cached N/A is trustworthy only if it was produced by the same cleaned
 * title we would query now. Legacy rows (no query_title) and rows poisoned by
 * a bad file-list title (e.g. "English /") must not block a retry.
 */
function cachedNaMatchesTitle(cached, queryTitle) {
    if (!cached || !cached.queryTitle || !queryTitle) return false;
    return String(cached.queryTitle).trim().toLowerCase() === String(queryTitle).trim().toLowerCase();
}

/**
 * Main entry point: Get rating for VOD content
 * Checks cache first, then tries OMDb, then TMDB
 * 
 * @param {string} vodId - VOD content ID
 * @param {string} title - Movie/series title
 * @param {string} year - Release year (optional)
 * @param {string} type - 'movie' or 'series' (optional, defaults to 'movie')
 * @returns {object|null} - Rating data or null
 */
async function getRating(vodId, title, year = null, type = 'movie') {
    if (!vodId || !title) {
        console.error('[RATING] Missing vodId or title');
        return null;
    }

    if (!hasRatingApiKeys()) {
        // Still serve a real cached hit if one exists from a prior keyed run.
        const cachedOnly = ratingCache.get(vodId);
        if (cachedOnly && cachedOnly.rating && cachedOnly.rating !== 'N/A') {
            return cachedOnly;
        }
        return null;
    }

    console.log(`[RATING] Getting rating for: ${title} (VOD ID: ${vodId})`);

    const cleanedTitle = cleanTitleForApi(title);
    if (isGarbageRatingTitle(title)) {
        console.warn(`[RATING] Skipping garbage title (not cached): ${title}`);
        return null;
    }

    // The exact title string OMDb/TMDB are queried with (tags + year stripped).
    // Stored on every cache row so a later request can tell whether a cached
    // N/A was produced for this same title or for a poisoned file-list one.
    const queryTitle = queryTitleForApi(title);
    
    // Step 1: Check cache. Real ratings are always honored. A cached N/A is
    // honored only when it was produced by this same query title — a stale
    // N/A from a bad file-list title (e.g. "English /") or a legacy row with
    // no query_title must not block a retry with the real title.
    const cached = ratingCache.get(vodId);
    if (cached) {
        if (cached.rating !== 'N/A') {
            console.log(`[RATING] Returning cached rating: ${cached.rating}`);
            return cached;
        }
        if (cachedNaMatchesTitle(cached, queryTitle)) {
            console.log(`[RATING] Returning cached N/A for: ${queryTitle}${cached.reason ? ` (${cached.reason})` : ''}`);
            return cached;
        }
        console.log(`[RATING] Cached N/A was for "${cached.queryTitle || 'unknown'}", not "${queryTitle}" — refetching`);
    }
    
    // Step 2: Try OMDb
    const diag = { reason: null };
    let ratingData = await fetchFromOMDb(title, year, type, diag);
    
    // Step 3: Fallback to TMDB if OMDb failed
    if (!ratingData) {
        console.log('[RATING] OMDb failed, trying TMDB...');
        ratingData = await fetchFromTMDB(title, year, type, diag);
    }
    
    // Step 4: Cache the result (even if null, to avoid repeated API calls).
    // Do not cache N/A when no OMDb/TMDB keys are configured — that would
    // poison ratings.db and block enrichment after keys are added.
    if (ratingData) {
        ratingCache.set(vodId, { ...ratingData, queryTitle });
        console.log(`[RATING] Success: ${ratingData.rating} from ${ratingData.provider}`);
    } else if (isGarbageRatingTitle(title) || isGarbageRatingTitle(cleanedTitle)) {
        console.log('[RATING] No rating found for garbage title; not caching N/A');
    } else if (!hasRatingApiKeys()) {
        console.warn('[RATING] No OMDb/TMDB keys configured; not caching N/A');
    } else {
        const reason = diag.reason || 'not_found';
        ratingCache.set(vodId, {
            rating: 'N/A',
            provider: 'none',
            imdbId: null,
            queryTitle,
            reason
        });
        console.log(`[RATING] No rating found, cached as N/A (${reason}, ${ratingCache.NA_CACHE_DURATION_DAYS} days)`);
    }
    
    return ratingData;
}

module.exports = {
    getRating,
    hasRatingApiKeys,
    normalizeTitle,
    fetchFromOMDb,
    fetchFromTMDB,
    cleanTitleForApi,
    isGarbageRatingTitle,
    queryTitleForApi,
    TMDB_MIN_VOTES_FOR_RATING
};

