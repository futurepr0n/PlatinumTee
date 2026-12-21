// sensors.js - Phone rotation-rate adapters for motion swings.
// Ported from the putt game (futurepr0n/putt, public/sensors.js at 642993c).
// Prefers a fresh Gyroscope stream, then DeviceMotion, then rates derived from
// orientation. Adds the secure-context check, the iOS permission flow and
// detection of missing, all-null or frozen readings. Never touches the network.
//
// `env` is the window (or a fake in tests): addEventListener, isSecureContext,
// DeviceMotionEvent, DeviceOrientationEvent, Gyroscope, document, setTimeout.

export const SENSOR_PRIORITY = ['gyroscope-api', 'devicemotion', 'orientation'];
export const NO_DATA_MS = 2000;
const FRESH_MS = 220;
const STREAM_GAP_MS = 200;
const WINDOW_MS = 500;
const RAD_TO_DEG = 180 / Math.PI;

const triple = a => !!a && [a.x, a.y, a.z].every(Number.isFinite);
const vec = a => triple(a) ? [a.x, a.y, a.z] : null;

export function createSensors({ env = globalThis, now, noDataMs = NO_DATA_MS } = {}) {
    const clock = now || (() => (env.performance || globalThis.performance).now());
    const setTimer = (fn, ms) => (env.setTimeout || globalThis.setTimeout)(fn, ms);
    const clearTimer = id => (env.clearTimeout || globalThis.clearTimeout)(id);
    const streams = new Map();
    let heading, prev, acceleration, gravity, gyro;
    let onSample = null, onRaw = null, onEnd = null;
    let running = false, generation = 0, watchdog = null, lastEvent = 0;
    let pinned = null;
    let verify = null;

    const fresh = s => !!s && clock() - s.time < FRESH_MS;
    const source = () => SENSOR_PRIORITY.find(key => {
        const s = streams.get(key);
        return fresh(s) && s.samples.length >= 3;
    });

    function noteEvent(values) {
        lastEvent = clock();
        if (!verify) return;
        verify.events++;
        if (!values) return;
        verify.usable++;
        const key = values.map(v => v.toFixed(6)).join(',');
        verify.seen.add(key);
        if (verify.seen.size >= 2) verify.done({ ok: true, source: source() || null });
    }

    function feed(key, t, x, y, z) {
        if (![t, x, y, z].every(Number.isFinite)) return;
        const s = streams.get(key) || { samples: [] };
        if (t <= s.t) return;
        if (!fresh(s) || t - s.t > STREAM_GAP_MS) s.samples = [];
        const sample = { t, x, y, z };
        if (fresh(acceleration)) sample.acc = acceleration.value;
        if (fresh(gravity)) sample.accG = gravity.value;
        if (fresh(heading)) sample.orientation = heading.value;
        s.samples.push(sample);
        while (s.samples[0].t < t - WINDOW_MS) s.samples.shift();
        s.time = clock();
        s.t = t;
        streams.set(key, s);
        if (pinned?.source === key) pinned.fn(key, sample);
        if (onSample) onSample(key, sample);
    }

    function orientation(e) {
        const { alpha, beta, gamma } = e;
        const t = e.timeStamp || clock();
        if (Number.isFinite(alpha)) heading = { time: clock(), value: [alpha, beta, gamma] };
        const values = [alpha, beta, gamma].every(Number.isFinite) ? [alpha, beta, gamma] : null;
        noteEvent(values);
        if (!values) return;
        const last = prev;
        prev = { t, alpha, beta, gamma };
        if (!last || t <= last.t || t - last.t > STREAM_GAP_MS) return;
        const rate = k => (((e[k] - last[k] + 540) % 360) - 180) * 1000 / (t - last.t);
        feed('orientation', t, rate('beta'), rate('gamma'), rate('alpha'));
    }

    function motion(e) {
        const t = e.timeStamp || clock();
        const acc = vec(e.acceleration);
        const accG = vec(e.accelerationIncludingGravity);
        const r = e.rotationRate;
        const rate = r && [r.beta, r.gamma, r.alpha].every(Number.isFinite) ? [r.beta, r.gamma, r.alpha] : null;
        if (acc) acceleration = { time: clock(), value: acc };
        if (accG) gravity = { time: clock(), value: accG };
        const values = [...(rate || []), ...(acc || []), ...(accG || [])];
        noteEvent(values.length ? values : null);
        if (onRaw && values.length) onRaw({ t, rate, acc, accG });
        if (rate) feed('devicemotion', t, ...rate);
    }

    function hidden() {
        if (env.document?.visibilityState === 'hidden' || env.document?.hidden) end('hidden');
    }
    function pagehide() { end('hidden'); }

    function startGyroscope() {
        if (!env.Gyroscope || gyro) return;
        try {
            const sensor = new env.Gyroscope({ frequency: 120 });
            sensor.addEventListener('reading', () => {
                if (!triple(sensor)) return noteEvent(null);
                noteEvent([sensor.x, sensor.y, sensor.z]);
                feed('gyroscope-api', sensor.timestamp || clock(),
                    sensor.x * RAD_TO_DEG, sensor.y * RAD_TO_DEG, sensor.z * RAD_TO_DEG);
            });
            sensor.addEventListener('error', () => {
                if (gyro === sensor) gyro = null;
                streams.delete('gyroscope-api');
            });
            sensor.start();
            gyro = sensor;
        } catch {
            gyro = null;
        }
    }

    function attach() {
        env.addEventListener('deviceorientation', orientation);
        env.addEventListener('devicemotion', motion);
        env.addEventListener('pagehide', pagehide);
        env.document?.addEventListener?.('visibilitychange', hidden);
        startGyroscope();
        running = true;
        lastEvent = clock();
        armWatchdog();
    }

    function detach() {
        if (running) {
            env.removeEventListener('deviceorientation', orientation);
            env.removeEventListener('devicemotion', motion);
            env.removeEventListener('pagehide', pagehide);
            env.document?.removeEventListener?.('visibilitychange', hidden);
        }
        if (gyro) {
            try { gyro.stop(); } catch { /* already stopped */ }
            gyro = null;
        }
        if (watchdog !== null) clearTimer(watchdog);
        watchdog = null;
        running = false;
        pinned = null;
        streams.clear();
        prev = heading = acceleration = gravity = undefined;
    }

    function armWatchdog() {
        const gen = generation;
        watchdog = setTimer(() => {
            watchdog = null;
            if (gen !== generation || !running) return;
            const idle = clock() - lastEvent;
            if (idle >= noDataMs) end('no-data');
            else armWatchdog();
        }, Math.max(50, noDataMs - (clock() - lastEvent)));
    }

    // Stops for a reason other than an explicit stop(); reported through onEnd.
    function end(reason) {
        if (verify) return verify.done({ ok: false, reason });
        if (!running) return;
        const callback = onEnd;
        stop();
        if (callback) callback(reason);
    }

    function stop() {
        generation++;
        if (verify) verify.done({ ok: false, reason: 'stopped' });
        detach();
        onSample = onRaw = onEnd = null;
    }

    function unavailable() {
        if (!env.isSecureContext) return 'insecure-context';
        if (!env.DeviceMotionEvent && !env.DeviceOrientationEvent && !env.Gyroscope) return 'unsupported';
        return null;
    }

    function ask(api) {
        if (!api || typeof api.requestPermission !== 'function') return Promise.resolve('automatic');
        try {
            return Promise.resolve(api.requestPermission()).catch(() => 'error');
        } catch {
            return Promise.resolve('error');
        }
    }

    // Call directly from a user gesture: requestPermission() runs synchronously
    // before the first await, as iOS requires. Resolves once readings are verified.
    function start(sampleFn, { raw, onEnd: endFn } = {}) {
        if (typeof sampleFn !== 'function') throw new TypeError('start(onSample) needs a function');
        stop();
        const gen = generation;
        const reason = unavailable();
        if (reason) return Promise.resolve({ ok: false, reason });
        const motionPermission = ask(env.DeviceMotionEvent);
        const orientationPermission = ask(env.DeviceOrientationEvent);
        return Promise.all([motionPermission, orientationPermission]).then(([motionState, orientationState]) => {
            if (gen !== generation) return { ok: false, reason: 'stopped' };
            if (motionState === 'denied') return { ok: false, reason: 'permission-denied' };
            if (motionState === 'error') return { ok: false, reason: 'permission-error' };
            return new Promise(resolve => {
                const timer = setTimer(() => {
                    if (!verify) return;
                    if (!verify.events) verify.done({ ok: false, reason: 'no-data' });
                    else if (!verify.usable) verify.done({ ok: false, reason: 'all-null' });
                    else verify.done({ ok: false, reason: 'frozen' });
                }, noDataMs);
                verify = {
                    events: 0, usable: 0, seen: new Set(),
                    done(result) {
                        verify = null;
                        clearTimer(timer);
                        if (!result.ok) detach();
                        else {
                            onSample = sampleFn;
                            onRaw = raw || null;
                            onEnd = endFn || null;
                        }
                        resolve({ ...result, motion: motionState, orientation: orientationState });
                    }
                };
                attach();
            });
        });
    }

    // Pin the best fresh source for one attempt; only its samples reach `fn`.
    function attempt(fn) {
        const key = source();
        if (!key || typeof fn !== 'function') return null;
        const pin = { source: key, fn };
        pinned = pin;
        return { source: key, end() { if (pinned === pin) pinned = null; } };
    }

    return {
        start, stop, source, attempt,
        samples: key => streams.get(key)?.samples || [],
        ready: key => fresh(streams.get(key)),
        heading: () => fresh(heading) ? heading.value[0] : null,
        active: () => running
    };
}

export default createSensors;
