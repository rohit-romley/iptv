/**
 * Demo / dummy Stalker (Ministra) portal.
 *
 * When DEMO_CATALOG is enabled, apiRequest() returns these envelopes instead
 * of calling the live load.php. Shapes match the real portal:
 *
 *   { js: ... }                          // every action (no /*-secure- wrapper)
 *   handshake                            { js: { token } }
 *   get_profile                          { js: { id, name } }
 *   itv/get_all_channels                 { js: { data: [channel...] } }
 *   itv/get_genres | vod/get_categories  { js: [{ id, title }] }  // bare array
 *   vod/get_ordered_list (catalog)       { js: { data, total_items, max_page_items } }
 *   series file-list                     is_season or (season_number and no url/cmd)
 *   episode list                         id, name, series_number|episode_num|num
 *   movie/episode file                   cmd|url|path|stream_url|link containing http
 *   itv/create_link                      { js: { cmd: "http://...?token=HEX" } }
 *
 * Portal list/channel objects only expose fields the live portal returns.
 * Membership / series bookkeeping stay private and are never serialized.
 */

const SAMPLE_HLS = 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8';
const STREAM_TOKEN = 'deadbeefcafebabe0123456789abcdef';
const AUTH_TOKEN = 'demodemo0123456789abcdefdemodemo';
const MAX_PAGE_ITEMS = 14;

const VOD_LIST_FIELDS = [
    'id',
    'name',
    'added',
    'year',
    'screenshot_uri',
    'logo',
    'description',
    'overview',
    'category_name'
];

const CHANNEL_FIELDS = [
    'id',
    'name',
    'cmd',
    'logo',
    'tv_genre_id',
    'category_name',
    'description'
];

const CATEGORY_FIELDS = ['id', 'title'];

const ITV_GENRES = [
    { id: '1', title: 'News' },
    { id: '2', title: 'Sports' },
    { id: '3', title: 'Entertainment' }
];

const VOD_CATEGORIES = [
    { id: '*', title: 'All' },
    { id: '10', title: 'Movies' },
    { id: '11', title: 'Series' },
    { id: '12', title: 'Action' },
    { id: '13', title: 'Sci-Fi' },
    { id: '14', title: 'Drama' },
    { id: '15', title: 'Comedy' }
];

const POSTER_ACCENTS = [
    '#E50914', '#3B82F6', '#8B5CF6', '#F59E0B',
    '#10B981', '#EC4899', '#06B6D4', '#F97316'
];

function screenshotUri(slug) {
    return `/screenshots/demo/${slug}.jpg`;
}

function logoUri(slug) {
    return `/logos/demo/${slug}.png`;
}

function pick(obj, fields) {
    const out = {};
    for (const field of fields) {
        if (obj[field] !== undefined) {
            out[field] = obj[field];
        }
    }
    return out;
}

function titleFromSlug(slug) {
    return String(slug || '')
        .replace(/\.(jpg|jpeg|png|svg|webp)$/i, '')
        .split(/[-_/]+/)
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ') || 'Demo';
}

function escapeXml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function accentForKey(key) {
    const text = String(key || '');
    let hash = 0;
    for (let i = 0; i < text.length; i += 1) {
        hash = ((hash << 5) - hash) + text.charCodeAt(i);
        hash |= 0;
    }
    return POSTER_ACCENTS[Math.abs(hash) % POSTER_ACCENTS.length];
}

/**
 * SVG poster for portal-relative screenshot_uri / logo paths.
 * Served by /api/image in demo mode so the frontend proxy does not need STB_HOSTNAME.
 */
function renderDemoImage(imageUrl, options = {}) {
    const raw = String(imageUrl || '');
    const slugMatch = raw.match(/\/(?:screenshots|logos)\/demo\/([^/?#]+)/i);
    const slug = slugMatch ? slugMatch[1] : raw.split('/').pop() || 'demo';
    const title = titleFromSlug(slug);
    const isLogo = /\/logos\//i.test(raw);
    const width = isLogo ? 320 : 400;
    const height = isLogo ? 180 : 600;
    const accent = accentForKey(slug);
    const safe = escapeXml(title);

    const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#141414"/>
      <stop offset="55%" stop-color="#1f1f1f"/>
      <stop offset="100%" stop-color="${accent}"/>
    </linearGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#bg)"/>
  <rect x="18" y="18" width="${width - 36}" height="${height - 36}" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="2"/>
  <text x="50%" y="${isLogo ? '54%' : '46%'}" text-anchor="middle" fill="#ffffff" font-family="Georgia, Times, serif" font-size="${isLogo ? 22 : 28}" font-weight="700">${safe}</text>
  <text x="50%" y="${isLogo ? '72%' : '58%'}" text-anchor="middle" fill="rgba(255,255,255,0.7)" font-family="Helvetica, Arial, sans-serif" font-size="14">DEMO</text>
</svg>`;

    return {
        contentType: 'image/svg+xml; charset=utf-8',
        body: svg,
        title
    };
}

function isDemoImagePath(imageUrl) {
    const raw = String(imageUrl || '');
    return /\/(?:screenshots|logos)\/demo\//i.test(raw) || raw.startsWith('/screenshots/') || raw.startsWith('/logos/');
}

const CHANNELS = [
    {
        id: '101',
        name: 'World News',
        cmd: 'ffmpeg http://localhost/ch/101',
        logo: logoUri('world-news'),
        tv_genre_id: '1',
        category_name: 'News',
        description: 'International headlines and rolling news.'
    },
    {
        id: '102',
        name: 'City 24',
        cmd: 'ffmpeg http://localhost/ch/102',
        logo: logoUri('city-24'),
        tv_genre_id: '1',
        category_name: 'News',
        description: 'Local city desk and weather.'
    },
    {
        id: '103',
        name: 'Sports Grid',
        cmd: 'ffmpeg http://localhost/ch/103',
        logo: logoUri('sports-grid'),
        tv_genre_id: '2',
        category_name: 'Sports',
        description: 'Scores, highlights, and live desks.'
    },
    {
        id: '104',
        name: 'Match Night',
        cmd: 'ffmpeg http://localhost/ch/104',
        logo: logoUri('match-night'),
        tv_genre_id: '2',
        category_name: 'Sports',
        description: 'Prime-time match coverage.'
    },
    {
        id: '105',
        name: 'Lounge TV',
        cmd: 'ffmpeg http://localhost/ch/105',
        logo: logoUri('lounge-tv'),
        tv_genre_id: '3',
        category_name: 'Entertainment',
        description: 'Talk, music, and late-night clips.'
    },
    {
        id: '106',
        name: 'Cinema Preview',
        cmd: 'ffmpeg http://localhost/ch/106',
        logo: logoUri('cinema-preview'),
        tv_genre_id: '3',
        category_name: 'Entertainment',
        description: 'Trailers and studio features.'
    }
];

/**
 * Internal catalog. `_categoryIds` and `_kind` are never copied onto portal objects.
 */
const VOD_ITEMS = [
    movie('1001', 'Nebula Nights', '2023', ['10', '13'], 'A cartographer maps a city that only appears after midnight.', '8.4', 'Sci-Fi'),
    movie('1002', 'Harbor Lights', '2021', ['10', '14'], 'Two ferry captains keep a coastal town running through a winter strike.', '7.6', 'Drama'),
    movie('1003', 'Iron Circuit', '2024', ['10', '12'], 'A retired mechanic is forced back onto an illegal street-racing grid.', '7.9', 'Action'),
    movie('1004', 'Paper Lanterns', '2019', ['10', '14'], 'A letter press shop becomes the last archive of a disappearing neighborhood.', '8.1', 'Drama'),
    movie('1005', 'Midnight Expressway', '2022', ['10', '12'], 'One overnight drive across three states, and one package that cannot be opened.', '7.3', 'Action'),
    movie('1006', 'Glass Orchard', '2020', ['10', '15'], 'A failing greenhouse stages a harvest festival for a town that forgot how to celebrate.', '7.1', 'Comedy'),
    movie('1007', 'Quiet Comet', '2024', ['10', '13'], 'An astronomer and a radio operator track a signal that answers in music.', '8.6', 'Sci-Fi'),
    movie('1008', 'Last Ticket Home', '2018', ['10', '14'], 'A night clerk at a rural station holds the last train for a stranger.', '7.8', 'Drama'),
    movie('1009', 'Copper Crown', '2023', ['10', '12'], 'A jewel thief and a museum guard share one hour before sunrise.', '7.4', 'Action'),
    movie('1010', 'Summer Static', '2022', ['10', '15'], 'A pirate radio booth on a pier starts taking requests from twenty years ago.', '7.2', 'Comedy'),
    movie('1011', 'Redshift Hotel', '2021', ['10', '13'], 'Guests check into a desert motel that sits one minute ahead of Earth.', '8.0', 'Sci-Fi'),
    movie('1012', 'The Soft Alarm', '2020', ['10', '14'], 'A locksmith is hired to open a door that should not exist.', '7.5', 'Drama'),
    series('2001', 'Signal Lost', '2022', ['11', '13'], 'A coastal radio station keeps broadcasting after the mainland goes silent.', '8.7', 'Sci-Fi', [
        season('2101', 1, 'Season 1', [
            episode('3101', 1, 'The Opening Signal'),
            episode('3102', 2, 'Static on the Water'),
            episode('3103', 3, 'Call Signs'),
            episode('3104', 4, 'The Empty Frequency')
        ]),
        season('2102', 2, 'Season 2', [
            episode('3105', 1, 'Relay'),
            episode('3106', 2, 'Night Watch'),
            episode('3107', 3, 'Landfall')
        ])
    ]),
    series('2002', 'The Long Pier', '2021', ['11', '14'], 'Dock workers, a missing barge, and a town that pretends not to notice.', '8.2', 'Drama', [
        season('2201', 1, 'Season 1', [
            episode('3201', 1, 'Low Tide'),
            episode('3202', 2, 'Freight'),
            episode('3203', 3, 'The Witness')
        ]),
        season('2202', 2, 'Season 2', [
            episode('3204', 1, 'Insurance'),
            episode('3205', 2, 'Foghorn'),
            episode('3206', 3, 'The Manifest')
        ])
    ]),
    series('2003', 'Kitchen Diplomacy', '2023', ['11', '15'], 'Rival food-stall families share one alley and one health inspector.', '7.7', 'Comedy', [
        season('2301', 1, 'Season 1', [
            episode('3301', 1, 'Shared Outlet'),
            episode('3302', 2, 'The Health Inspector'),
            episode('3303', 3, 'Recipe War'),
            episode('3304', 4, 'Closing Time')
        ])
    ])
];

function movie(id, name, year, categoryIds, description, rating, genre) {
    const slug = slugify(name);
    return {
        id,
        name,
        year,
        added: `${year}-06-15 12:00:00`,
        screenshot_uri: screenshotUri(slug),
        logo: screenshotUri(slug),
        description,
        overview: description,
        category_name: categoryTitleFor(categoryIds),
        _categoryIds: categoryIds,
        _kind: 'movie',
        _rating: rating,
        _genre: genre
    };
}

function series(id, name, year, categoryIds, description, rating, genre, seasons) {
    const item = movie(id, name, year, categoryIds, description, rating, genre);
    item._kind = 'series';
    item._seasons = seasons;
    return item;
}

function season(id, seasonNumber, name, episodes) {
    return {
        id,
        season_number: seasonNumber,
        name,
        episodes
    };
}

function episode(id, number, name) {
    return { id, number, name };
}

function slugify(name) {
    return String(name)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
}

function categoryTitleFor(categoryIds) {
    const preferred = (categoryIds || []).find((id) => id !== '10' && id !== '*') || categoryIds[0];
    const match = VOD_CATEGORIES.find((cat) => cat.id === preferred);
    return match ? match.title : 'Movies';
}

function findVodItem(id) {
    return VOD_ITEMS.find((item) => String(item.id) === String(id)) || null;
}

function findSeason(seriesItem, seasonId) {
    if (!seriesItem || !seriesItem._seasons) return null;
    return seriesItem._seasons.find((seasonItem) => String(seasonItem.id) === String(seasonId)) || null;
}

function findEpisode(seasonItem, episodeId) {
    if (!seasonItem || !seasonItem.episodes) return null;
    return seasonItem.episodes.find((ep) => String(ep.id) === String(episodeId)) || null;
}

function toPortalVodItem(item) {
    return pick(item, VOD_LIST_FIELDS);
}

function toPortalChannel(channel) {
    return pick(channel, CHANNEL_FIELDS);
}

function toPortalCategory(category) {
    return pick(category, CATEGORY_FIELDS);
}

function matchesCategory(item, categoryId) {
    if (!categoryId || categoryId === '*') return true;
    return (item._categoryIds || []).map(String).includes(String(categoryId));
}

function matchesSearch(item, searchQuery) {
    if (!searchQuery) return true;
    const q = String(searchQuery).toLowerCase().trim();
    if (!q) return true;
    const haystack = [item.name, item.description, item.overview, item.category_name]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
    return haystack.includes(q);
}

function paginate(items, page, pageSize = MAX_PAGE_ITEMS) {
    const currentPage = Math.max(1, parseInt(page, 10) || 1);
    const start = (currentPage - 1) * pageSize;
    return {
        pageItems: items.slice(start, start + pageSize),
        totalItems: items.length,
        currentPage
    };
}

function fileEntry() {
    return { cmd: SAMPLE_HLS };
}

function seasonPortalEntry(seriesItem, seasonItem) {
    return {
        id: seasonItem.id,
        video_id: seriesItem.id,
        name: seasonItem.name,
        season_name: seasonItem.name,
        season_number: seasonItem.season_number,
        season_series: seasonItem.episodes.length,
        is_season: true
    };
}

function episodePortalEntry(episodeItem) {
    return {
        id: episodeItem.id,
        name: episodeItem.name,
        series_number: episodeItem.number
    };
}

function handleHandshake() {
    return { js: { token: AUTH_TOKEN } };
}

function handleGetProfile() {
    return { js: { id: 1, name: 'demo_profile' } };
}

function handleGetAllChannels() {
    return { js: { data: CHANNELS.map(toPortalChannel) } };
}

function handleGetGenres() {
    return { js: ITV_GENRES.map(toPortalCategory) };
}

function handleGetCategories() {
    return { js: VOD_CATEGORIES.map(toPortalCategory) };
}

function handleCreateLink() {
    return { js: { cmd: `${SAMPLE_HLS}?token=${STREAM_TOKEN}` } };
}

function handleOrderedList(params) {
    const movieId = params.movie_id;
    const seasonId = params.season_id;
    const episodeId = params.episode_id;
    const page = params.p || '1';

    if (movieId !== undefined && movieId !== null && movieId !== '') {
        if (seasonId !== undefined && seasonId !== null && String(seasonId) !== '') {
            return handleFileList(movieId, seasonId, episodeId);
        }

        const item = findVodItem(movieId);
        const data = item ? [toPortalVodItem(item)] : [];
        return {
            js: {
                data,
                total_items: data.length,
                max_page_items: MAX_PAGE_ITEMS
            }
        };
    }

    const filtered = VOD_ITEMS
        .filter((item) => matchesCategory(item, params.category))
        .filter((item) => matchesSearch(item, params.search))
        .sort((a, b) => String(b.added).localeCompare(String(a.added)));

    const { pageItems, totalItems } = paginate(filtered, page);
    return {
        js: {
            data: pageItems.map(toPortalVodItem),
            total_items: totalItems,
            max_page_items: MAX_PAGE_ITEMS
        }
    };
}

function handleFileList(movieId, seasonId, episodeId) {
    const item = findVodItem(movieId);
    if (!item) {
        return { js: { data: [], total_items: 0, max_page_items: MAX_PAGE_ITEMS } };
    }

    const seasonKey = String(seasonId);
    const episodeKey = episodeId === undefined || episodeId === null ? '' : String(episodeId);

    if (item._kind === 'series') {
        if (seasonKey === '0') {
            const data = item._seasons.map((seasonItem) => seasonPortalEntry(item, seasonItem));
            return { js: { data, total_items: data.length, max_page_items: MAX_PAGE_ITEMS } };
        }

        const seasonItem = findSeason(item, seasonKey);
        if (!seasonItem) {
            return { js: { data: [], total_items: 0, max_page_items: MAX_PAGE_ITEMS } };
        }

        if (episodeKey && episodeKey !== '0') {
            const episodeItem = findEpisode(seasonItem, episodeKey);
            const data = episodeItem ? [{ id: episodeItem.id, cmd: SAMPLE_HLS }] : [];
            return { js: { data, total_items: data.length, max_page_items: MAX_PAGE_ITEMS } };
        }

        const data = seasonItem.episodes.map(episodePortalEntry);
        return { js: { data, total_items: data.length, max_page_items: MAX_PAGE_ITEMS } };
    }

    return {
        js: {
            data: [fileEntry()],
            total_items: 1,
            max_page_items: MAX_PAGE_ITEMS
        }
    };
}

/**
 * Handle a Stalker load.php query (type + action + optional catalog args).
 * Always returns a pure JSON { js: ... } envelope.
 */
function handleLoadPhp(params = {}) {
    const type = String(params.type || '');
    const action = String(params.action || '');

    if (type === 'stb' && action === 'handshake') {
        return handleHandshake();
    }
    if (type === 'stb' && action === 'get_profile') {
        return handleGetProfile();
    }
    if (type === 'itv' && action === 'get_all_channels') {
        return handleGetAllChannels();
    }
    if (type === 'itv' && action === 'get_genres') {
        return handleGetGenres();
    }
    if (type === 'vod' && action === 'get_categories') {
        return handleGetCategories();
    }
    if (type === 'itv' && action === 'create_link') {
        return handleCreateLink();
    }
    if (type === 'vod' && action === 'get_ordered_list') {
        return handleOrderedList(params);
    }

    return { js: {} };
}

function isDemoCatalogEnabled() {
    const value = String(process.env.DEMO_CATALOG || '').trim().toLowerCase();
    return value === '1' || value === 'true' || value === 'yes' || value === 'on';
}

function getDemoRating(vodId) {
    const item = findVodItem(vodId);
    if (!item) return null;
    return {
        rating: item._rating || '7.5',
        provider: 'demo',
        votes: '12,480',
        genre: item._genre || item.category_name || '',
        plot: item.description || ''
    };
}

function getAllowedVodListFields() {
    return [...VOD_LIST_FIELDS];
}

function getAllowedChannelFields() {
    return [...CHANNEL_FIELDS];
}

function getSampleStreamUrl() {
    return SAMPLE_HLS;
}

function getStreamToken() {
    return STREAM_TOKEN;
}

module.exports = {
    SAMPLE_HLS,
    STREAM_TOKEN,
    AUTH_TOKEN,
    MAX_PAGE_ITEMS,
    VOD_LIST_FIELDS,
    CHANNEL_FIELDS,
    CATEGORY_FIELDS,
    isDemoCatalogEnabled,
    handleLoadPhp,
    renderDemoImage,
    isDemoImagePath,
    getDemoRating,
    findVodItem,
    getAllowedVodListFields,
    getAllowedChannelFields,
    getSampleStreamUrl,
    getStreamToken,
    toPortalVodItem,
    toPortalChannel
};
