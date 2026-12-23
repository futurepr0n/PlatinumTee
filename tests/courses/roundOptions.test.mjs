import test from 'node:test';
import assert from 'node:assert/strict';

import { moreHoles, validateNext } from '../../js/courses/roundOptions.js';

test('a finished round offers more holes up to the end of the course', () => {
    assert.deepEqual(moreHoles({ first: 1, count: 3 }, 18), [3, 6, 9, 15]);
    assert.deepEqual(moreHoles({ first: 1, count: 9 }, 18), [3, 6, 9]);
    assert.deepEqual(moreHoles({ first: 1, count: 16 }, 18), [2]);
    assert.deepEqual(moreHoles({ first: 1, count: 18 }, 18), []);
    assert.deepEqual(moreHoles({ first: 1, count: 6 }, 0), [3, 6, 9, 12]);
    assert.deepEqual(moreHoles(null), []);
});

test('only sensible choices pass', () => {
    assert.deepEqual(validateNext({ action: 'more', holes: 6, courseId: 'x' }), { action: 'more', holes: 6 });
    assert.deepEqual(validateNext({ action: 'course', courseId: 'old-cape', holes: 3 }), { action: 'course', courseId: 'old-cape', holes: 3 });
    assert.deepEqual(validateNext({ action: 'course', courseId: null, holes: 18 }), { action: 'course', courseId: null, holes: 18 });
    for (const bad of [null, {}, { action: 'more', holes: 0 }, { action: 'more', holes: 18 }, { action: 'more', holes: '3' },
        { action: 'course', courseId: '../x', holes: 3 }, { action: 'course', holes: 3 }, { action: 'course', courseId: null, holes: 5 }]) assert.equal(validateNext(bad), null);
});
