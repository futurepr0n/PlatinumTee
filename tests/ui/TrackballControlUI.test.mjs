import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(`../../${path}`, import.meta.url), 'utf8');

test('both screens have a place for the trackball and load its styles', async () => {
    const [game, controller] = await Promise.all([read('index.html'), read('controller.html')]);
    assert.match(game, /<div id="trackball-control"><\/div>/);
    assert.match(controller, /<div id="swipe-pad"><\/div>/);
    for (const html of [game, controller]) assert.match(html, /href="trackball\.css"/);
});
