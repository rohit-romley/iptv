/**
 * Frontend Rating Service
 * 
 * Client-side API for fetching IMDB ratings
 */

import { isCamCategory, isCamVodItem } from '../utils/catalog-filters.js';

/** B6: in-flight rating requests keyed by VOD id (lazy path fires per card). */
const inflightRatingRequests = new Map();

/**
 * Fetch rating for a VOD item
 * @param {string} vodId - VOD content ID
 * @param {{ title?: string, year?: string|number, category?: string, category_name?: string, category_title?: string, item?: object, categories?: object[] }} [meta={}]
 * @returns {Promise<object|null>} - Rating data or null
 */
async function fetchRating(vodId, meta = {}) {
    if (!vodId) {
        return null;
    }

    let categoryTitle = meta.category || meta.category_name || meta.category_title || '';
    const categories = meta.categories || [];
    if (!categoryTitle && meta.item && meta.item.category_id != null) {
      const match = categories.find((c) => String(c.id) === String(meta.item.category_id));
      if (match && match.title) categoryTitle = match.title;
    }
    if (isCamCategory(categoryTitle) || isCamVodItem(meta.item || meta, categories)) {
        return null;
    }

    const key = String(vodId);
    const pending = inflightRatingRequests.get(key);
    if (pending) {
        return pending;
    }
    const task = fetchRatingUncached(vodId, meta, categoryTitle).finally(() => {
        if (inflightRatingRequests.get(key) === task) {
            inflightRatingRequests.delete(key);
        }
    });
    inflightRatingRequests.set(key, task);
    return task;
}

async function fetchRatingUncached(vodId, meta = {}, categoryTitle = '') {
    try {
        const params = new URLSearchParams();
        if (meta.title) params.set('title', meta.title);
        if (meta.year) params.set('year', String(meta.year));
        if (categoryTitle) params.set('category', categoryTitle);
        const query = params.toString();
        const response = await fetch(`/api/vod/${vodId}/rating${query ? `?${query}` : ''}`);
        
        // 404 is expected for items without ratings - don't log as error
        if (response.status === 404) {
            return null;
        }
        
        if (!response.ok) {
            // Only log non-404 errors
            console.warn(`[Rating Service] HTTP error: ${response.status}`);
            return null;
        }
        
        const data = await response.json();

        // Check if rating is valid
        if (!data || data.rating === 'N/A' || data.error) {
            return null;
        }
        
        return data;
        
    } catch (err) {
        // Network errors are expected in some cases - only log if it's not a network issue
        if (err.name !== 'TypeError' || !err.message.includes('Failed to fetch')) {
            console.warn('[Rating Service] Fetch error:', err.message);
        }
        return null;
    }
}

/**
 * Format rating for display
 * @param {object} ratingData - Rating data from API
 * @returns {string} - Formatted rating text
 */
function formatRating(ratingData) {
    if (!ratingData || !ratingData.rating || ratingData.rating === 'N/A') {
        return 'N/A';
    }
    
    return ratingData.rating;
}

/**
 * Get provider badge text
 * @param {string} provider - Provider name ('omdb' or 'tmdb')
 * @returns {string} - Provider display name
 */
function getProviderBadge(provider) {
    if (provider === 'omdb') {
        return 'IMDB';
    } else if (provider === 'tmdb') {
        return 'TMDB';
    }
    return '';
}

/**
 * Batch-read cached ratings for a painted list. Cache hits only — no OMDb/TMDB.
 * @param {Array<string|number>} ids
 * @returns {Promise<Record<string, { rating: string, provider?: string|null }>>}
 */
async function lookupRatings(ids) {
    const unique = [];
    const seen = new Set();
    for (const id of ids || []) {
        if (id == null || id === '') continue;
        const sid = String(id);
        if (seen.has(sid)) continue;
        seen.add(sid);
        unique.push(sid);
    }
    if (unique.length === 0) {
        return {};
    }

    const CHUNK = 250;
    const ratings = {};
    try {
        for (let i = 0; i < unique.length; i += CHUNK) {
            const chunk = unique.slice(i, i + CHUNK);
            const response = await fetch('/api/vod/ratings/lookup', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ids: chunk })
            });
            if (!response.ok) continue;
            const data = await response.json();
            if (data && data.ratings && typeof data.ratings === 'object') {
                Object.assign(ratings, data.ratings);
            }
        }
        return ratings;
    } catch (err) {
        if (err.name !== 'TypeError' || !err.message.includes('Failed to fetch')) {
            console.warn('[Rating Service] Lookup error:', err.message);
        }
        return ratings;
    }
}

/**
 * Copy cache-hit ratings onto tile objects (does not mutate inputs).
 * @param {Array<object>} items
 * @param {Record<string, { rating: string, provider?: string|null }>} ratings
 * @returns {Array<object>}
 */
function attachLookupToItems(items, ratings) {
    const map = ratings && typeof ratings === 'object' ? ratings : {};
    return (items || []).map((item) => {
        if (!item || item.id == null) return item;
        const hit = map[String(item.id)];
        if (!hit || !hit.rating || hit.rating === 'N/A' || hit.rating === '--') {
            return item;
        }
        return {
            ...item,
            rating: String(hit.rating),
            ratingProvider: hit.provider || null
        };
    });
}

export const ratingService = {
    fetchRating,
    lookupRatings,
    attachLookupToItems,
    formatRating,
    getProviderBadge
};

