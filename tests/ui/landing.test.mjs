import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { landingMode, joinPathFor, prefersJoinFirst } from '../../js/ui/landing.js';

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

test('main.js starts the game immediately for host and solo, and after Play solo otherwise', async () => {
    const source = await readFile(new URL('../../js/main.js', import.meta.url), 'utf8');
    assert.match(source, /landingMode\(window\.location\.search\) === 'landing'/);
    assert.match(source, /showLanding\(\{ onSolo: init \}\)/);
    const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
    for (const id of ['landing', 'landing-solo', 'landing-host', 'landing-join', 'landing-code']) {
        assert.match(html, new RegExp(`id="${id}"`), id);
    }
});
