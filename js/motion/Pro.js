// Pro.js - One held gesture that steers, swings and squares the face.
// Ported from the putt game (futurepr0n/putt, public/pro.js at 642993c).

import Motion from './Motion.js';

const { dot } = Motion;
const unit = v => v.map(n => n / (Math.hypot(...v) || 1));
const subtract = (a, b) => a.map((n, i) => n - b[i]);
const reject = (v, axis) => unit(subtract(v, axis.map(n => n * dot(v, axis))));
const pair = (left, right) => unit(subtract(left.axis, right.axis));
const median = values => [...values].sort((a, b) => a - b)[1];
const clamp = (v, limit) => Math.max(-limit, Math.min(limit, v));

const prompts = [
    ['Practice backswing', 'Rock back from the ball. Pause briefly, then return.'],
    ['Another backswing', 'Repeat your natural backswing. A shorter one is fine.'],
    ['Turn the face left', 'Keep the handle in place. Turn the screen toward your left, then back.'],
    ['Turn the face right', 'Keep the handle in place. Turn the screen toward your right, then back.'],
    ...Array.from({ length: 9 }, (_, i) => [
        ['Gentle', 'Normal', 'Firm'][Math.floor(i / 3)] + ' putt ' + (i % 3 + 1),
        'Putt straight back and through. Keep the same grip.'
    ])
];

function fit(hits, bias, previous) {
    const swings = hits.slice(4);
    const groups = swings.map(h => swings.filter(other => dot(h.axis, other.axis) >= 0.6));
    const group = groups.sort((a, b) => b.length - a.length)[0];
    const rehearsals = hits.slice(0, 2).filter(h => h && dot(h.axis, group[0].axis) >= 0.6);
    const examples = [...group, ...rehearsals];
    const axis = unit([0, 1, 2].map(i => examples.reduce((sum, h) => sum + h.axis[i], 0)));
    const usable = v => v && Math.abs(dot(axis, v)) < 0.85;
    const left = hits[2]?.axis;
    const right = hits[3]?.axis;
    let steering;
    if (usable(left) && usable(right) && dot(left, right) < -0.2) steering = pair(hits[2], hits[3]);
    if (!usable(steering)) {
        if (usable(left)) steering = left;
        else if (usable(right)) steering = right.map(v => -v);
    }
    const assisted = !steering;
    if (!steering) steering = [previous?.steering, [0, 0, 1], [1, 0, 0], [0, 1, 0]].find(usable);
    const aim = reject(steering, axis);
    const twist = aim;
    const points = [0, 3, 6].map(i => median(swings.slice(i, i + 3).map(h => h.raw)));
    const tuned = group.length >= 6 && points.every((v, i) => v > (points[i - 1] || 0) + 0.04);
    return { axis, aim, twist, bias, steering, assisted, straight: assisted, tuned,
        points: tuned ? points : [0.24, 0.54, 0.9] };
}

function stroke(profile, scale = 1) {
    const { bias, axis, aim, steering } = profile;
    const back = reject(axis, steering);
    const read = Motion.stroke(profile, scale);
    let previous, lastAimRate = 0, aimDeg = 0, candidate = [], locked = false;
    let travel = 0, frozen, hit;

    return sample => {
        if (hit) return hit;
        if (!locked) {
            const rate = subtract([sample.x, sample.y, sample.z], bias);
            const dt = previous ? (sample.t - previous.t) / 1000 : 0;
            if (previous && (!(dt > 0) || dt > 0.2)) throw Error('Sensor gap. Try again.');
            const steer = dot(rate, aim);
            const roll = dot(rate, back);
            const takingBack = roll > 5 && roll > Math.abs(steer) * 0.6;
            if (takingBack) {
                if (!candidate.length) frozen = aimDeg;
                candidate.push(sample);
                travel += roll * dt;
            } else {
                candidate = [];
                travel = 0;
            }
            aimDeg = clamp(aimDeg + (lastAimRate + steer) * 0.5 * dt, 90);
            lastAimRate = steer;
            previous = sample;
            if (travel < 1.5 || candidate.length < 2) {
                return { ok: false, phase: 'aim', aimDeg, face: 0, power: 0, reason: 'Start your backswing' };
            }
            locked = true;
            for (const earlier of candidate.slice(0, -1)) read(earlier);
            candidate = [];
        }
        const result = read(sample);
        const state = { ...result, phase: result.ok ? 'contact' : 'swing', aimDeg: frozen };
        if (state.ok) hit = state;
        return state;
    };
}

const Pro = { prompts, fit, stroke };

export { prompts, fit, stroke };
export default Pro;
