import test from 'node:test';
import assert from 'node:assert/strict';

import { AdaptiveResolution } from '../js/adaptiveResolution.js';

function run(frameMs, frames, from = null) {
    const ratios = [];
    const adaptive = from ?? new AdaptiveResolution({ setPixelRatio: ratio => ratios.push(ratio) }, 2);
    adaptive.clock ??= 0;
    for (let i = 0; i < frames; i++) adaptive.tick(adaptive.clock += frameMs);
    return { adaptive, ratios };
}

test('smooth devices keep full sharpness', () => {
    assert.deepEqual(run(16.7, 500).ratios, [2]);
});

test('slow devices lose sharpness step by step, down to a floor', () => {
    const { ratios } = run(40, 2000);
    assert.ok(ratios.length > 2);
    assert.ok(ratios.every((ratio, i) => i === 0 || ratio < ratios[i - 1]));
    assert.equal(ratios.at(-1), 1.2);
});

test('it settles instead of climbing back to a ratio that was too slow', () => {
    const { adaptive, ratios } = run(30, 50);
    const settled = adaptive.ratio;
    run(16.7, 1000, adaptive);
    assert.equal(adaptive.ratio, settled);
    assert.equal(ratios.length, 2);
});

test('hidden tabs and loading pauses are ignored', () => {
    assert.deepEqual(run(1000, 200).ratios, [2]);
});

test('a device crawling at a few frames a second gives up quickly, but one long pause does not', () => {
    let struggles = 0;
    const adaptive = new AdaptiveResolution({ setPixelRatio() {} }, 2, () => struggles++);
    let now = 0;
    for (let i = 0; i < 300; i++) adaptive.tick(now += i % 20 ? 16 : 900);
    assert.equal(struggles, 0);
    for (let i = 0; i < 14; i++) adaptive.tick(now += 300);
    assert.equal(struggles, 1);
});
