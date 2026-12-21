import test from 'node:test';
import assert from 'node:assert/strict';
import { createSensors } from '../../js/motion/sensors.js';

function target() {
    const listeners = new Map();
    return {
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, new Set());
            listeners.get(type).add(fn);
        },
        removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
        fire(type, e = {}) { [...(listeners.get(type) || [])].forEach(fn => fn(e)); },
        count() { return [...listeners.values()].reduce((n, s) => n + s.size, 0); }
    };
}

function fakeEnv({ secure = true, permission, motionApi = true, gyroscope } = {}) {
    let clock = 1000, next = 0;
    const timers = new Map();
    const env = target();
    env.document = target();
    env.isSecureContext = secure;
    env.network = 0;
    env.fetch = () => { env.network++; };
    env.WebSocket = function () { env.network++; };
    if (motionApi) env.DeviceMotionEvent = permission ? { requestPermission: permission } : function () {};
    if (gyroscope) env.Gyroscope = gyroscope;
    env.setTimeout = (fn, ms) => { timers.set(++next, { fn, at: clock + ms }); return next; };
    env.clearTimeout = id => timers.delete(id);
    const now = () => clock;
    function advance(ms) {
        const until = clock + ms;
        for (;;) {
            const due = [...timers.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
            if (!due) break;
            timers.delete(due[0]);
            clock = Math.max(clock, due[1].at);
            due[1].fn();
        }
        clock = until;
    }
    function motion({ x = 0, y = 0, z = 0, acc = { x: 0.1, y: 0, z: 0 } } = {}, dt = 1000 / 60) {
        advance(dt);
        env.fire('devicemotion', {
            timeStamp: clock,
            rotationRate: { beta: x, gamma: y, alpha: z },
            acceleration: acc,
            accelerationIncludingGravity: acc && { x: acc.x, y: acc.y, z: acc.z + 9.81 }
        });
    }
    const listeners = () => env.count() + env.document.count();
    return { env, now, advance, motion, listeners, pending: () => timers.size };
}

const noise = i => ({ x: (i % 3) * 0.2, y: 0.1, z: -0.1 });
const flush = () => new Promise(resolve => setImmediate(resolve));

test('insecure context and missing APIs are refused without listening', async () => {
    const insecure = fakeEnv({ secure: false });
    assert.deepEqual(await createSensors({ env: insecure.env, now: insecure.now }).start(() => {}), { ok: false, reason: 'insecure-context' });
    assert.equal(insecure.listeners(), 0);
    const missing = fakeEnv({ motionApi: false });
    assert.deepEqual(await createSensors({ env: missing.env, now: missing.now }).start(() => {}), { ok: false, reason: 'unsupported' });
    assert.equal(missing.listeners(), 0);
});

test('requestPermission is called synchronously from the start call', () => {
    let calls = 0;
    const f = fakeEnv({ permission: () => { calls++; return new Promise(() => {}); } });
    createSensors({ env: f.env, now: f.now }).start(() => {});
    assert.equal(calls, 1);
});

test('permission denial and exceptions leave no active listener', async () => {
    for (const [permission, reason] of [
        [() => Promise.resolve('denied'), 'permission-denied'],
        [() => Promise.reject(new Error('NotAllowed')), 'permission-error'],
        [() => { throw new Error('sync'); }, 'permission-error']
    ]) {
        const f = fakeEnv({ permission });
        const sensors = createSensors({ env: f.env, now: f.now });
        const result = await sensors.start(() => {});
        assert.equal(result.ok, false);
        assert.equal(result.reason, reason);
        assert.equal(f.listeners(), 0);
        assert.equal(sensors.active(), false);
    }
});

test('two seconds without any event times out and removes listeners', async () => {
    const f = fakeEnv();
    const sensors = createSensors({ env: f.env, now: f.now });
    const pending = sensors.start(() => {});
    await flush();
    assert(f.listeners() > 0);
    f.advance(2000);
    const result = await pending;
    assert.equal(result.reason, 'no-data');
    assert.equal(f.listeners(), 0);
    assert.equal(f.pending(), 0);
});

test('all-null readings fail verification and remove listeners', async () => {
    const f = fakeEnv();
    const sensors = createSensors({ env: f.env, now: f.now });
    const pending = sensors.start(() => {});
    await flush();
    for (let i = 0; i < 60; i++) {
        f.advance(16);
        f.env.fire('devicemotion', { timeStamp: f.now(), rotationRate: { alpha: null, beta: null, gamma: null }, acceleration: { x: null, y: null, z: null } });
    }
    f.advance(2000);
    assert.equal((await pending).reason, 'all-null');
    assert.equal(f.listeners(), 0);
});

test('frozen identical readings fail verification', async () => {
    const f = fakeEnv();
    const sensors = createSensors({ env: f.env, now: f.now });
    const pending = sensors.start(() => {});
    await flush();
    for (let i = 0; i < 60; i++) f.motion({ x: 1, y: 2, z: 3 }, 16);
    f.advance(2000);
    assert.equal((await pending).reason, 'frozen');
    assert.equal(f.listeners(), 0);
});

test('valid acceleration with null rotation is accepted', async () => {
    const f = fakeEnv();
    const sensors = createSensors({ env: f.env, now: f.now });
    const raw = [];
    const pending = sensors.start(() => {}, { raw: r => raw.push(r) });
    await flush();
    for (let i = 0; i < 5; i++) {
        f.advance(16);
        f.env.fire('devicemotion', { timeStamp: f.now(), rotationRate: null, acceleration: { x: i * 0.1, y: 0, z: 0 } });
    }
    const result = await pending;
    assert.equal(result.ok, true);
    assert.equal(result.source, null);
    assert(raw.length >= 3);
    assert.equal(raw[raw.length - 1].rate, null);
    assert.equal(raw[raw.length - 1].accG, null);
    sensors.stop();
});

test('valid readings resolve ok, deliver finite samples and reject non-finite ones', async () => {
    const f = fakeEnv();
    const sensors = createSensors({ env: f.env, now: f.now });
    const got = [];
    const pending = sensors.start((key, s) => got.push([key, s]));
    await flush();
    for (let i = 0; i < 5; i++) f.motion(noise(i));
    assert.equal((await pending).ok, true);
    for (let i = 5; i < 10; i++) f.motion(noise(i));
    f.motion({ x: NaN, y: 0, z: 0 });
    f.motion({ x: Infinity, y: 0, z: 0 });
    assert(got.length >= 5);
    assert(got.every(([key, s]) => key === 'devicemotion' && [s.t, s.x, s.y, s.z].every(Number.isFinite)));
    assert.deepEqual(got[got.length - 1][1].accG, [0.1, 0, 9.81]);
    assert.equal(sensors.source(), 'devicemotion');
    sensors.stop();
    assert.equal(f.listeners(), 0);
});

test('readings stopping after verification end the stream after two seconds', async () => {
    const f = fakeEnv();
    const sensors = createSensors({ env: f.env, now: f.now });
    let ended;
    const pending = sensors.start(() => {}, { onEnd: reason => { ended = reason; } });
    await flush();
    for (let i = 0; i < 5; i++) f.motion(noise(i));
    assert.equal((await pending).ok, true);
    f.advance(1500);
    assert.equal(sensors.active(), true);
    f.advance(600);
    assert.equal(ended, 'no-data');
    assert.equal(f.listeners(), 0);
});

test('repeated start and stop never leak listeners', async () => {
    const f = fakeEnv();
    const sensors = createSensors({ env: f.env, now: f.now });
    for (let round = 0; round < 3; round++) {
        const pending = sensors.start(() => {});
        await flush();
        const attached = f.listeners();
        assert(attached > 0);
        sensors.start(() => {});
        await flush();
        assert.equal(f.listeners(), attached);
        assert.equal((await pending).reason, 'stopped');
        sensors.stop();
        assert.equal(f.listeners(), 0);
    }
    assert.equal(f.pending(), 0);
});

test('hiding the page stops the sensors', async () => {
    const f = fakeEnv();
    const sensors = createSensors({ env: f.env, now: f.now });
    let ended;
    const pending = sensors.start(() => {}, { onEnd: reason => { ended = reason; } });
    await flush();
    for (let i = 0; i < 5; i++) f.motion(noise(i));
    await pending;
    f.env.document.visibilityState = 'hidden';
    f.env.document.fire('visibilitychange');
    assert.equal(ended, 'hidden');
    assert.equal(sensors.active(), false);
    assert.equal(f.listeners(), 0);
});

test('late permission resolution after stop attaches nothing', async () => {
    let grant;
    const f = fakeEnv({ permission: () => new Promise(resolve => { grant = resolve; }) });
    const sensors = createSensors({ env: f.env, now: f.now });
    const pending = sensors.start(() => {});
    sensors.stop();
    grant('granted');
    assert.equal((await pending).reason, 'stopped');
    assert.equal(f.listeners(), 0);
});

test('gyroscope is preferred, then devicemotion; an attempt pins its source', async () => {
    let gyro;
    class Gyroscope {
        constructor() { this.t = target(); gyro = this; this.stopped = false; }
        addEventListener(type, fn) { this.t.addEventListener(type, fn); }
        start() {}
        stop() { this.stopped = true; }
        read(x, y, z, timestamp) { Object.assign(this, { x, y, z, timestamp }); this.t.fire('reading'); }
    }
    const f = fakeEnv({ gyroscope: Gyroscope });
    const sensors = createSensors({ env: f.env, now: f.now });
    const pending = sensors.start(() => {});
    await flush();
    for (let i = 0; i < 5; i++) f.motion(noise(i));
    assert.equal((await pending).ok, true);
    assert.equal(sensors.source(), 'devicemotion');
    const pinnedSamples = [];
    const attempt = sensors.attempt((key, s) => pinnedSamples.push(key));
    assert.equal(attempt.source, 'devicemotion');
    for (let i = 0; i < 5; i++) {
        f.motion(noise(i));
        gyro.read(1, 0, 0, f.now());
    }
    assert.equal(sensors.source(), 'gyroscope-api');
    assert(pinnedSamples.length === 5 && pinnedSamples.every(k => k === 'devicemotion'));
    attempt.end();
    const second = sensors.attempt(() => {});
    assert.equal(second.source, 'gyroscope-api');
    assert(Math.abs(sensors.samples('gyroscope-api').at(-1).x - 180 / Math.PI) < 1e-9);
    sensors.stop();
    assert.equal(gyro.stopped, true);
});

test('orientation-only devices derive rates from successive angles', async () => {
    const f = fakeEnv();
    const sensors = createSensors({ env: f.env, now: f.now });
    const got = [];
    const pending = sensors.start((key, s) => got.push([key, s]));
    await flush();
    for (let i = 0; i < 10; i++) {
        f.advance(20);
        f.env.fire('deviceorientation', { timeStamp: f.now(), alpha: 10, beta: i, gamma: 0 });
    }
    assert.equal((await pending).ok, true);
    assert(got.length > 0);
    assert(got.every(([key, s]) => key === 'orientation' && Math.abs(s.x - 50) < 1e-9));
    assert.equal(sensors.heading(), 10);
    sensors.stop();
});

test('sensing and practice make no network calls', async () => {
    const f = fakeEnv();
    const sensors = createSensors({ env: f.env, now: f.now });
    const pending = sensors.start(() => {});
    await flush();
    for (let i = 0; i < 60; i++) f.motion(noise(i));
    await pending;
    sensors.stop();
    assert.equal(f.env.network, 0);
});
