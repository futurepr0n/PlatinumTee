import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
    profileKey, createProfileStore, stepsFor, stillBias, createRoutine, profilePrompt,
    SCHEME_KEY, KINDS, SCHEMES
} from '../../js/controller/calibration.js';
import { arc, path, swing } from '../motion/fixtures.mjs';

const ctx = { source: 'devicemotion', hand: 'right', angle: 0 };

function memoryStorage(initial = {}) {
    const data = new Map(Object.entries(initial));
    return {
        data,
        getItem: key => data.get(key) ?? null,
        setItem: (key, value) => data.set(key, String(value)),
        removeItem: key => data.delete(key)
    };
}

function brokenStorage() {
    return {
        getItem: () => { throw new Error('SecurityError'); },
        setItem: () => { throw new Error('QuotaExceededError'); },
        removeItem: () => { throw new Error('SecurityError'); }
    };
}

const profile = (extra = {}) => ({
    axis: [1, 0, 0], bias: [0, 0, 0], twist: [0, 1, 0], points: [0.24, 0.54, 0.9], tuned: false, ...extra
});
const proProfile = (extra = {}) => profile({ aim: [0, 0, 1], steering: [0, 0, 1], assisted: false, straight: false, byFace: true, bySpeed: true, ...extra });

function still(ms, startT = 0, hz = 60) {
    return Array.from({ length: Math.round(ms * hz / 1000) }, (_, i) => ({ t: startT + i * 1000 / hz, x: 0.5, y: -0.3, z: 0.2 }));
}

// Feeds samples, returning every event the routine emitted.
function play(routine, samples, events = []) {
    for (const sample of samples) {
        const event = routine.feed(sample);
        if (event) events.push(event);
    }
    return events;
}

const lastT = samples => samples[samples.length - 1].t;
const shift = (samples, dt) => samples.map(s => ({ ...s, t: s.t + dt }));

// One calibration step: settle still, then perform `motion` (sample times relative to 0).
function step(routine, motion, at) {
    routine.begin(at);
    const settle = still(2300, at);
    const moved = shift(motion, lastT(settle) + 1000 / 60);
    return { events: play(routine, [...settle, ...moved]), end: lastT(moved) + 20 };
}

test('profile keys name scheme, kind, source, hand and screen angle', () => {
    assert.equal(profileKey({ scheme: 'pro', kind: 'iron', ...ctx }), 'platinumtee.motion.v1.pro.iron.devicemotion.right.0');
    assert.equal(profileKey({ scheme: 'arcade', kind: 'driver', source: 'gyroscope-api', hand: 'left', angle: 270 }),
        'platinumtee.motion.v1.arcade.driver.gyroscope-api.left.270');
    assert.equal(profileKey({ scheme: 'arcade', kind: 'putt', ...ctx, angle: -90 }), 'platinumtee.motion.v1.arcade.putt.devicemotion.right.270');
    assert.throws(() => profileKey({ scheme: 'pro', kind: 'wedge', ...ctx }), RangeError);
    assert.throws(() => profileKey({ scheme: 'classic', kind: 'iron', ...ctx }), RangeError);
    assert.throws(() => profileKey({ scheme: 'pro', kind: 'iron', ...ctx, source: 'a.b' }), RangeError);
    assert.throws(() => profileKey({ scheme: 'pro', kind: 'iron', ...ctx, hand: 'both' }), RangeError);
});

test('recalibrating Iron leaves Putting and Driver untouched', () => {
    const storage = memoryStorage();
    const store = createProfileStore({ storage });
    store.save({ scheme: 'arcade', kind: 'putt', ...ctx }, profile({ points: [0.1, 0.2, 0.3] }));
    store.save({ scheme: 'arcade', kind: 'driver', ...ctx }, profile({ points: [0.3, 0.6, 0.9] }));
    store.save({ scheme: 'arcade', kind: 'iron', ...ctx }, profile());
    const before = new Map(storage.data);
    store.save({ scheme: 'arcade', kind: 'iron', ...ctx }, profile({ points: [0.2, 0.5, 0.8] }));
    store.reset({ scheme: 'pro', kind: 'iron', ...ctx });
    for (const kind of ['putt', 'driver']) {
        const key = profileKey({ scheme: 'arcade', kind, ...ctx });
        assert.equal(storage.data.get(key), before.get(key));
    }
    assert.deepEqual(store.read({ scheme: 'arcade', kind: 'iron', ...ctx }).points, [0.2, 0.5, 0.8]);
});

test('invalid or wrong-scheme profiles read as missing', () => {
    const storage = memoryStorage({
        [profileKey({ scheme: 'pro', kind: 'putt', ...ctx })]: JSON.stringify(profile()),
        [profileKey({ scheme: 'arcade', kind: 'putt', ...ctx })]: '{not json',
        [profileKey({ scheme: 'arcade', kind: 'iron', ...ctx })]: JSON.stringify(profile({ points: [0.5, 0.4, 0.9] }))
    });
    const store = createProfileStore({ storage });
    assert.equal(store.read({ scheme: 'pro', kind: 'putt', ...ctx }), null, 'pro needs aim and steering');
    assert.equal(store.read({ scheme: 'arcade', kind: 'putt', ...ctx }), null);
    assert.equal(store.read({ scheme: 'arcade', kind: 'iron', ...ctx }), null, 'power anchors must rise');
});

test('shared twist and bias are reused within scheme, hand, source and angle only', () => {
    const store = createProfileStore({ storage: memoryStorage() });
    store.save({ scheme: 'pro', kind: 'putt', ...ctx }, proProfile({ twist: [0, 0, 1], bias: [1, 2, 3] }));
    const shared = store.shared({ scheme: 'pro', kind: 'iron', ...ctx });
    assert.deepEqual(shared.twist, [0, 0, 1]);
    assert.deepEqual(shared.bias, [1, 2, 3]);
    assert.deepEqual(shared.steering, [0, 0, 1]);
    assert.equal(shared.fromKind, 'putt');

    assert.equal(store.shared({ scheme: 'arcade', kind: 'iron', ...ctx }), null, 'never across schemes');
    assert.equal(store.shared({ scheme: 'pro', kind: 'iron', ...ctx, hand: 'left' }), null, 'never across hands');
    assert.equal(store.shared({ scheme: 'pro', kind: 'iron', ...ctx, source: 'orientation' }), null, 'never across sources');
    assert.equal(store.shared({ scheme: 'pro', kind: 'iron', ...ctx, angle: 90 }), null, 'never across angles');
    assert.equal(store.shared({ scheme: 'pro', kind: 'putt', ...ctx }), null, 'never from the same kind');

    store.save({ scheme: 'pro', kind: 'driver', ...ctx, hand: 'left' }, proProfile({ assisted: true, straight: true }));
    assert.equal(store.shared({ scheme: 'pro', kind: 'iron', ...ctx, hand: 'left' }), null, 'an assisted grip has no twist to share');
});

test('storage failure falls back to a tab-only profile', () => {
    const store = createProfileStore({ storage: brokenStorage() });
    const where = store.save({ scheme: 'arcade', kind: 'iron', ...ctx }, profile());
    assert.equal(where, 'tab');
    assert.deepEqual(store.read({ scheme: 'arcade', kind: 'iron', ...ctx }).points, [0.24, 0.54, 0.9]);
    assert.equal(store.setScheme('pro'), 'tab');
    assert.equal(store.scheme(), 'pro');

    const none = createProfileStore({ storage: null });
    assert.equal(none.save({ scheme: 'pro', kind: 'putt', ...ctx }, proProfile()), 'tab');
    assert.ok(none.read({ scheme: 'pro', kind: 'putt', ...ctx }));
    assert.equal(createProfileStore({ storage: memoryStorage() }).save({ scheme: 'arcade', kind: 'putt', ...ctx }, profile()), 'device');
});

test('the active scheme is stored under its own key and validated', () => {
    const storage = memoryStorage({ [SCHEME_KEY]: 'pro' });
    const store = createProfileStore({ storage });
    assert.equal(store.scheme(), 'pro');
    store.setScheme('arcade');
    assert.equal(storage.data.get(SCHEME_KEY), 'arcade');
    assert.throws(() => store.setScheme('hard'), RangeError);
    assert.equal(createProfileStore({ storage: memoryStorage({ [SCHEME_KEY]: 'bogus' }) }).scheme(), 'arcade');
});

test('status lists all six profiles: calibrated, defaults or missing', () => {
    const store = createProfileStore({ storage: memoryStorage() });
    store.save({ scheme: 'pro', kind: 'driver', ...ctx }, proProfile());
    store.useDefaults('iron');
    const list = store.list(ctx);
    assert.equal(list.length, SCHEMES.length * KINDS.length);
    const status = Object.fromEntries(list.map(row => [`${row.scheme}.${row.kind}`, row.status]));
    assert.deepEqual(status, {
        'arcade.putt': 'missing', 'arcade.iron': 'defaults', 'arcade.driver': 'missing',
        'pro.putt': 'missing', 'pro.iron': 'missing', 'pro.driver': 'calibrated'
    });
    store.reset({ scheme: 'arcade', kind: 'iron', ...ctx });
    assert.equal(store.status({ scheme: 'arcade', kind: 'iron', ...ctx }), 'missing');
});

test('step lists: Arcade three strengths per kind; Pro thirteen prompts, shorter with a shared twist', () => {
    assert.deepEqual(stepsFor('arcade', 'putt').map(s => s.title), ['Gentle putt', 'Normal putt', 'Firm putt']);
    assert.deepEqual(stepsFor('arcade', 'iron').map(s => s.title),
        ['Half iron swing', 'Three-quarter iron swing', 'Comfortable full iron swing']);
    assert.equal(stepsFor('arcade', 'driver').length, 3);
    for (const kind of KINDS) {
        const steps = stepsFor('pro', kind);
        assert.equal(steps.length, 13);
        assert.deepEqual(steps.slice(0, 4).map(s => s.type), ['rehearsal', 'rehearsal', 'twist', 'twist']);
        assert.ok(steps.slice(0, 4).every(s => s.optional));
        assert.ok(steps.slice(4).every(s => s.type === 'swing'));
    }
    const shared = createRoutine({ scheme: 'pro', kind: 'iron', hand: 'right', shared: { steering: [0, 0, 1], twist: [0, 0, 1] } });
    assert.equal(shared.progress().done, 0, 'every club measures its own twist');
    shared.skip();
    assert.deepEqual(shared.hits().slice(2).map(hit => hit.axis[2]), [1, -1], 'a skipped twist borrows the other club\'s');
});

test('the stillness gate needs 85% of readings within the kind limit over 450 ms', () => {
    const calm = still(500);
    assert.ok(stillBias(calm, lastT(calm), 'putt'));
    assert.equal(stillBias(calm.slice(0, 6), calm[5].t, 'putt'), null, 'at least eight readings');
    const short = still(300, 0, 120);
    assert.equal(stillBias(short, lastT(short), 'putt'), null, 'at least 340 ms of readings');
    const jittery = calm.map((s, i) => i % 5 === 0 ? { ...s, x: 9 } : s);
    assert.equal(stillBias(jittery, lastT(jittery), 'putt'), null, 'putt limit is 8 deg/s');
    assert.ok(stillBias(jittery, lastT(jittery), 'iron'), 'iron limit is 10 deg/s');
});

test('an Arcade putt routine produces a profile after three strokes', () => {
    const routine = createRoutine({ scheme: 'arcade', kind: 'putt', hand: 'right' });
    let at = 0, last;
    for (const amplitude of [12, 22, 34]) {
        const { events, end } = step(routine, arc(amplitude), at);
        assert.ok(events.some(e => e.type === 'go'), 'high tone before each stroke');
        last = events[events.length - 1];
        at = end;
    }
    assert.equal(last.type, 'done');
    assert.equal(last.profile.kind, 'putt');
    assert.equal(last.profile.tuned, true);
    assert.equal(routine.phase(), 'done');
});

test('Iron and Driver routines learn their own kind', () => {
    for (const [kind, amplitudes] of [['iron', [25, 40, 60]], ['driver', [30, 50, 75]]]) {
        const routine = createRoutine({ scheme: 'arcade', kind, hand: 'right' });
        let at = 0, last;
        for (const amplitude of amplitudes) {
            const { events, end } = step(routine, swing({ amplitude, backMs: 600, downMs: 300, stillMs: 0 }), at);
            last = events[events.length - 1];
            at = end;
        }
        assert.equal(last.type, 'done', kind);
        assert.equal(last.profile.kind, kind);
    }
});

test('a Pro routine with a shared twist fits a playable Pro profile from nine strokes', () => {
    const routine = createRoutine({ scheme: 'pro', kind: 'putt', hand: 'right', shared: { steering: [0, 0, 1], twist: [0, 0, 1] } });
    routine.skip();
    let at = 0, last;
    for (const amplitude of [12, 13, 14, 22, 23, 24, 34, 35, 36]) {
        const { events, end } = step(routine, arc(amplitude), at);
        last = events[events.length - 1];
        at = end;
    }
    assert.equal(last.type, 'done');
    assert.equal(last.profile.assisted, false, 'the shared steering keeps face correction on');
    assert.equal(createProfileStore({ storage: memoryStorage() }).save({ scheme: 'pro', kind: 'putt', ...ctx }, last.profile), 'device');
});

test('the routine waits for stillness, fails on a sensor gap and can retry', () => {
    const routine = createRoutine({ scheme: 'arcade', kind: 'iron', hand: 'right' });
    routine.begin(0);
    const shaky = still(1500).map((s, i) => ({ ...s, x: i % 2 ? 40 : -40 }));
    const events = play(routine, shaky);
    assert.ok(events.every(e => e.type === 'hold'));
    assert.equal(routine.phase(), 'settling');
    const gap = routine.feed({ t: lastT(shaky) + 500, x: 0, y: 0, z: 0 });
    assert.equal(gap.type, 'fail');
    assert.equal(routine.phase(), 'ready');
    assert.equal(routine.progress().done, 0);
    routine.begin(10000);
    assert.equal(routine.phase(), 'settling');
});

test('the routine times out a long hold or an unfinished swing', () => {
    const routine = createRoutine({ scheme: 'arcade', kind: 'putt', hand: 'right' });
    routine.begin(0);
    assert.equal(routine.tick(8000), null);
    assert.equal(routine.tick(9100).type, 'fail');
    assert.equal(routine.phase(), 'ready');
});

test('Pro skip-to-swings fills the warm-up; Arcade can keep fewer swings', () => {
    const pro = createRoutine({ scheme: 'pro', kind: 'driver', hand: 'left' });
    assert.equal(pro.canSkip(), true);
    pro.skip();
    assert.equal(pro.progress().done, 4);
    assert.equal(pro.canSkip(), false);

    const arcade = createRoutine({ scheme: 'arcade', kind: 'putt', hand: 'right' });
    assert.equal(arcade.canSkip(), false);
    step(arcade, arc(20), 0);
    assert.equal(arcade.canSkip(), true);
    const done = arcade.skip();
    assert.equal(done.type, 'done');
    assert.equal(done.profile.tuned, false);
});

test('closing mid-routine keeps the previous profile', () => {
    const store = createProfileStore({ storage: memoryStorage() });
    const key = { scheme: 'arcade', kind: 'putt', ...ctx };
    store.save(key, profile({ points: [0.1, 0.3, 0.7] }));
    const routine = createRoutine({ scheme: 'arcade', kind: 'putt', hand: 'right', previous: store.read(key) });
    step(routine, arc(20), 0);
    routine.close();
    assert.equal(routine.phase(), 'closed');
    assert.equal(routine.feed({ t: 99999, x: 0, y: 0, z: 0 }), null);
    assert.deepEqual(store.read(key).points, [0.1, 0.3, 0.7]);
});

test('the demo follows the step: kind, mirrored side, wider reach per strength', () => {
    const putt = createRoutine({ scheme: 'arcade', kind: 'putt', hand: 'right' });
    assert.deepEqual(putt.demo(), { kind: 'putt', step: 'swing', side: 'right', reach: '14deg', phase: 'ready' });
    const lefty = createRoutine({ scheme: 'arcade', kind: 'driver', hand: 'left' });
    assert.equal(lefty.demo().side, 'left');
    assert.equal(lefty.demo().kind, 'driver');
    assert.ok(parseFloat(lefty.demo().reach) > parseFloat(putt.demo().reach));
    const pro = createRoutine({ scheme: 'pro', kind: 'iron', hand: 'left' });
    assert.equal(pro.demo().step, 'back');
    pro.skip();
    assert.equal(pro.demo().step, 'swing');
    const twist = createRoutine({ scheme: 'pro', kind: 'putt', hand: 'right' });
    twist.hits().push(null, null);
    assert.deepEqual([twist.demo().step, twist.demo().side, twist.demo().turn], ['turn', 'right', 'left']);
});

test('the turn prompt offers Calibrate, Defaults (Arcade only) or Swipe when a kind has no profile', () => {
    const store = createProfileStore({ storage: memoryStorage() });
    assert.deepEqual(profilePrompt({ mode: 'motion-arcade', kind: 'iron', store, ctx }),
        { scheme: 'arcade', kind: 'iron', options: ['calibrate', 'defaults', 'swipe'] });
    assert.deepEqual(profilePrompt({ mode: 'motion-pro', kind: 'driver', store, ctx }).options, ['calibrate', 'swipe']);
    assert.equal(profilePrompt({ mode: 'trackball', kind: 'iron', store, ctx }), null);
    assert.equal(profilePrompt({ mode: 'motion-arcade', kind: null, store, ctx }), null);
    store.useDefaults('iron');
    assert.equal(profilePrompt({ mode: 'motion-arcade', kind: 'iron', store, ctx }), null);
    store.save({ scheme: 'pro', kind: 'driver', ...ctx }, proProfile());
    assert.equal(profilePrompt({ mode: 'motion-pro', kind: 'driver', store, ctx }), null);
});

test('calibration and its store have no path to send gameplay messages', () => {
    const sent = [];
    const client = { sendShot: (...args) => sent.push(args) };
    const store = createProfileStore({ storage: memoryStorage() });
    const routine = createRoutine({ scheme: 'arcade', kind: 'putt', hand: 'right' });
    let at = 0, last;
    for (const amplitude of [12, 22, 34]) {
        const { events, end } = step(routine, arc(amplitude), at);
        last = events[events.length - 1];
        at = end;
    }
    store.save({ scheme: 'arcade', kind: 'putt', ...ctx }, last.profile);
    assert.equal(sent.length, 0);
    assert.ok(!('send' in routine) && !('sendShot' in routine) && !('send' in store));
});

test('the swing drawing is flipped top to bottom only, and left-handers get its mirror image', async () => {
    const css = await readFile(new URL('../../controller.css', import.meta.url), 'utf8');
    assert.match(css, /#cal-demo > svg \{ transform: scaleY\(-1\); \}/);
    assert.match(css, /#cal-demo\[data-side="left"\] > svg \{ transform: scale\(-1, -1\); \}/);
});

// Rolls out to `degrees` about one sensor axis, pauses, and comes back
const roll = (degrees, axis = 'x') => path([{ to: degrees, ms: 700 }, { ms: 300 }, { to: 0, ms: 700 }], { axis });

function toTwists(kind, hand = 'right') {
    const routine = createRoutine({ scheme: 'pro', kind, hand });
    routine.hits().push(null, null);
    return routine;
}

function twist(routine, samples, at) {
    routine.begin(at, 'devicemotion');
    const events = play(routine, still(2500, at));
    const start = lastT(still(2500, at));
    return play(routine, samples.map(s => ({ ...s, t: s.t + start + 16 })), events);
}

test('the twist steps are named for the club face, which depends on the hand', () => {
    assert.deepEqual(stepsFor('pro', 'driver', 'right').slice(2, 4).map(s => [s.title, s.turn]), [['Close the face', 'left'], ['Open the face', 'right']]);
    assert.deepEqual(stepsFor('pro', 'driver', 'left').slice(2, 4).map(s => [s.title, s.turn]), [['Open the face', 'left'], ['Close the face', 'right']]);
});

test('every club is asked for a real roll of the phone, the right way round', () => {
    for (const kind of KINDS) {
        const routine = toTwists(kind);
        assert.match(twist(routine, roll(25), 0).find(e => e.type === 'again').message, /Other way/, kind);
        assert.equal(routine.progress().done, 2);
        const swung = toTwists(kind);
        assert.match(twist(swung, roll(-25, 'y'), 0).find(e => e.type === 'again').message, /That was a swing/, kind);
        const right = toTwists(kind);
        assert.ok(twist(right, roll(-25), 0).some(e => e.type === 'hit'), kind);
        assert.equal(right.progress().done, 3);
        const small = toTwists(kind);
        assert.equal(twist(small, roll(-8), 0).some(e => e.type === 'hit'), false, `${kind}: too small to measure`);
    }
});

test('the drawing can follow the phone during a twist, left positive', () => {
    const routine = toTwists('driver');
    assert.equal(routine.turn(), null);
    twist(routine, roll(-20).slice(0, 40), 0);
    assert.ok(routine.turn() > 10, `${routine.turn()}`);
});

test('a Pro profile that learned the twist from the screen has to be calibrated again', () => {
    const store = createProfileStore({ storage: memoryStorage() });
    for (const old of ['byFace', 'bySpeed']) {
        store.save({ scheme: 'pro', kind: 'driver', ...ctx }, proProfile({ [old]: undefined }));
        assert.equal(store.read({ scheme: 'pro', kind: 'driver', ...ctx }), null);
    }
    assert.equal(store.status({ scheme: 'pro', kind: 'driver', ...ctx }), 'missing');
});

test('skipping after the first twist keeps it', () => {
    const routine = toTwists('driver');
    twist(routine, roll(-25), 0);
    const measured = routine.hits()[2];
    routine.skip();
    assert.equal(routine.progress().done, 4);
    assert.deepEqual(routine.hits()[2], measured);
});
