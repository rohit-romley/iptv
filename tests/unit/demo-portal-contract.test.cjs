const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const demoPortal = require('../../services/demo-portal');

const FRONTEND_VOD_FIELDS = [
    'id',
    'name',
    'screenshot_uri',
    'logo',
    'description',
    'overview',
    'year',
    'category_name',
    'added'
];

const FRONTEND_CHANNEL_FIELDS = [
    'id',
    'name',
    'cmd',
    'logo',
    'tv_genre_id',
    'category_name',
    'description'
];

const FORBIDDEN_PORTAL_LIST_FIELDS = ['poster', 'is_series', '_kind', '_categoryIds', '_seasons', '_rating'];

function assertOnlyAllowedKeys(obj, allowed, label) {
    const extra = Object.keys(obj).filter((key) => !allowed.includes(key));
    assert.deepEqual(extra, [], `${label} has non-portal fields: ${extra.join(', ')}`);
}

function assertNoForbidden(obj, label) {
    for (const field of FORBIDDEN_PORTAL_LIST_FIELDS) {
        assert.equal(Object.prototype.hasOwnProperty.call(obj, field), false, `${label} must not include ${field}`);
    }
}

test('handshake and profile envelopes match live portal', () => {
    const handshake = demoPortal.handleLoadPhp({ type: 'stb', action: 'handshake' });
    assert.equal(handshake.js.token, demoPortal.AUTH_TOKEN);

    const profile = demoPortal.handleLoadPhp({ type: 'stb', action: 'get_profile' });
    assert.equal(typeof profile.js.id, 'number');
    assert.equal(typeof profile.js.name, 'string');
});

test('get_all_channels returns js.data with portal channel fields and at least one cmd', () => {
    const result = demoPortal.handleLoadPhp({ type: 'itv', action: 'get_all_channels' });
    assert.ok(Array.isArray(result.js.data));
    assert.ok(result.js.data.length >= 1);

    for (const channel of result.js.data) {
        assertOnlyAllowedKeys(channel, demoPortal.CHANNEL_FIELDS, `channel ${channel.id}`);
        assertNoForbidden(channel, `channel ${channel.id}`);
        assert.ok(channel.id);
        assert.ok(channel.name);
        assert.ok(String(channel.cmd).length > 0);
        for (const field of FRONTEND_CHANNEL_FIELDS) {
            assert.ok(field in channel || field === 'category_name' || field === 'description');
        }
    }

    assert.ok(result.js.data.some((channel) => channel.cmd));
});

test('get_genres and get_categories return a bare js array of {id,title}', () => {
    const genres = demoPortal.handleLoadPhp({ type: 'itv', action: 'get_genres' });
    const categories = demoPortal.handleLoadPhp({ type: 'vod', action: 'get_categories' });

    assert.equal(Array.isArray(genres.js), true);
    assert.equal(Array.isArray(categories.js), true);
    assert.equal(genres.js.data, undefined);
    assert.equal(categories.js.data, undefined);

    for (const category of [...genres.js, ...categories.js]) {
        assertOnlyAllowedKeys(category, demoPortal.CATEGORY_FIELDS, `category ${category.id}`);
        assert.ok(category.id);
        assert.ok(category.title);
    }
});

test('catalog get_ordered_list uses portal VOD fields only (no poster / is_series)', () => {
    const result = demoPortal.handleLoadPhp({
        type: 'vod',
        action: 'get_ordered_list',
        category: '*',
        p: '1'
    });

    assert.ok(Array.isArray(result.js.data));
    assert.ok(result.js.data.length >= 1);
    assert.equal(typeof result.js.total_items, 'number');
    assert.equal(result.js.max_page_items, demoPortal.MAX_PAGE_ITEMS);

    for (const item of result.js.data) {
        assertOnlyAllowedKeys(item, demoPortal.VOD_LIST_FIELDS, `vod ${item.id}`);
        assertNoForbidden(item, `vod ${item.id}`);
        for (const field of FRONTEND_VOD_FIELDS) {
            assert.ok(item[field] !== undefined && item[field] !== '', `vod ${item.id} missing ${field}`);
        }
        assert.match(item.screenshot_uri, /^\/screenshots\/demo\//);
        assert.match(item.logo, /^\/(screenshots|logos)\/demo\//);
    }
});

test('get_ordered_list search and category filters stay on portal fields', () => {
    const search = demoPortal.handleLoadPhp({
        type: 'vod',
        action: 'get_ordered_list',
        category: '*',
        search: 'nebula',
        p: '1'
    });
    assert.ok(search.js.data.some((item) => /nebula/i.test(item.name)));
    assert.ok(search.js.data.every((item) => !('is_series' in item)));

    const action = demoPortal.handleLoadPhp({
        type: 'vod',
        action: 'get_ordered_list',
        category: '12',
        p: '1'
    });
    assert.ok(action.js.data.length >= 1);
    assert.ok(action.js.data.every((item) => item.category_name));
});

test('series file-list uses is_season / season_number and has no url or cmd', () => {
    const result = demoPortal.handleLoadPhp({
        type: 'vod',
        action: 'get_ordered_list',
        movie_id: '2001',
        season_id: '0',
        episode_id: '0',
        p: '1'
    });

    assert.ok(result.js.data.length >= 2);
    for (const season of result.js.data) {
        const hasSeasonFlag = season.is_season || (season.season_number !== undefined && !season.url && !season.cmd);
        assert.equal(hasSeasonFlag, true);
        assert.equal(season.url, undefined);
        assert.equal(season.cmd, undefined);
        assert.ok(season.id);
        assert.ok(season.name);
    }
});

test('episode list uses id, name, and series_number', () => {
    const result = demoPortal.handleLoadPhp({
        type: 'vod',
        action: 'get_ordered_list',
        movie_id: '2001',
        season_id: '2101',
        episode_id: '0',
        p: '1'
    });

    assert.ok(result.js.data.length >= 2);
    for (const episode of result.js.data) {
        assert.ok(episode.id);
        assert.ok(episode.name);
        assert.equal(typeof episode.series_number, 'number');
        assert.equal(episode.cmd, undefined);
    }
});

test('movie and episode file entries expose an http stream field', () => {
    const movie = demoPortal.handleLoadPhp({
        type: 'vod',
        action: 'get_ordered_list',
        movie_id: '1001',
        season_id: '0',
        episode_id: '0',
        p: '1'
    });
    const movieFile = movie.js.data[0];
    assert.equal(movieFile.is_season, undefined);
    assert.equal(movieFile.is_episode, undefined);
    assert.match(movieFile.cmd, /^https?:\/\//);

    const episode = demoPortal.handleLoadPhp({
        type: 'vod',
        action: 'get_ordered_list',
        movie_id: '2001',
        season_id: '2101',
        episode_id: '3101',
        p: '1'
    });
    const episodeFile = episode.js.data[0];
    assert.equal(episodeFile.is_season, undefined);
    assert.equal(episodeFile.is_episode, undefined);
    assert.match(episodeFile.cmd, /^https?:\/\//);
});

test('itv/create_link returns http cmd with hex token', () => {
    const result = demoPortal.handleLoadPhp({
        type: 'itv',
        action: 'create_link',
        cmd: 'ffmpeg http://localhost/ch/101'
    });

    assert.match(result.js.cmd, /^https?:\/\//);
    const token = result.js.cmd.match(/[?&]token=([0-9a-fA-F]+)/);
    assert.ok(token, 'create_link cmd must include a hex token');
    assert.equal(token[1], demoPortal.STREAM_TOKEN);
});

test('frontend VOD field reads are covered by demo portal items', () => {
    const mainJs = fs.readFileSync(path.resolve(__dirname, '../../src/main.js'), 'utf8');
    for (const field of ['screenshot_uri', 'description', 'overview', 'category_name', 'year', 'name']) {
        assert.ok(mainJs.includes(field), `src/main.js should read ${field}`);
    }

    const item = demoPortal.handleLoadPhp({
        type: 'vod',
        action: 'get_ordered_list',
        category: '*',
        p: '1'
    }).js.data[0];

    assert.ok(item.screenshot_uri || item.logo);
    assert.ok(item.description || item.overview);
    assert.ok(item.name);
});
