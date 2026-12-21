// Motion.js - Phone swing recognition from angular-rate samples.
// Ported from the putt game (futurepr0n/putt, public/motion.js at 642993c).
// Samples are {t: ms, x, y, z: deg/s, acc?}. No browser, socket or Three.js dependency.

const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const mag = a => Math.hypot(...a);
const unit = a => a.map(v => v / (mag(a) || 1));
const xyz = s => [s.x, s.y, s.z];
const minus = (a, b) => a.map((v, i) => v - b[i]);
const median = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const clamp = v => Math.max(0, Math.min(1, v));
const zero = [0, 0, 0];
const defaults = { bias: zero, twist: [0, 1, 0] };

function baseline(samples) {
    if (samples.length < 8 || samples.some(s => mag(xyz(s)) > 8)) return null;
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

function tracker(bias) {
    let q = [1, 0, 0, 0], last, t;
    return sample => {
        const raw = minus(xyz(sample), bias);
        const dt = (sample.t - t) / 1000;
        t = sample.t;
        if (last && (!(dt > 0) || dt > 0.2)) throw Error('Sensor gap. Try again.');
        const rate = last ? raw.map((v, i) => {
            const limit = Math.max(40, 4000 * dt);
            return Math.abs(v - last[i]) > limit ? last[i] + Math.sign(v - last[i]) * limit : v;
        }) : raw;
        if (last) q = rotate(q, rate.map((v, i) => (v + last[i]) / 2), dt);
        last = rate;
        return { angle: angles(q), q, rate };
    };
}

function learnPose(bias) {
    const track = tracker(bias);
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
        return { peak, axis, through: peak >= 5 && sample.t - began >= 120 && (paused || reversed) };
    };
}

function learnSwing(bias) {
    const track = tracker(bias);
    let peak = 0, axis = zero, apex, first, returning = 0;
    const speeds = [];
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
        const through = peak >= 3 && returning >= 2 && t - apex >= 50 && apex - first >= 45 &&
            pos <= Math.min(1.5, peak * 0.15) && median(speeds) > 3;
        return { peak, axis, through, returning: returning >= 2, raw: 0.7 * peak / 40 + 0.3 * median(speeds) / 208 };
    };
}

function fitGrip(hits, bias, previous) {
    const matches = h => hits.filter(other => dot(other.axis, h.axis) >= 0.5);
    const group = hits.map(matches).sort((a, b) => b.length - a.length)[0];
    const axis = unit(zero.map((_, i) => group.reduce((sum, h) => sum + h.axis[i], 0)));
    const shaft = previous?.twist || defaults.twist;
    const ref = Math.abs(dot(shaft, axis)) < 0.92 ? shaft : Math.abs(axis[0]) < 0.8 ? [1, 0, 0] : [0, 0, 1];
    const twist = unit(minus(ref, axis.map(v => v * dot(ref, axis))));
    const values = hits.map(h => h.raw);
    const tuned = group.length === 3 && values.every((v, i) => v > (values[i - 1] || 0) + 0.04);
    const points = tuned ? values : [0.24, 0.54, 0.9];
    return { axis, twist, bias, points, tuned, straight: ref !== shaft };
}

function power(raw, points, scale) {
    if (!points) return clamp(raw * scale);
    const xs = [0, ...points], ys = [0, 0.24, 0.54, 0.9];
    let i = 1;
    while (i < 3 && raw > xs[i]) i++;
    return clamp(scale * (ys[i - 1] + (ys[i] - ys[i - 1]) * (raw - xs[i - 1]) / (xs[i] - xs[i - 1])));
}

function stroke(profile = defaults, scale = 1) {
    const track = tracker(profile.bias);
    const trace = [], speeds = [], path = [];
    let axis = profile.axis, peak = 0, apexT, first, prev, result;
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
        if (pos > peak) { peak = pos; apexT = t; }
        returning = speed > 4 ? returning + 1 : 0;
        speeds.push({ t, speed });
        while (speeds.length > 3 && speeds[0].t < t - 55) speeds.shift();
        const deadZone = profile.aim ? 0.5 : 2;
        const face = profile.straight ? 0 : Math.sign(twist) * Math.min(profile.aim ? 12 : 5, Math.max(0, Math.abs(twist) - deadZone) * 0.8);
        const state = { ok: false, q, face, trace, backswing: peak, apexT, startT: first,
            power: power(peak / 40, profile.points, scale),
            reason: peak < 3 ? 'Swing farther back' : 'Swing through the ball' };
        if (axis && peak >= 3 && prev?.pos > 0 && pos <= 1e-6 && returning >= 2 &&
                t - apexT >= 45 && apexT - first >= 45) {
            const impactT = prev.t + (t - prev.t) * clamp(prev.pos / (prev.pos - pos));
            const impactSpeed = median(speeds.map(s => s.speed));
            if (impactSpeed > 4) {
                const raw = 0.7 * peak / 40 + 0.3 * impactSpeed / 208;
                result = { ...state, ok: true, impactSpeed, impactT, raw, axis, path, power: power(raw, profile.points, scale),
                    tempo: impactSpeed / (5.2 * peak) };
                return result;
            }
        }
        prev = { t, pos };
        return state;
    };
}

const Motion = { stroke, learnPose, learnSwing, fitGrip, baseline, defaults, dot, shaftTip };

export { stroke, learnPose, learnSwing, fitGrip, baseline, defaults, dot, shaftTip };
export default Motion;
