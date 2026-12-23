import test from 'node:test';
import assert from 'node:assert/strict';

import { toRows, tracePayloads, describeTrace } from '../../js/motion/swingTrace.js';
import { MSG, MAX_MESSAGE_BYTES, encode } from '../../js/net/protocol.js';

const wild = n => Array.from({ length: n }, (_, i) => ({ t: 90000 + i * 1000 / 60, x: -1999.94, y: 1999.94, z: -1999.94, accG: [-156.9, -156.9, -156.9] }));
const profile = { bias: [-0.12345, 1, 2], axis: [1, 0, 0], aim: [0, 0, -0.987654], steering: [0, 0, 1], points: [0.31234, 0.5, 0.9], tuned: true };

test('a long swing splits into messages the server accepts, and nothing is lost', () => {
    const samples = wild(200);
    const parts = tracePayloads({ id: 'shot1', kind: 'driver', outcome: 'hit', samples: [...samples, ...samples.slice(-5)], profile, read: { face: 1.23456, power: 0.5 } });
    assert.equal(parts.length, 4);
    for (const part of parts) {
        assert.ok(encode(MSG.SWING_TRACE, part).length < MAX_MESSAGE_BYTES);
        assert.match(describeTrace(part), /^Trace \{/);
    }
    assert.equal(parts.flatMap(part => part.rows).length, 200);
    assert.deepEqual(parts[0].read, { face: 1.235, power: 0.5 });
    assert.equal(parts[1].profile, undefined);
});

test('rows keep the last few seconds and count time from their first', () => {
    const rows = toRows([{ t: 0, x: 1, y: 0, z: 0 }, { t: 9000, x: 12.34, y: 0, z: -1 }, { t: 9016.7, x: 1, y: 2, z: 3, accG: [0, 9.81, 0] }]);
    assert.deepEqual(rows, [[0, 123, 0, -10, 0, 0, 0], [167, 10, 20, 30, 0, 981, 0]]);
    assert.deepEqual(tracePayloads({ id: 'a', kind: 'putt', outcome: 'hit', samples: [] }), []);
});

test('the log takes nothing but the numbers it knows', () => {
    const [good] = tracePayloads({ id: 'a', kind: 'putt', outcome: 'hit', samples: wild(3) });
    const line = describeTrace({ ...good, name: 'Ann', profile: { axis: ['x\ny', 1, 2], name: 'Ann' }, read: { face: 'x\ny' } });
    assert.ok(!/Ann|\n/.test(line) && !line.includes('x\\ny'));
    for (const bad of [null, { ...good, id: 'x y' }, { ...good, kind: 'x' }, { ...good, outcome: 'a\nb' }, { ...good, part: 2 }, { ...good, parts: 99 },
        { ...good, rows: [] }, { ...good, rows: [[1, 2]] }, { ...good, rows: [['1', 2, 3, 4, 5, 6, 7]] }, { ...good, rows: Array(61).fill(good.rows[0]) }]) {
        assert.equal(describeTrace(bad), null);
    }
});
