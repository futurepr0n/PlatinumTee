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
