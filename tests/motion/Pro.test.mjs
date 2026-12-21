// Cases ported from putt's test/motion.js and the runnable example in its
// MOTION_CONTROLS.md (futurepr0n/putt at 642993c).
import test from 'node:test';
import assert from 'node:assert/strict';
import Motion from '../../js/motion/Motion.js';
import Pro from '../../js/motion/Pro.js';
import { arc } from './fixtures.mjs';

test('MOTION_CONTROLS runnable example: steer 12 degrees left, then a 20 degree stroke', () => {
    const profile = {
        bias: [0, 0, 0], axis: [1, 0, 0], twist: [0, 1, 0],
        steering: [0, 0, 1], aim: [0, 0, 1],
        points: [0.24, 0.54, 0.9]
    };
    const read = Pro.stroke(profile);
    const hz = 60;
    for (let i = 0; i <= hz; i++) {
        read({ t: 1000 * i / hz, x: 0, y: 0, z: 12 });
    }
    const omega = 2 * Math.PI / 1.2;
    let hit;
    for (let i = 0; i <= hz; i++) {
        const t = 1000 * (hz + 1 + i) / hz;
        const x = 20 * omega * Math.cos(omega * i / hz);
        const state = read({ t, x, y: 0, z: 0 });
        if (state.ok) {
            hit = state;
            break;
        }
    }
    assert(hit);
    assert(Math.abs(hit.aimDeg - 12) < 0.01);
    assert(Math.abs(hit.power - 0.5) < 0.01);
});

test('Pro direction stays pinned at varying sample rates', () => {
    const p = { ...Motion.defaults, axis: [1, 0, 0], aim: [0, 0, 1], steering: [0, 0, 1] };
    for (const hz of [30, 60, 120]) {
        const read = Pro.stroke(p);
        for (let i = 0; i <= hz; i++) read({ t: i * 1000 / hz, x: 0, y: 0, z: -12 });
        const hits = arc(20, hz).map(s => read({ ...s, t: s.t + 1000 + 1000 / hz }));
        const hit = hits.find(h => h.ok);
        assert(hit && Math.abs(hit.aimDeg + 12) < 0.001);
        assert(Math.abs(hit.power - 0.5) < 0.01);
        assert.equal(hits[hits.length - 1], hit);
    }
});

test('Pro learns shared steering and twist with no double counting', () => {
    const p = { ...Motion.defaults, axis: [1, 0, 0], steering: [0, 1, 0], aim: [0, 1, 0] };
    const read = Pro.stroke(p);
    for (let i = 0; i <= 40; i++) read({ t: i * 15, x: 0, y: 50, z: 0 });
    const result = arc().map(s => read({ ...s, t: s.t + 620 })).find(s => s.ok);
    assert(result);
    assert(Math.abs(result.aimDeg - 30) < 1e-6);
    assert.equal(result.face, 0);
});

test('Pro power medians resist an outlier and inconsistent strengths keep standard power', () => {
    const directions = [[0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]].map(axis => ({ axis }));
    const hits = [0.2, 1.6, 0.21, 0.5, 0.49, 0.51, 0.9, 0.85, 0.89].map(raw => ({ raw, axis: [1, 0, 0] }));
    const fit = () => Pro.fit([...directions, ...hits], [0, 0, 0]);
    assert.deepEqual(fit().points, [0.21, 0.5, 0.89]);
    hits[0].raw = 0.7;
    assert.equal(fit().tuned, false);
    hits.slice(0, 4).forEach(s => { s.axis = [-1, 0, 0]; });
    assert.equal(fit().tuned, false);
});

test('warm-ups with the same turn and a long-axis stroke keep a usable Pro line', () => {
    const pose = { axis: [0.98, 0.19, 0] };
    const strokes = [0.3, 0.4, 0.35, 0.9, 0.8, 0.85, 1.2, 1.3, 1.25].map(raw => ({ axis: [0, 1, 0], raw }));
    const p = Pro.fit([pose, pose, pose, pose, ...strokes], [0, 0, 0]);
    assert.equal(p.tuned, true);
    assert.equal(p.straight, false);
    assert(Math.abs(Motion.dot(p.axis, p.aim)) < 1e-6);
    assert(arc(35, 60, 'y').map(Pro.stroke(p)).some(s => s.ok));
});

test('skipped warm-ups fall back to an assisted, straight profile', () => {
    const strokes = [8, 20, 35].flatMap(v => [v - 1, v, v + 1])
        .map(v => arc(v).map(Motion.learnSwing([0, 0, 0])).find(s => s.through));
    assert(strokes.every(Boolean));
    const p = Pro.fit([null, null, null, null, ...strokes], [0, 0, 0]);
    assert(p.assisted && p.straight && p.tuned);
});

test('Pro has 13 prompts: four warm-ups and nine putts', () => {
    assert.equal(Pro.prompts.length, 13);
    assert.equal(Pro.prompts[4][0], 'Gentle putt 1');
    assert.equal(Pro.prompts[12][0], 'Firm putt 3');
});

test('Pro aim-only attempt never reports contact', () => {
    const p = { ...Motion.defaults, axis: [1, 0, 0], aim: [0, 0, 1], steering: [0, 0, 1] };
    const read = Pro.stroke(p);
    let state;
    for (let i = 0; i < 30; i++) state = read({ t: i * 16, x: 0, y: 0, z: -60 });
    assert.equal(state.ok, false);
    assert.equal(state.phase, 'aim');
    assert.equal(state.power, 0);
});
