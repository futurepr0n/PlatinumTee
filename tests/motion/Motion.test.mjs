// Cases ported from putt's test/motion.js (futurepr0n/putt at 642993c).
import test from 'node:test';
import assert from 'node:assert/strict';
import Motion from '../../js/motion/Motion.js';
import { arc } from './fixtures.mjs';

const replay = (samples, profile) => samples.map(Motion.stroke(profile)).find(s => s.ok);

for (const hz of [30, 60, 120]) {
    test('crossing and power at ' + hz + ' Hz', () => {
        const r = replay(arc(20, hz));
        assert(Math.abs(r.impactT - 600) < 1);
        assert(Math.abs(r.power - 0.5) < 0.01);
        assert(Math.abs(Math.hypot(...r.q) - 1) < 1e-6);
    });
}

test('incomplete, twist, stationary and tiny attempts', () => {
    for (const a of [arc().slice(0, 25), arc(20, 60, 'y'), arc(0), arc(2)]) assert(!replay(a));
});

test('spikes near contact', () => {
    for (const i of [34, 35, 36, 37]) {
        const a = arc();
        a[i].x = -400;
        assert(Math.abs(replay(a).power - 0.5) < 0.05);
    }
});

test('irregular cadence and interruption', () => {
    const a = arc().filter((_, i) => i % 7 !== 3);
    assert(Math.abs(replay(a).power - 0.5) < 0.03);
    assert.throws(() => replay([...a.slice(0, 5), ...a.slice(22)]), /gap/);
});

test('custom grip with axis swap, signed direction and power anchors', () => {
    const swings = [8, 20, 35].map(v => arc(-v, 60, 'y'));
    const hits = swings.map(a => a.map(Motion.learnSwing([0, 0, 0])).find(s => s.through));
    assert(hits.every(Boolean));
    const p = Motion.fitGrip(hits, [0, 0, 0]);
    assert(!replay(arc(20, 60, 'y'), p));
    assert(!replay(arc(), p));
    assert(p.tuned && p.straight);
    swings.forEach((a, i) => assert(Math.abs(replay(a, p).power - [0.24, 0.54, 0.9][i]) < 0.04));
    assert.equal(replay(arc().map(s => ({ ...s, y: 40 }))).face, 5);
});

test('warm-up works with a paused pose without returning to zero', () => {
    const learn = Motion.learnPose([0, 0, 0]);
    for (let i = 0; i < 15; i++) assert(!learn({ t: i * 20, x: 0, y: 0, z: 40 }).through);
    let result;
    for (let i = 15; i < 30; i++) result = learn({ t: i * 20, x: 0, y: 0, z: 0 });
    assert(result.through);
    assert(result.peak > 10);
});

test('fixed-pivot estimate preserves length and follows the swing', () => {
    const r = replay(arc());
    assert(r.path.every(p => Math.abs(Math.hypot(...p) - 1) < 1e-6));
    assert(Math.abs(r.path[18][2] - Math.sin(Math.PI / 9)) < 0.01);
    assert(Math.abs(r.path[r.path.length - 1][2]) < 0.01);
});

test('the result latches: samples after contact return the same object', () => {
    const read = Motion.stroke();
    const states = [...arc(), ...arc().map(s => ({ ...s, t: s.t + 1000 }))].map(read);
    const hit = states.find(s => s.ok);
    assert(hit);
    assert.equal(states[states.length - 1], hit);
});

test('baseline rejects moving or short windows and returns component medians', () => {
    const still = Array.from({ length: 10 }, (_, i) => ({ t: i * 16, x: 1, y: -2, z: 0.5 }));
    assert.deepEqual(Motion.baseline(still), [1, -2, 0.5]);
    assert.equal(Motion.baseline(still.slice(0, 7)), null);
    assert.equal(Motion.baseline([...still, { t: 200, x: 9, y: 0, z: 0 }]), null);
});
