import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { landingMode, joinPathFor, prefersJoinFirst, roundFrom, roundPath, watchPathFor } from '../../js/ui/landing.js';

test('direct links skip the landing view; a bare visit shows it', () => {
    assert.equal(landingMode('?host'), 'host');
    assert.equal(landingMode('?host&x=1'), 'host');
    assert.equal(landingMode('?solo'), 'solo');
    assert.equal(landingMode(''), 'landing');
    assert.equal(landingMode('?room=ABCD'), 'landing');
});

test('join builds a controller link only from a valid room code', () => {
    assert.equal(joinPathFor(' abcd '), 'controller.html?room=ABCD');
    assert.equal(joinPathFor('AB'), null);
    assert.equal(joinPathFor('<scr'), null);
});

test('touch-first devices see Join first', () => {
    assert.equal(prefersJoinFirst(query => ({ matches: query === '(pointer: coarse)' })), true);
    assert.equal(prefersJoinFirst(() => ({ matches: false })), false);
    assert.equal(prefersJoinFirst(undefined), false);
});

test('round links carry the course and length; bad values fall back', () => {
    assert.equal(roundPath('host', { courseId: 'puget-links', holes: 18 }), 'index.html?host&course=puget-links&holes=18');
    assert.equal(roundPath('solo'), 'index.html?solo&holes=9');
    assert.deepEqual(roundFrom('?host&course=puget-links&holes=18'), { courseId: 'puget-links', holes: 18, firstHole: 1 });
    for (const holes of [3, 6, 9, 18]) assert.equal(roundFrom(`?solo&holes=${holes}`).holes, holes);
    assert.deepEqual(roundFrom('?solo&course=../../etc&holes=5&hole=99'), { courseId: null, holes: 9, firstHole: 1 });
    assert.equal(roundFrom('?solo&course=puget-links&hole=7').firstHole, 7);
});

test('a bare visit opens the menu with the game controls hidden', async () => {
    const source = await readFile(new URL('../../js/main.js', import.meta.url), 'utf8');
    assert.match(source, /landingMode\(window\.location\.search\) === 'landing'/);
    const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
    assert.match(html, /<body class="menu-open">/);
    assert.match(html, /openstreetmap\.org\/copyright/);
    for (const id of ['landing', 'landing-solo', 'landing-host', 'landing-join', 'landing-code', 'course-select', 'course-list', 'course-start']) {
        assert.match(html, new RegExp(`id="${id}"`), id);
    }
});

test('a room code can open the game to watch instead of to play', () => {
    assert.equal(watchPathFor(' abcd '), 'watch.html?room=ABCD');
    assert.equal(watchPathFor('AB'), null);
});
