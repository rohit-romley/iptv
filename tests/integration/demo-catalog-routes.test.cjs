const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const previousDemo = process.env.DEMO_CATALOG;
process.env.DEMO_CATALOG = '1';

const { startServer } = require('../../server.js');
const demoPortal = require('../../services/demo-portal');

test.after(() => {
    if (previousDemo === undefined) {
        delete process.env.DEMO_CATALOG;
    } else {
        process.env.DEMO_CATALOG = previousDemo;
    }
});

function request(port, method, path) {
    return new Promise((resolve, reject) => {
        const req = http.request({
            host: '127.0.0.1',
            port,
            method,
            path
        }, (res) => {
            const chunks = [];
            res.on('data', (chunk) => chunks.push(chunk));
            res.on('end', () => {
                resolve({
                    status: res.statusCode,
                    headers: res.headers,
                    body: Buffer.concat(chunks).toString('utf8')
                });
            });
        });
        req.on('error', reject);
        req.end();
    });
}

function startTestServer() {
    return new Promise((resolve, reject) => {
        const server = startServer(0, (err, listeningServer) => {
            if (err) {
                reject(err);
                return;
            }
            resolve(listeningServer);
        });
        server.on('error', reject);
    });
}

function json(response) {
    return JSON.parse(response.body);
}

test('demo /api/channels and /api/vod/categories return populated portal-shaped data', async (t) => {
    const server = await startTestServer();
    t.after(() => server.close());

    const port = server.address().port;

    const channelsResponse = await request(port, 'GET', '/api/channels?page=1&limit=50');
    assert.equal(channelsResponse.status, 200);
    const channelsBody = json(channelsResponse);
    assert.ok(Array.isArray(channelsBody.channels));
    assert.ok(channelsBody.channels.length >= 1);
    assert.ok(Array.isArray(channelsBody.categories));
    assert.ok(channelsBody.categories.length >= 1);
    assert.ok(channelsBody.channels.every((channel) => !('poster' in channel)));
    assert.ok(channelsBody.channels[0].cmd);
    assert.ok(channelsBody.pagination.total_items >= channelsBody.channels.length);

    const categoriesResponse = await request(port, 'GET', '/api/vod/categories');
    assert.equal(categoriesResponse.status, 200);
    const categoriesBody = json(categoriesResponse);
    assert.ok(Array.isArray(categoriesBody.categories));
    assert.ok(categoriesBody.categories.some((category) => category.id === '10' && category.title === 'Movies'));
    assert.ok(categoriesBody.categories.some((category) => category.id === '11' && category.title === 'Series'));
});

test('demo VOD list, movie rating, series seasons/episodes, and search stay populated', async (t) => {
    const server = await startTestServer();
    t.after(() => server.close());

    const port = server.address().port;

    const listResponse = await request(port, 'GET', '/api/vod/10?page=1');
    assert.equal(listResponse.status, 200);
    const listBody = json(listResponse);
    assert.ok(Array.isArray(listBody.movies));
    assert.ok(listBody.movies.length >= 1);
    assert.ok(listBody.total_items >= listBody.movies.length);
    assert.ok(listBody.max_page_items);
    assert.ok(listBody.movies.every((movie) => !('is_series' in movie)));
    assert.ok(listBody.movies.every((movie) => !('poster' in movie)));
    assert.ok(listBody.movies[0].screenshot_uri);
    assert.ok(listBody.movies[0].name);

    const detectResponse = await request(port, 'GET', '/api/vod/10?page=1&detect_series=true');
    const detectBody = json(detectResponse);
    assert.ok(detectBody.movies.every((movie) => typeof movie.is_series === 'boolean'));
    assert.ok(detectBody.movies.every((movie) => movie.is_series === false));

    const seriesList = await request(port, 'GET', '/api/vod/11?page=1&detect_series=true');
    const seriesListBody = json(seriesList);
    assert.ok(seriesListBody.movies.some((movie) => movie.is_series === true));

    const movieSeasons = await request(port, 'GET', '/api/vod/1001/seasons');
    assert.equal(movieSeasons.status, 400);
    assert.match(json(movieSeasons).error, /not a series/i);

    const seasonsResponse = await request(port, 'GET', '/api/vod/2001/seasons');
    assert.equal(seasonsResponse.status, 200);
    const seasonsBody = json(seasonsResponse);
    assert.ok(seasonsBody.seasons.length >= 2);
    assert.equal(seasonsBody.seasons[0].is_season, true);
    assert.ok(seasonsBody.seasons[0].name);
    assert.ok(seasonsBody.seasons[0].episode_count >= 1);

    const seasonId = seasonsBody.seasons[0].id;
    const episodesResponse = await request(port, 'GET', `/api/vod/2001/seasons/${seasonId}/episodes`);
    assert.equal(episodesResponse.status, 200);
    const episodesBody = json(episodesResponse);
    assert.ok(episodesBody.episodes.length >= 2);
    assert.ok(episodesBody.episodes[0].id);
    assert.ok(episodesBody.episodes[0].name);
    assert.equal(episodesBody.episodes[0].is_episode, true);

    const ratingResponse = await request(port, 'GET', '/api/vod/1001/rating');
    assert.equal(ratingResponse.status, 200);
    const ratingBody = json(ratingResponse);
    assert.ok(ratingBody.rating);
    assert.notEqual(ratingBody.rating, 'N/A');

    const searchResponse = await request(port, 'GET', '/api/search?q=nebula&type=all');
    assert.equal(searchResponse.status, 200);
    const searchBody = json(searchResponse);
    assert.ok(searchBody.vod.some((item) => /nebula/i.test(item.name)));
    assert.ok(searchBody.total >= 1);
});

test('demo image proxy serves placeholder art for portal-relative screenshot_uri', async (t) => {
    const server = await startTestServer();
    t.after(() => server.close());

    const port = server.address().port;
    const listBody = json(await request(port, 'GET', '/api/vod/13?page=1'));
    const screenshot = listBody.movies[0].screenshot_uri;
    const imageResponse = await request(port, 'GET', `/api/image?url=${encodeURIComponent(screenshot)}`);

    assert.equal(imageResponse.status, 200);
    assert.match(imageResponse.headers['content-type'], /image\/svg\+xml/);
    assert.match(imageResponse.body, /<svg/);
});

test('demo movie seasons endpoint stays a movie (not a series) so Play uses file-list', async (t) => {
    const server = await startTestServer();
    t.after(() => server.close());

    const port = server.address().port;
    const movieSeasons = json(await request(port, 'GET', '/api/vod/1001/seasons'));
    assert.match(movieSeasons.error || '', /not a series/i);

    const fileList = demoPortal.handleLoadPhp({
        type: 'vod',
        action: 'get_ordered_list',
        movie_id: '1001',
        season_id: '0',
        episode_id: '0'
    });
    assert.match(fileList.js.data[0].cmd, /^https?:\/\//);
});
