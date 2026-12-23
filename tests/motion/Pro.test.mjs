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

/** A driver swing whose face closes through the ball at `closing` deg/s, as body rates; square at the ball when `off` is 0 */
function closingSwing({ closing = 300, off = 0, back = 110, down = 300, hz = 60, shift = 0 } = {}) {
    const ease = u => { const v = Math.max(0, Math.min(1, u)); return v * v * (3 - 2 * v); };
    const impact = 900 + down;
    const swingAt = t => (t < 200 ? 0 : t < 900 ? back * ease((t - 200) / 700) : back * (1 - (Math.min(t, impact + 0.4 * down) - 900) ** 2 / down ** 2));
    const faceAt = t => (off - closing * (t - impact) / 1000) * ease((t - 900) / (down * 0.6));
    const half = Math.PI / 360;
    const times = ([w, x, y, z], [a, b, c, d]) => [w * a - x * b - y * c - z * d, w * b + x * a + y * d - z * c, w * c - x * d + y * a + z * b, w * d + x * c - y * b + z * a];
    const turned = t => times([Math.cos(swingAt(t) * half), Math.sin(swingAt(t) * half), 0, 0], [Math.cos(faceAt(t) * half), 0, Math.sin(faceAt(t) * half), 0]);
    const samples = [];
    for (let t = shift; t < impact + 0.3 * down; t += 1000 / hz) {
        const [w, x, y, z] = turned(t - 0.25);
        const [, ...rate] = times([w, -x, -y, -z], turned(t + 0.25)).map(v => v * 4000 / (half * 2));
        samples.push({ t: t + 1, x: rate[0], y: rate[1], z: rate[2] });
    }
    return samples;
}
const driverProfile = { bias: [0, 0, 0], axis: [1, 0, 0], twist: [0, 1, 0], aim: [0, 1, 0], steering: [0, 1, 0], points: [0.4, 0.6, 0.8], tuned: true, kind: 'driver' };
const strikeOf = (samples) => {
    const read = Motion.stroke(driverProfile, 1, 'driver');
    return samples.map(read).find(state => state.ok);
};

test('Pro reads the same swing the same way whenever the readings happen to fall', () => {
    for (const closing of [0, 200, 400]) {
        const hits = Array.from({ length: 12 }, (_, i) => strikeOf(closingSwing({ closing, shift: i * 1000 / 60 / 12 })));
        const range = key => Math.max(...hits.map(hit => hit[key])) - Math.min(...hits.map(hit => hit[key]));
        assert.ok(range('face') < 0.3, `closing ${closing}: face varied ${range('face')}`);
        assert.ok(hits.every(hit => Math.abs(hit.impactSpeed - 733) < 15), `closing ${closing}: ${hits.map(hit => Math.round(hit.impactSpeed))}`);
    }
});

test('Pro tells a small face error from a bigger one, both ways', () => {
    const faces = [-9, -5, -2, 0, 2, 5, 9].map(off => strikeOf(closingSwing({ off })));
    for (let i = 1; i < faces.length; i++) {
        assert.ok(faces[i].directionOffset > faces[i - 1].directionOffset || Math.abs(faces[i].directionOffset) === 6, `start ${faces.map(f => f.directionOffset)}`);
        assert.ok(faces[i].curve > faces[i - 1].curve, `curve ${faces.map(f => f.curve)}`);
    }
});

test('Pro power follows the speed through the ball, not the length of the backswing', () => {
    // Speed at the ball is 2 * back / down
    const long = strikeOf(closingSwing({ closing: 0, back: 120, down: 400 }));
    const short = strikeOf(closingSwing({ closing: 0, back: 90, down: 300 }));
    const quick = strikeOf(closingSwing({ closing: 0, back: 90, down: 220 }));
    assert.ok(Math.abs(long.power - short.power) < 0.02, `${long.power} ${short.power}`);
    assert.ok(quick.power > long.power + 0.1);
});

test('a swing scores the same in calibration as in play', () => {
    for (const down of [220, 300, 400]) {
        const samples = closingSwing({ closing: 0, down });
        const learn = Motion.learnSwing([0, 0, 0], 'driver', 'pro');
        const learnt = samples.map(learn).find(state => state.through);
        assert.ok(Math.abs(learnt.raw - strikeOf(samples).raw) < 0.03, `${down}: ${learnt.raw} ${strikeOf(samples).raw}`);
    }
});

/** Back and through in half-cosine moves, slowing so the ball is met at `share` of the top speed */
function slowingStroke({ back, ms, share, hz, shift = 0 }) {
    const samples = [], reach = back * 2 / (1 + Math.sqrt(1 - share ** 2)); // the ball lies late in the forward move
    const at = t => (t < 200 ? 0 : t < 900 ? back * (1 - Math.cos((t - 200) / 700 * Math.PI)) / 2 : back - reach * (1 - Math.cos(Math.min(1, (t - 900) / ms) * Math.PI)) / 2);
    for (let t = shift; t < 900 + ms + 200; t += 1000 / hz) samples.push({ t: t + 1, x: (at(t + 0.25) - at(t - 0.25)) * 2000, y: 0, z: 0 });
    return samples;
}

test('a stroke that slows into the ball also scores the same in calibration as in play', () => {
    for (const [kind, back, ms] of [['putt', 25, 500], ['iron', 80, 400]]) {
        for (const share of [0.9, 0.6, 0.4]) for (const hz of [60, 100]) for (const shift of [0, 5, 9]) {
            const samples = slowingStroke({ back, ms, share, hz, shift });
            const learnt = samples.map(Motion.learnSwing([0, 0, 0], kind, 'pro')).find(state => state.through);
            const hit = samples.map(Motion.stroke({ ...driverProfile, kind }, 1, kind)).find(state => state.ok);
            const label = `${kind} ${share} ${hz} ${shift}`;
            assert.ok(learnt && hit, label);
            assert.ok(Math.abs(learnt.raw - hit.raw) < 0.01, `${label}: ${learnt.raw} ${hit.raw}`);
        }
    }
});

test('a timid Pro calibration does not turn an ordinary drive into a full one', () => {
    const read = Motion.stroke({ ...driverProfile, points: [0.08, 0.12, 0.16] }, 1, 'driver');
    const hit = closingSwing({ closing: 0, back: 40, down: 300 }).map(read).find(state => state.ok);
    assert.ok(hit.impactSpeed < 300 && hit.power < 0.85, `${hit.impactSpeed} ${hit.power}`);
});

test('drives faster than the calibrated full swing leave room for control, and the scale grows to fit them', () => {
    // Points and ball speeds from a real calibration and the round played after it
    let profile = { ...driverProfile, points: [0.2119, 0.3179, 0.4239], tuned: false };
    const drive = speed => closingSwing({ closing: 0, back: 110, down: 220000 / speed }).map(Motion.stroke(profile, 1, 'driver')).find(state => state.ok);
    assert.ok(drive(458).power < 0.95, String(drive(458).power));
    for (const speed of [645, 796]) {
        const points = Motion.grownPoints(profile, drive(speed), 'driver');
        assert.ok(points[2] > profile.points[2]);
        profile = { ...profile, points };
    }
    assert.ok(drive(529).power < 0.85 && drive(458).power < drive(529).power);
    assert.ok(drive(796).power > 0.98);
    assert.equal(Motion.grownPoints(profile, drive(458), 'driver'), null);
    assert.equal(Motion.grownPoints({ ...profile, kind: 'putt' }, { raw: 9, points: [0.2, 0.5, 0.9] }, 'putt'), null);
});

test('wild swings cannot put full power out of reach, and a very timid calibration grows at once', () => {
    let profile = { ...driverProfile, points: [0.05, 0.08, 0.1], tuned: false };
    const swing = raw => ({ raw, points: closingSwing({ closing: 0, back: 110, down: 400 }).map(Motion.stroke(profile, 1, 'driver')).find(state => state.ok).points });
    const first = swing(0.75).points[2];
    profile = { ...profile, points: Motion.grownPoints(profile, swing(0.75), 'driver') };
    assert.ok(swing(0).points[2] > first * 1.2);
    for (let i = 0; i < 6; i++) profile = { ...profile, points: Motion.grownPoints(profile, swing(1.9), 'driver') ?? profile.points };
    assert.ok(Math.abs(swing(0).points[2] - 0.9) < 0.001, String(swing(0).points[2]));
});

test('a hard full swing that is already slowing at the ball keeps its power; a putt is scored at the ball', () => {
    const read = (kind, share, stray = false) => {
        const samples = slowingStroke({ back: 90, ms: 330, share, hz: 60 });
        if (stray) samples.find(sample => sample.x < -300).x -= 250;
        return samples.map(Motion.stroke({ ...driverProfile, kind }, 1, kind)).find(state => state.ok).impactSpeed;
    };
    const top = 476; // deg/s that this stroke reaches
    assert.ok(read('driver', 0.6) > top * 0.93, String(read('driver', 0.6)));
    assert.ok(read('putt', 0.6) < top * 0.7, String(read('putt', 0.6)));
    assert.ok(Math.abs(read('driver', 0.6, true) - read('driver', 0.6)) < 60);
});
