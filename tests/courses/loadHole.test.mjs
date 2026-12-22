import test from 'node:test';
import assert from 'node:assert/strict';

import { loadHoleWhile } from '../../js/courses/courseStore.js';

test('a failed hole download is retried while the hole is still wanted', async () => {
    let tries = 0;
    const load = async () => { if (++tries < 3) throw new Error('offline'); return 'hole'; };
    assert.equal(await loadHoleWhile(() => true, 'a', 1, { load, delay: 1 }), 'hole');
    assert.equal(tries, 3);
});

test('retrying stops once the host has moved on', async () => {
    let tries = 0;
    const load = async () => { tries++; throw new Error('offline'); };
    assert.equal(await loadHoleWhile(() => tries < 2, 'a', 1, { load, delay: 1 }), null);
    assert.equal(tries, 2);
});
