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

test('the fast look draws fewer pixels and holds out for 60 frames a second, and switching starts afresh', () => {
    const ratios = [];
    let isFast = true, clock = 0;
    const adaptive = new AdaptiveResolution({ setPixelRatio: ratio => ratios.push(ratio) }, 2, null, () => isFast);
    const go = (ms, frames) => { for (let i = 0; i < frames; i++) adaptive.tick(clock += ms); };
    assert.deepEqual(ratios, [1.25]);
    go(21, 100); // 48 a second, which the other look accepts
    assert.ok(adaptive.ratio < 1.25);
    isFast = false;
    go(21, 200);
    assert.equal(adaptive.ratio, 2);
    isFast = true;
    go(16.7, 200);
    assert.equal(adaptive.ratio, 1.25);
});

function fast(best = 2) {
    let clock = 0;
    const adaptive = new AdaptiveResolution({ setPixelRatio() {} }, best, null, () => true);
    return { adaptive, go: (gapFor, frames) => { for (let i = 0; i < frames; i++) adaptive.tick(clock += typeof gapFor === 'function' ? gapFor(i) : gapFor); } };
}

test('the fast look keeps its sharpness on a 50 Hz screen and through the odd hitch', () => {
    const tv = fast(1);
    tv.go(20, 3000);
    assert.equal(tv.adaptive.ratio, 1);
    const hitching = fast();
    hitching.go(i => (i % 600 === 599 ? 120 : 16.7), 7200);
    assert.equal(hitching.adaptive.ratio, 1.25);
});

test('the fast look finds a sharpness a slow graphics chip can hold, and recovers after a busy spell', () => {
    const slow = fast();
    slow.go(() => Math.max(16.7, 26 * (slow.adaptive.ratio / 1.25) ** 2), 6000);
    assert.ok(slow.adaptive.ratio < 1.1 && slow.adaptive.ratio >= 0.75, String(slow.adaptive.ratio));
    const busy = fast();
    busy.go(() => 30 * busy.adaptive.ratio, 400);
    assert.ok(busy.adaptive.ratio < 1.25);
    busy.go(16.7, 20000);
    assert.equal(busy.adaptive.ratio, 1.25);
});

/** Frame times of a chip that must wait for the screen's next refresh; cost is ms at a ratio of 1.25 */
function play(best, seconds, costAt, refresh) {
    const adaptive = new AdaptiveResolution({ setPixelRatio() {} }, best, null, () => true);
    let clock = 0, ready = 0, frames = 0, late = 0;
    while (clock < seconds * 1000) {
        ready = Math.max(ready, clock - refresh) + costAt(clock) * (adaptive.ratio / 1.25) ** 2;
        const shown = Math.max(clock + refresh, Math.ceil(ready / refresh - 1e-6) * refresh);
        clock = shown;
        adaptive.tick(clock);
        if (clock > seconds * 500) { frames++; late = clock; }
    }
    return { ratio: adaptive.ratio, fps: frames / (late - seconds * 500) * 1000 };
}

test('the fast look gives up sharpness when only some frames are late', () => {
    for (const cost of [20, 22, 24, 28, 40]) {
        const { fps } = play(2, 60, () => cost, 1000 / 60);
        assert.ok(fps > 55, `${cost} ms gave ${fps.toFixed(1)} fps`);
    }
    for (const cost of [24, 28]) {
        const { fps } = play(2, 60, () => cost, 20);
        assert.ok(fps > 47, `${cost} ms on 50 Hz gave ${fps.toFixed(1)} fps`);
    }
});

test('the fast look is sharp again after a slow start on a 50 Hz screen, and on a 30 Hz one', () => {
    assert.equal(play(2, 400, clock => (clock < 5000 ? 45 : 8), 20).ratio, 1.25);
    assert.equal(play(2, 60, () => 8, 1000 / 30).ratio, 1.25);
});

test('a long slow spell does not lower what the fast look asks for afterwards', () => {
    const { adaptive, go } = fast();
    go(50, 600);
    go(() => Math.max(16.7, 40 * (adaptive.ratio / 1.25) ** 2), 3000);
    assert.ok(adaptive.ratio < 0.9, String(adaptive.ratio));
});

test('a crawling TV reaches its lowest sharpness within a few seconds, not a minute', () => {
    const adaptive = new AdaptiveResolution({ setPixelRatio() {} }, 2, null, () => 'light');
    assert.equal(adaptive.ratio, 1);
    let clock = 0;
    while (adaptive.ratio > 0.6 && clock < 60_000) adaptive.tick(clock += 100);
    assert.ok(clock < 5000, `${clock} ms`);
});
