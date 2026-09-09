/**
 * Frontend Rating Service
 * 
 * Client-side API for fetching IMDB ratings
 */

/**
 * Fetch rating for a VOD item
 * @param {string} vodId - VOD content ID
 * @param {{ title?: string, year?: string|number }} [meta={}]
 * @returns {Promise<object|null>} - Rating data or null
 */
async function fetchRating(vodId, meta = {}) {
    if (!vodId) {
        return null;
    }
    
    try {
        const params = new URLSearchParams();
        if (meta.title) params.set('title', meta.title);
        if (meta.year) params.set('year', String(meta.year));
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

export const ratingService = {
    fetchRating,
    formatRating,
    getProviderBadge
};

