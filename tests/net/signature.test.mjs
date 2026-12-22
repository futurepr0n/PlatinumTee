import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_SIGNATURE_LENGTH, packSignature, strokePath, unpackSignature } from '../../js/net/signature.js';

test('a signature survives being sent', () => {
    const strokes = [[[0, 0], [100, 63], [287, 5]], [[40, 20]]];
    assert.deepEqual(unpackSignature(packSignature(strokes)), strokes);
    assert.equal(packSignature([]), null);
});

test('a long scribble is thinned to fit and keeps its ends', () => {
    const scribble = Array.from({ length: 4000 }, (_, i) => [144 + 140 * Math.sin(i / 90), 32 + 30 * Math.cos(i / 37)]);
    const packed = packSignature([scribble]);
    assert.ok(packed.length <= MAX_SIGNATURE_LENGTH);
    assert.deepEqual(unpackSignature(packed)[0][0], [144, 62]);
    assert.equal(packSignature(Array.from({ length: 500 }, () => [[5, 5]])), null, 'too many separate marks');
});

test('anything that is not a signature is refused', () => {
    for (const bad of [null, 5, '', 'ab', 'abcd', '...', '<a>', '__0', 'A00..A00', 'abc'.repeat(500)]) assert.equal(unpackSignature(bad), null, String(bad));
});

test('strokes become paths of numbers only', () => {
    assert.equal(strokePath([[3, 4]]), 'M3 4h.1');
    assert.match(strokePath([[0, 0], [10, 10], [20, 0]]), /^M0 0Q10 10 15 5L20 0$/);
});
