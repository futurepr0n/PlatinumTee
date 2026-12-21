import test from 'node:test';
import assert from 'node:assert/strict';

import { SampleBuffer } from '../../js/watch/sampleBuffer.js';

const sample = (seq, t, x, extra = {}) => ({ seq, t, playerId: 'a', x, y: 1, z: -x, ...extra });

test('interpolates 100 ms behind the newest sample', () => {
    const buffer = new SampleBuffer({ delayMs: 100 });
    buffer.push(sample(1, 0, 0), 1000);
    buffer.push(sample(2, 100, 10), 1100);

    assert.equal(buffer.positionAt(1100).x, 0);
    assert.equal(buffer.positionAt(1150).x, 5);
    assert.equal(buffer.positionAt(1200).x, 10);
    assert.equal(buffer.positionAt(1200).rest, false);
});

test('out-of-order samples are slotted by sequence and duplicates are dropped', () => {
    const buffer = new SampleBuffer({ delayMs: 100 });
    buffer.push(sample(1, 0, 0), 1000);
    buffer.push(sample(3, 200, 20), 1200);
    assert.equal(buffer.push(sample(2, 100, 14), 1210), true);
    assert.equal(buffer.push(sample(2, 100, 99), 1220), false);

    assert.equal(buffer.positionAt(1200).x, 14);
    assert.equal(buffer.positionAt(1250).x, 17);
});

test('a missing sample is bridged by interpolating its neighbours', () => {
    const buffer = new SampleBuffer({ delayMs: 100 });
    buffer.push(sample(1, 0, 0), 1000);
    buffer.push(sample(4, 300, 30), 1300);

    assert.equal(buffer.positionAt(1300).x, 20);
});

test('late join mid-flight holds the first sample seen rather than inventing a path', () => {
    const buffer = new SampleBuffer({ delayMs: 100 });
    assert.equal(buffer.positionAt(5000), null);
    buffer.push(sample(40, 2600, 50), 5000);

    assert.equal(buffer.positionAt(5000).x, 50);
    buffer.push(sample(41, 2667, 54), 5067);
    assert.equal(buffer.positionAt(5167).x, 54);
});

test('a rest sample snaps when playback reaches it, and immediately with no flight to play', () => {
    const buffer = new SampleBuffer({ delayMs: 100 });
    buffer.push(sample(1, 0, 0), 1000);
    buffer.push(sample(2, 100, 10), 1100);
    buffer.push(sample(3, 150, 12, { rest: true }), 1150);

    assert.equal(buffer.positionAt(1150).rest, false);
    const rested = buffer.positionAt(1250);
    assert.deepEqual(rested, { x: 12, y: 1, z: -12, rest: true, holed: false });
    assert.deepEqual(buffer.positionAt(9999), rested);

    const joiner = new SampleBuffer({ delayMs: 100 });
    joiner.push(sample(9, 4000, 33, { rest: true, holed: true }), 100);
    assert.deepEqual(joiner.positionAt(100), { x: 33, y: 1, z: -33, rest: true, holed: true });
});

test('after a rest, older samples are stale and a newer one starts the next flight', () => {
    const buffer = new SampleBuffer({ delayMs: 100 });
    buffer.push(sample(1, 0, 0), 1000);
    buffer.push(sample(2, 100, 10, { rest: true }), 1100);
    buffer.push(sample(3, 5000, 10), 6000);
    buffer.push(sample(4, 5100, 30), 6100);

    assert.equal(buffer.push(sample(2, 100, 99), 6150), false);
    assert.equal(buffer.push(sample(1, 0, 99), 6150), false);
    assert.equal(buffer.positionAt(6150).x, 20);
    assert.equal(buffer.positionAt(6150).rest, false);
});

test('place resets to a resting position and rejects invalid input', () => {
    const buffer = new SampleBuffer({ delayMs: 100 });
    buffer.push(sample(1, 0, 0), 1000);
    buffer.place({ x: 3, y: 0.1, z: -3 });
    assert.deepEqual(buffer.positionAt(2000), { x: 3, y: 0.1, z: -3, rest: true, holed: false });

    assert.equal(buffer.push(null, 0), false);
    assert.equal(buffer.push({ seq: 'x', t: 0, x: 0, y: 0, z: 0 }, 0), false);
    assert.equal(buffer.push(sample(5, Number.NaN, 0), 0), false);
});

test('the buffer stays bounded on very long flights', () => {
    const buffer = new SampleBuffer({ delayMs: 100, maxSamples: 10 });
    for (let i = 1; i <= 50; i++) buffer.push(sample(i, i * 66, i), 1000 + i * 66);
    assert.equal(buffer.size, 10);
});
