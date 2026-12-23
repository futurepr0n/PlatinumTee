// Motion.js - Phone swing recognition from angular-rate samples.
// Ported from the putt game (futurepr0n/putt, public/motion.js at 642993c).
// Samples are {t: ms, x, y, z: deg/s, acc?}. No browser, socket or Three.js dependency.
// Every reader takes a swing kind ('putt', 'iron' or 'driver', see swingKinds.js);
// 'putt' is the default and reproduces putt's behaviour exactly.

import { swingKind, faceAngle, faceToShot } from './swingKinds.js';

const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const mag = a => Math.hypot(...a);
const unit = a => a.map(v => v / (mag(a) || 1));
const xyz = s => [s.x, s.y, s.z];
const minus = (a, b) => a.map((v, i) => v - b[i]);
const median = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const clamp = v => Math.max(0, Math.min(1, v));
const zero = [0, 0, 0];
const SPEED_LINE_MS = 60;
const FASTEST_MS = 100; // How long before the ball a full swing's top speed still counts
const MOST_GROWTH = 1.5;
const HARDEST_FULL = 1.2; // share of a typical full swing's speed that the scale can grow to
const SLOWEST_FULL = 0.5; // share of a typical full swing's speed
const PLAY_IS_FASTER = 1.3; // Players swing harder on the course than while calibrating
const GENERIC_POINTS = [0.24, 0.54, 0.9];
const defaults = { bias: zero, twist: [0, 1, 0] };

function baseline(samples, kind) {
    const { stillDegPerSec } = swingKind(kind);
    if (samples.length < 8 || samples.some(s => mag(xyz(s)) > stillDegPerSec)) return null;
    return zero.map((_, i) => median(samples.map(s => xyz(s)[i])));
}

function rotate(q, rate, dt) {
    const half = mag(rate) * dt * Math.PI / 360;
    const c = Math.cos(half);
    const [a, b, d] = unit(rate).map(v => v * Math.sin(half));
    const [w, x, y, z] = q;
    return unit([w * c - x * a - y * b - z * d, w * a + x * c + y * d - z * b,
        w * b - x * d + y * c + z * a, w * d + x * b - y * a + z * c]);
}

function angles([w, ...v]) {
    const theta = Math.atan2(mag(v), w) * 360 / Math.PI;
    return unit(v).map(x => x * theta);
}

function shaftTip([w, x, y, z], [a, b, c]) {
    const u = 2 * (y * c - z * b), v = 2 * (z * a - x * c), r = 2 * (x * b - y * a);
    return [a + w * u + y * r - z * v, b + w * v + z * u - x * r, c + w * r + x * v - y * u];
}

/** The speed at one moment: a line through the last readings, so neither noise nor the reading's timing sways it */
function speedAt(speeds, t) {
    const recent = speeds.filter(s => s.t >= speeds.at(-1).t - SPEED_LINE_MS);
    const n = recent.length, mid = recent.reduce((sum, s) => sum + s.t, 0) / n, mean = recent.reduce((sum, s) => sum + s.speed, 0) / n;
    const spread = recent.reduce((sum, s) => sum + (s.t - mid) ** 2, 0);
    return spread ? mean + (t - mid) * recent.reduce((sum, s) => sum + (s.t - mid) * (s.speed - mean), 0) / spread : mean;
}

/**
 * Speed that a Pro iron or driver swing is scored on. No real ball marks the spot, so a swing that
 * peaks just before its starting angle keeps that peak. Putts are scored at the ball, by speedAt.
 * @param {Object[]} speeds - {t, speed} readings, the last one at or just after the ball
 */
function fullSwingSpeed(speeds, t) {
    const atBall = speedAt(speeds, t);
    const recent = speeds.filter(s => s.t >= t - FASTEST_MS).map(s => s.speed);
    const steady = recent.slice(2).map((speed, i) => median([recent[i], recent[i + 1], speed])); // One stray reading is no peak
    return Math.max(atBall, ...steady);
}

function validSample(sample) {
    if (!sample || ![sample.t, sample.x, sample.y, sample.z].every(Number.isFinite)) {
        throw new TypeError('Motion sample needs finite t, x, y and z');
    }
}

function tracker(bias, kind) {
    const { gapMs, slewDegPerSec2, slewFloorDegPerSec } = swingKind(kind);
    let q = [1, 0, 0, 0], last, t;
    return sample => {
        validSample(sample);
        const raw = minus(xyz(sample), bias);
        const dt = (sample.t - t) / 1000;
        t = sample.t;
        if (last && (!(dt > 0) || dt > gapMs / 1000)) throw Error('Sensor gap. Try again.');
        const rate = last ? raw.map((v, i) => {
            const limit = Math.max(slewFloorDegPerSec, slewDegPerSec2 * dt);
            return Math.abs(v - last[i]) > limit ? last[i] + Math.sign(v - last[i]) * limit : v;
        }) : raw;
        if (last) q = rotate(q, rate.map((v, i) => (v + last[i]) / 2), dt);
        last = rate;
        return { angle: angles(q), q, rate };
    };
}

function learnPose(bias, kind, minPeakDeg = 5) {
    const track = tracker(bias, kind);
    let peak = 0, axis = zero, began, stillSince, returning = 0;
    return sample => {
        const { angle, rate } = track(sample);
        const size = mag(angle);
        if (size > peak) {
            peak = size;
            axis = unit(angle);
        }
        if (size > 1 && began == null) began = sample.t;
        if (mag(rate) < 10) stillSince ??= sample.t;
        else stillSince = null;
        if (dot(rate, axis) < -3) returning++;
        else returning = 0;
        const paused = stillSince != null && sample.t - stillSince >= 200;
        const reversed = returning >= 2 && dot(angle, axis) <= peak * 0.8;
        return { peak, axis, angle, through: peak >= minPeakDeg && sample.t - began >= 120 && (paused || reversed) };
    };
}

/** @param {string} [scheme] - 'pro' scores speed alone, see fullSwingSpeed, 'arcade' mostly the backswing */
function learnSwing(bias, kind, scheme = 'arcade') {
    const k = swingKind(kind);
    const track = tracker(bias, k);
    let peak = 0, axis = zero, apex, first, returning = 0;
    const speeds = [], timed = [];
    let before = null;
    return sample => {
        const { angle, rate } = track(sample);
        const t = sample.t;
        const size = mag(angle);
        if (size >= 1 && first === undefined) first = t;
        if (size > peak && (peak < 3 || returning < 2)) {
            peak = size;
            axis = unit(angle);
            apex = t;
        }
        const speed = -dot(rate, axis);
        const pos = dot(angle, axis);
        if (speed > 3) returning++;
        else if (pos >= peak * 0.9) returning = 0;
        speeds.push(speed);
        if (speeds.length > 5) speeds.shift();
        timed.push({ t, speed });
        while (timed.length > 12 && (!k.typicalFull || timed[0].t < t - 2 * FASTEST_MS)) timed.shift();
        const at = before && pos < 0 && before.pos > 0 ? before.t + (t - before.t) * before.pos / (before.pos - pos) : t; // At the ball
        before = { t, pos };
        // putt's calibration waits 50 ms after the apex, slightly longer than play.
        const through = peak >= k.minBackswingDeg && returning >= 2 && t - apex >= Math.max(50, k.minDownswingMs) &&
            apex - first >= Math.max(45, k.minTakeawayMs) &&
            pos <= (scheme === 'pro' ? 0 : Math.min(1.5, peak * 0.15)) && // Pro scores the crossing itself, as play does
             median(speeds) > k.learnMinDegPerSec;
        return { peak, axis, through, returning: returning >= 2, raw: scheme === 'pro' ? (k.typicalFull ? fullSwingSpeed : speedAt)(timed, at) / k.speedDegPerSec : rawPower(peak, median(speeds), k) };
    };
}

function rawPower(backswing, speed, k) {
    return 0.7 * backswing / k.backswingDeg + 0.3 * speed / k.speedDegPerSec;
}

function fitGrip(hits, bias, previous, kind) {
    const k = swingKind(kind);
    const matches = h => hits.filter(other => dot(other.axis, h.axis) >= 0.5);
    const group = hits.map(matches).sort((a, b) => b.length - a.length)[0];
    const axis = unit(zero.map((_, i) => group.reduce((sum, h) => sum + h.axis[i], 0)));
    const shaft = previous?.twist || defaults.twist;
    const ref = Math.abs(dot(shaft, axis)) < 0.92 ? shaft : Math.abs(axis[0]) < 0.8 ? [1, 0, 0] : [0, 0, 1];
    const twist = unit(minus(ref, axis.map(v => v * dot(ref, axis))));
    const values = hits.map(h => h.raw);
    const tuned = group.length === 3 && values.every((v, i) => v > (values[i - 1] || 0) + 0.04);
    const points = tuned ? values : untunedPoints(hits.map((h, i) => h.raw / (hits.length === 3 ? 1 : k.levels[i])), k);
    return { axis, twist, bias, points, tuned, straight: ref !== shaft, kind: k.name };
}

// Strengths too alike to tell apart: full swings scale from the player's strongest one.
function untunedPoints(fulls, kind) {
    const k = swingKind(kind);
    return k.typicalFull ? k.levels.map(level => level * Math.max(...fulls)) : [...GENERIC_POINTS];
}

// Full-swing profiles saved without personal anchors by earlier versions hold GENERIC_POINTS.
function anchors(profile, k) {
    const { tuned } = profile;
    let { points } = profile;
    if (profile.aim && points && k.typicalFull) { // Pro scores speed alone, so a timid calibration must not make every swing full
        const lift = Math.max(PLAY_IS_FASTER, k.typicalFull * SLOWEST_FULL / points[2]);
        points = points.map(point => point * lift);
    }
    if (k.typicalFull && (!points || (tuned === false && points.every((v, i) => v === GENERIC_POINTS[i])))) return k.levels.map(level => level * k.typicalFull);
    if (!points) return points;
    const top = points[2];
    return [Math.min(points[0], top * k.spread[0]), Math.min(points[1], top * k.spread[1]), top];
}

/**
 * A Pro swing faster than the scale's top raises it halfway there, so full power stays the player's own best
 * @param {Object} result - A struck swing
 * It stops a little above a typical full swing, so a few wild ones cannot put full power out of reach
 * @returns {number[]|null} New points for the profile, or null when the scale already reaches
 */
function grownPoints(profile, { raw, points }, kind) {
    const top = points?.[2];
    const { typicalFull } = swingKind(kind);
    const most = typicalFull * HARDEST_FULL;
    if (!profile.aim || !typicalFull || !(raw > top) || top >= most) return null;
    const grown = Math.min(most, top * Math.min(MOST_GROWTH, (1 + raw / top) / 2));
    const share = grown / PLAY_IS_FASTER / profile.points[2]; // anchors() adds the headroom again
    return profile.points.map(point => point * share);
}

function power(raw, points, scale, k) {
    if (!points) return clamp(raw * scale);
    const [low, mid, top] = points;
    const xs = [0, low, mid, Math.max((mid + top) / 2, top * k.fullAt)], ys = [0, ...k.levels];
    let i = 1;
    while (i < 3 && raw > xs[i]) i++;
    return clamp(scale * (ys[i - 1] + (ys[i] - ys[i - 1]) * (raw - xs[i - 1]) / (xs[i] - xs[i - 1])));
}

// Reads one attempt. `kind` defaults to the profile's kind, then 'putt'.
// Returns {ok: true, ...} once at impact, or {ok: false, rejected: true, reason}
// for a swing that must not strike ('too-hard', 'double-peak'). Both latch.
function stroke(profile = defaults, scale = 1, kind = profile.kind) {
    const k = swingKind(kind);
    const isPro = Boolean(profile.aim), scheme = isPro ? 'pro' : 'arcade';
    const track = tracker(profile.bias, k);
    const points = anchors(profile, k);
    const trace = [], speeds = [], timed = [], path = [];
    let axis = profile.axis, peak = 0, apexT, first, prev, result, takeawayT, dip = null;
    let returning = 0;
    return sample => {
        if (result) return result;
        const { angle, rate, q } = track(sample);
        const { t } = sample;
        if (first === undefined) first = t;
        const twist = dot(angle, profile.twist);
        const travel = minus(angle, profile.twist.map(v => twist * v));
        if (!axis && mag(travel) >= 3) axis = unit(travel);
        const pos = axis ? dot(angle, axis) : mag(travel);
        const speed = axis ? -dot(rate, axis) : 0;
        trace.push([t - first, pos]);
        path.push(shaftTip(q, profile.twist));
        if (takeawayT === undefined && pos >= 1) takeawayT = t;
        const faceFor = degrees => (profile.straight ? 0 : faceAngle(degrees, k, scheme));
        const face = faceFor(twist);
        const reject = reason => {
            result = { ok: false, rejected: true, reason, q, face, ...faceToShot(face, k, scheme), trace,
                backswing: peak, apexT, startT: first, power: 0 };
            return result;
        };
        if (Math.max(...xyz(sample).map(Math.abs)) >= k.clipDegPerSec) return reject('too-hard');
        if (k.rebackswing && peak >= k.minBackswingDeg) {
            if (pos <= peak * (1 - k.rebackswing)) dip = Math.min(dip ?? pos, pos);
            if (dip !== null && pos >= dip + peak * k.rebackswing) return reject('double-peak');
        }
        if (pos > peak) { peak = pos; apexT = t; }
        returning = speed > 4 ? returning + 1 : 0;
        speeds.push({ t, speed });
        while (speeds.length > 3 && speeds[0].t < t - 55) speeds.shift();
        timed.push({ t, speed });
        while (timed.length > 12 && timed[0].t < t - 2 * FASTEST_MS) timed.shift();
        // Pro scores speed alone, so its meter shows the speed as it builds
        const reach = isPro ? Math.max(0, returning ? speed / k.speedDegPerSec : 0) : peak / k.backswingDeg;
        const state = { ok: false, q, face, ...faceToShot(face, k, scheme), trace, backswing: peak, apexT, startT: first,
            power: power(reach, points, scale, k),
            reason: peak < k.minBackswingDeg ? 'Swing farther back' : 'Swing through the ball' };
        if (axis && peak >= k.minBackswingDeg && prev?.pos > 0 && pos <= 1e-6 && returning >= 2 &&
                t - apexT >= k.minDownswingMs && apexT - first >= 45 && apexT - takeawayT >= k.minTakeawayMs) {
            // The ball sits between two readings: the face and the time are those of the crossing itself
            const share = clamp(prev.pos / (prev.pos - pos));
            const impactT = prev.t + (t - prev.t) * share;
            const struck = faceFor(prev.twist + (twist - prev.twist) * share);
            const usual = median(speeds.map(s => s.speed));
            if (usual > k.minImpactDegPerSec) {
                const impactSpeed = isPro ? Math.max(k.minImpactDegPerSec, k.typicalFull ? fullSwingSpeed(timed, impactT) : speedAt(speeds, impactT)) : usual;
                const raw = isPro ? impactSpeed / k.speedDegPerSec : rawPower(peak, impactSpeed, k);
                result = { ...state, ok: true, face: struck, ...faceToShot(struck, k, scheme), impactSpeed, impactT, raw, axis, path, points, power: power(raw, points, scale, k),
                    tempo: impactSpeed / (k.speedDegPerSec / k.backswingDeg * peak) };
                return result;
            }
        }
        prev = { t, pos, twist };
        return state;
    };
}

const Motion = { stroke, grownPoints, learnPose, learnSwing, fitGrip, untunedPoints, baseline, defaults, dot, shaftTip };

export { stroke, grownPoints, learnPose, learnSwing, fitGrip, untunedPoints, baseline, defaults, dot, shaftTip };
export default Motion;
