/**
 * Rating Service
 * 
 * Fetches IMDB ratings from OMDb (primary) and TMDB (fallback)
 * Implements fuzzy title matching and aggressive caching
 */

const fetch = require('node-fetch');
const ratingCache = require('./rating-cache');

// API keys from environment
const OMDB_API_KEY = process.env.OMDB_API_KEY;
const TMDB_API_KEY = process.env.TMDB_API_KEY;
const TMDB_READ_TOKEN = process.env.TMDB_READ_TOKEN;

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

const LANGUAGE_NAMES = [
    'english', 'spanish', 'french', 'german', 'italian', 'portuguese',
    'hindi', 'russian', 'arabic', 'korean', 'japanese', 'chinese',
    'mandarin', 'cantonese', 'turkish', 'polish', 'dutch', 'swedish',
    'norwegian', 'danish', 'finnish', 'greek', 'hebrew', 'thai',
    'vietnamese', 'indonesian', 'malay', 'ukrainian', 'romanian',
    'hungarian', 'czech', 'slovak', 'latin', 'urdu', 'punjabi',
    'eng', 'spa', 'fre', 'ger', 'ita', 'por', 'rus', 'jpn', 'kor'
];

const QUALITY_TAGS = ['4k', 'uhd', 'hd', 'cam', '1080p', '720p', 'hdr'];

function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parenTagPattern(tags) {
    const inner = tags.map(escapeRegExp).join('|');
    return new RegExp(String.raw`\s*[(\[]\s*(?:${inner})\s*[)\]]\s*`, 'gi');
}

const LANGUAGE_ALT = LANGUAGE_NAMES.map(escapeRegExp).join('|');

/**
 * Clean title for API queries.
 * CJS copy of src/utils/title-clean.js (do not import that ESM module from here).
 * @param {string|null|undefined} title
 * @returns {string}
 */
function cleanTitleForApi(title) {
    if (title == null) return '';

    let cleaned = String(title);
    cleaned = cleaned.replace(parenTagPattern(QUALITY_TAGS), ' ');
    cleaned = cleaned.replace(parenTagPattern(LANGUAGE_NAMES), ' ');
    cleaned = cleaned.replace(
        new RegExp(String.raw`\s*[/|–—-]\s*(?:${LANGUAGE_ALT})\s*$`, 'i'),
        ''
    );
    cleaned = cleaned.replace(/\s*[/|]+\s*$/g, '');
    cleaned = cleaned.replace(/\s+/g, ' ').trim();
    return cleaned;
}

/**
 * True for empty, audio-track labels ("English /"), language-only strings,
 * or titles with fewer than 2 letters after cleaning.
 * @param {string|null|undefined} title
 * @returns {boolean}
 */
function isGarbageRatingTitle(title) {
    if (title == null) return true;

    const raw = String(title).trim();
    if (!raw) return true;

    const cleaned = cleanTitleForApi(raw);
    if (!cleaned) return true;

    const letterCount = (cleaned.match(/[A-Za-z]/g) || []).length;
    if (letterCount < 2) return true;

    const parts = cleaned
        .split(/\s*[/|]\s*/)
        .map((part) => part.trim().toLowerCase())
        .filter(Boolean);

    return parts.length > 0 && parts.every((part) => LANGUAGE_NAMES.includes(part));
}

/** @deprecated Use cleanTitleForApi */
function cleanTitleForAPI(title) {
    return cleanTitleForApi(title);
}

/**
 * Fetch rating from OMDb API
 * @param {string} title - Movie/series title
 * @param {string} year - Release year
 * @param {string} type - 'movie' or 'series'
 * @returns {object|null} - Rating data or null
 */
async function fetchFromOMDb(title, year, type = 'movie') {
    if (!OMDB_API_KEY) {
        console.warn('[OMDB] API key not configured');
        // #region agent log
        fetch('http://127.0.0.1:7243/ingest/b43476cc-2f02-4258-8f76-be09fa84d6d1',{
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body:JSON.stringify({sessionId:'debug-session',runId:'pre-fix',hypothesisId:'H3',location:'services/rating-service.js:fetchFromOMDb',message:'OMDB key missing',data:{hasKey:false,title,year,type},timestamp:Date.now()})
        }).catch(()=>{});
        // #endregion
        return null;
    }
    
    try {
        // Clean the title before querying
        const cleanTitle = cleanTitleForApi(title);
        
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
            return null;
        }
        
        const data = await response.json();
        
        if (data.Response === 'False') {
            console.log(`[OMDB] Not found: ${data.Error}`);
            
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
 * @returns {object|null}
 */
async function fetchFromTMDB(title, year, type = 'movie') {
    if (!TMDB_READ_TOKEN && !TMDB_API_KEY) {
        console.warn('[TMDB] API key not configured');
        // #region agent log
        fetch('http://127.0.0.1:7243/ingest/b43476cc-2f02-4258-8f76-be09fa84d6d1',{
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body:JSON.stringify({sessionId:'debug-session',runId:'pre-fix',hypothesisId:'H3',location:'services/rating-service.js:fetchFromTMDB',message:'TMDB key missing',data:{hasReadToken:!!TMDB_READ_TOKEN,hasApiKey:!!TMDB_API_KEY,title,year,type},timestamp:Date.now()})
        }).catch(()=>{});
        // #endregion
        return null;
    }
    
    try {
        // Clean the title before querying
        const cleanTitle = cleanTitleForApi(title);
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
            return null;
        }
        
        const searchData = await searchResponse.json();
        
        if (!searchData.results || searchData.results.length === 0) {
            console.log('[TMDB] No results found');
            return null;
        }
        
        // Get the first (most popular) result
        const firstResult = searchData.results[0];
        const tmdbId = firstResult.id;
        
        console.log(`[TMDB] Found: ${firstResult.title || firstResult.name} (ID: ${tmdbId})`);
        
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
            return null;
        }
        
        const detailData = await detailResponse.json();
        
        // TMDB uses vote_average (0-10), we convert to match IMDB format
        const rating = detailData.vote_average ? detailData.vote_average.toFixed(1) : null;
        
        if (!rating || rating === '0.0') {
            console.log('[TMDB] No rating available');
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
        return null;
    }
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
    
    // #region agent log
    fetch('http://127.0.0.1:7243/ingest/b43476cc-2f02-4258-8f76-be09fa84d6d1',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({sessionId:'debug-session',runId:'pre-fix',hypothesisId:'H4',location:'services/rating-service.js:getRating:start',message:'getRating start',data:{vodId,title,year,type},timestamp:Date.now()})
    }).catch(()=>{});
    // #endregion

    console.log(`[RATING] Getting rating for: ${title} (VOD ID: ${vodId})`);

    const cleanedTitle = cleanTitleForApi(title);
    if (isGarbageRatingTitle(title)) {
        console.warn(`[RATING] Skipping garbage title (not cached): ${title}`);
        return null;
    }
    
    // Step 1: Check cache. Stale N/A from file-list titles (e.g. "English /")
    // must not block a retry when we now have a real cleaned title.
    const cached = ratingCache.get(vodId);
    if (cached && !(cached.rating === 'N/A' && cleanedTitle)) {
        console.log(`[RATING] Returning cached rating: ${cached.rating}`);
        // #region agent log
        fetch('http://127.0.0.1:7243/ingest/b43476cc-2f02-4258-8f76-be09fa84d6d1',{
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body:JSON.stringify({sessionId:'debug-session',runId:'pre-fix',hypothesisId:'H4',location:'services/rating-service.js:getRating:cache',message:'cache hit',data:{vodId,rating:cached.rating,provider:cached.provider},timestamp:Date.now()})
        }).catch(()=>{});
        // #endregion
        return cached;
    }
    
    // Step 2: Try OMDb
    let ratingData = await fetchFromOMDb(title, year, type);
    
    // Step 3: Fallback to TMDB if OMDb failed
    if (!ratingData) {
        console.log('[RATING] OMDb failed, trying TMDB...');
        ratingData = await fetchFromTMDB(title, year, type);
    }
    
    // Step 4: Cache the result (even if null, to avoid repeated API calls)
    if (ratingData) {
        ratingCache.set(vodId, ratingData);
        console.log(`[RATING] Success: ${ratingData.rating} from ${ratingData.provider}`);
    } else if (isGarbageRatingTitle(title) || isGarbageRatingTitle(cleanedTitle)) {
        console.log('[RATING] No rating found for garbage title; not caching N/A');
    } else {
        ratingCache.set(vodId, {
            rating: 'N/A',
            provider: 'none',
            imdbId: null
        });
        console.log('[RATING] No rating found, cached as N/A');
        // #region agent log
        fetch('http://127.0.0.1:7243/ingest/b43476cc-2f02-4258-8f76-be09fa84d6d1',{
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body:JSON.stringify({sessionId:'debug-session',runId:'pre-fix',hypothesisId:'H4',location:'services/rating-service.js:getRating:nar',message:'cached N/A',data:{vodId,title,year},timestamp:Date.now()})
        }).catch(()=>{});
        // #endregion
    }
    
    return ratingData;
}

module.exports = {
    getRating,
    normalizeTitle,
    fetchFromOMDb,
    fetchFromTMDB,
    cleanTitleForApi,
    isGarbageRatingTitle
};

