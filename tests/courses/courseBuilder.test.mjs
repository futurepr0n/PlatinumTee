import test from 'node:test';
import assert from 'node:assert/strict';

import { splitOutlines } from '../../tools/course-builder/build.mjs';

const square = (x, y, half) => [[x - half, y - half], [x + half, y - half], [x + half, y + half], [x - half, y + half], [x - half, y - half]];

test('a lake keeps its island however the map lists them', () => {
    const lake = square(0, 0, 50), island = square(5, 5, 8);
    for (const rings of [[lake, island], [island, lake]]) assert.deepEqual(splitOutlines(rings), [[lake, island]]);
});

test('separate outlines become separate areas, and a pond on an island stands alone', () => {
    const lake = square(0, 0, 50), island = square(0, 0, 20), pond = square(0, 0, 5), far = square(200, 0, 10);
    assert.deepEqual(splitOutlines([pond, far, island, lake]), [[pond], [far], [lake, island]]);
});

test('holes the map has only as a line get a green and a fairway', async () => {
    const { fillGaps, insideRings } = await import('../../tools/course-builder/build.mjs');
    const areas = { tee: [], green: [], fairway: [] };
    const holes = [{ number: 1, line: [[0, 0], [0, 350]] }, { number: 2, line: [[200, 0], [200, 150]] }];
    assert.deepEqual(fillGaps({ areas }, holes), [1, 2]);
    assert.equal(areas.green.length, 2);
    assert.equal(areas.tee.length, 2);
    assert.equal(areas.fairway.length, 1, 'a par 3 needs no fairway');
    assert.ok(insideRings(areas.green[0], 0, 350) && insideRings(areas.fairway[0], 0, 220));
    assert.deepEqual(fillGaps({ areas }, holes), [], 'mapped shapes are left alone');
});
