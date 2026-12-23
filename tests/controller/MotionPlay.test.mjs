import test from 'node:test';
import assert from 'node:assert/strict';

import { MotionPlay, shotSummary } from '../../js/controller/motionPlay.js';
import { ControllerClient } from '../../js/controller/ControllerClient.js';
import { InputModePicker } from '../../js/controller/inputModes.js';
import Motion from '../../js/motion/Motion.js';
import { MSG, encode, decode } from '../../js/net/protocol.js';
import { arc, swing, path } from '../motion/fixtures.mjs';

const proProfile = {
    bias: [0, 0, 0], axis: [1, 0, 0], twist: [0, 1, 0], aim: [0, 0, 1], steering: [0, 0, 1],
    points: [0.24, 0.54, 0.9], tuned: true
};

function still(ms, startT = 0, hz = 60) {
    return Array.from({ length: Math.round(ms * hz / 1000) }, (_, i) => ({ t: startT + i * 1000 / hz, x: 0, y: 0, z: 0 }));
}

function fakeSensors() {
    let pin = null;
    return {
        alpha: 0,
        heading() { return this.alpha; },
        source: () => 'devicemotion',
        samples: () => still(500),
        attempt(fn) {
            const p = { source: 'devicemotion', fn, end() { if (pin === p) pin = null; } };
            pin = p;
            return p;
        },
        push: samples => samples.forEach(s => pin?.fn('devicemotion', s)),
        pinned: () => Boolean(pin)
    };
}

// A real ControllerClient on a fake socket, so turn gating and shot ids are the production ones.
function setup({ mode = 'motion-arcade', kind = 'iron', profile = null, practice = false } = {}) {
    const sent = [];
    let ids = 0;
    const client = new ControllerClient({ storage: null, createId: () => `shot${++ids}`, setTimer: () => 1, clearTimer: () => {} });
    client.attach({ send: raw => sent.push(decode(raw)) });
    const receive = (type, payload) => client.handleMessage(encode(type, payload));
    receive(MSG.PLAYER_WELCOME, { playerId: 'p1', token: 't', code: 'ABCD', name: 'Ann' });
    receive(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 'turn1', turnPlayerId: 'p1', club: 'iron7', swingKind: kind });
    const sensors = fakeSensors();
    const watch = { paused: 0, resumed: 0, pause() { this.paused++; }, resume() { this.resumed++; } };
    let angle = 0, currentMode = mode, clock = 0;
    const play = new MotionPlay({
        client,
        sensors,
        mode: () => currentMode,
        resolveProfile: ({ scheme }) => profile ?? (scheme === 'arcade' ? { ...Motion.defaults } : null),
        angle: () => angle,
        now: () => clock,
        watch: () => watch,
        later: fn => fn()
    });
    play.practice = practice;
    play.sync();
    return {
        client, play, sensors, watch, receive,
        shots: () => sent.filter(m => m.type === MSG.PLAYER_SHOT).map(m => m.payload),
        traces: () => sent.filter(m => m.type === MSG.SWING_TRACE).map(m => m.payload),
        aims: () => sent.filter(m => m.type === MSG.PLAYER_AIM).map(m => m.payload),
        tick: (ms) => { clock += ms; },
        rotate: () => { angle = 90; },
        setMode: m => { currentMode = m; }
    };
}

const at = (samples, t0) => samples.map(s => ({ ...s, t: s.t + t0 }));
const ironSwing = (amplitude = 40) => swing({ amplitude, backMs: 600, downMs: 300, stillMs: 100 });

test('one send per hold: follow-through and a second swing cannot fire again', () => {
    const { play, sensors, shots, watch } = setup();
    assert.equal(play.press(), true);
    sensors.push(ironSwing());
    sensors.push(at(ironSwing(), 1500));
    play.release();
    assert.equal(shots().length, 1);
    assert.equal(shots()[0].mode, 'motion-arcade');
    assert.equal(shots()[0].turnId, 'turn1');
    assert.equal(shots()[0].intent.accuracy, 0.5);
    assert.equal(shots()[0].intent.curve, 0);
    assert.ok(shots()[0].intent.power > 0 && shots()[0].intent.power <= 1);
    assert.match(play.message, /^\d+% · (Straight|\d+° (left|right)) · Iron$/);
    assert.equal(watch.paused, 1);
    assert.equal(sensors.pinned(), false);
    assert.equal(play.press(), false, 'the turn has a live shot now');
});

test('tap-to-arm waits for stillness, sends once, and a second tap cancels', () => {
    const { play, sensors, shots } = setup();
    play.tap = true;
    play.press();
    play.release();
    assert.equal(play.message, 'Hold still to arm one swing');
    sensors.push(still(600));
    assert.match(play.message, /Ready/);
    sensors.push(at(ironSwing(), 700));
    assert.equal(shots().length, 1);

    const second = setup();
    second.play.tap = true;
    second.play.press();
    second.play.press();
    assert.equal(second.play.armed(), false);
    second.sensors.push(still(600));
    second.sensors.push(at(ironSwing(), 700));
    assert.equal(second.shots().length, 0);
});

test('a tap that never settles asks the player to hold still', () => {
    const { play, sensors, shots } = setup();
    play.tap = true;
    play.press();
    sensors.push(still(1000).map((s, i) => ({ ...s, x: i % 2 ? 30 : -30 })));
    play.tick(globalThis.performance.now() + 9000);
    assert.equal(play.message, 'Hold still before starting');
    assert.equal(shots().length, 0);
});

test('holding AIM turns the line with the phone, previews it, and the shot uses it', () => {
    const { play, sensors, shots, aims, tick } = setup({ kind: 'putt' });
    sensors.alpha = 355;
    assert.equal(play.startAim(), true);
    assert.equal(play.press(), false, 'no swing while aiming');
    sensors.alpha = 2; // 7 degrees left, across north
    tick(100);
    play.moveAim();
    assert.equal(play.aim, -7);
    assert.deepEqual(aims(), [{ turnId: 'turn1', aim: -7 }]);
    sensors.alpha = 1;
    play.moveAim();
    assert.equal(aims().length, 1, 'throttled');
    play.endAim();
    assert.equal(aims().at(-1).aim, -6, 'release always sends the final aim');

    sensors.alpha = 90; // the phone moved between holds: aim continues from the locked line
    play.startAim();
    sensors.alpha = 80;
    play.moveAim();
    assert.equal(play.aim, 4);
    sensors.alpha = 300;
    play.moveAim();
    assert.equal(play.aim, 45, 'clamped');
    sensors.alpha = 96;
    play.moveAim();
    play.endAim();
    assert.equal(play.aim, -12);

    play.press();
    sensors.push(arc(20));
    assert.equal(shots().length, 1);
    assert.ok(Math.abs(shots()[0].intent.directionOffset + 12) <= 5, 'aim plus a capped putt face');
});

test('aim needs a heading and my turn, stays private in practice, and resets each turn', () => {
    const { play, sensors, aims, receive } = setup();
    sensors.alpha = null;
    assert.equal(play.startAim(), false);
    sensors.alpha = 0;
    play.startAim();
    sensors.alpha = 350;
    play.moveAim();
    play.cancel('Touch interrupted');
    assert.equal(play.aiming, null);
    assert.equal(play.aim, 10, 'an interrupted hold keeps the line');
    receive(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 'turn2', turnPlayerId: 'p1', swingKind: 'iron' });
    play.sync();
    assert.equal(play.aim, 0);
    receive(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 'turn3', turnPlayerId: 'p2', swingKind: 'iron' });
    assert.equal(play.startAim(), false);

    const practice = setup({ practice: true });
    practice.play.startAim();
    practice.sensors.alpha = 20;
    practice.play.moveAim();
    practice.play.endAim();
    assert.equal(practice.aims().length, 0);
    assert.ok(aims().length > 0);
});

test('Pro: one hold steers, swings and sends aim, face and curve', () => {
    const { play, sensors, shots, aims } = setup({ mode: 'motion-pro', kind: 'putt', profile: proProfile });
    play.press();
    sensors.push(Array.from({ length: 61 }, (_, i) => ({ t: i * 1000 / 60, x: 0, y: 0, z: 12 })));
    sensors.push(at(arc(20), 1020));
    play.release();
    assert.equal(shots().length, 1);
    const { intent, mode } = shots()[0];
    assert.equal(mode, 'motion-pro');
    assert.ok(Math.abs(intent.directionOffset + 12) < 0.5, 'steered 12 degrees left (negative in game terms)');
    assert.equal(intent.curve, 0, 'putting stays direction-only');
    assert.ok(Math.abs(intent.power - 0.5) < 0.02);
    assert.ok(aims().some(({ aim }) => Math.abs(aim + 12) <= 0.5), 'the steered line was previewed');
});

test('Pro without a profile refuses to arm', () => {
    const { play, shots } = setup({ mode: 'motion-pro' });
    assert.equal(play.press(), false);
    assert.match(play.message, /Calibrate Pro for Iron/);
    assert.equal(shots().length, 0);
});

test('turn loss mid-swing cancels without sending', () => {
    const { play, sensors, shots, receive, watch } = setup();
    play.press();
    sensors.push(ironSwing().slice(0, 30));
    receive(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 'turn2', turnPlayerId: 'p2', swingKind: 'iron' });
    play.sync();
    sensors.push(ironSwing().slice(30));
    assert.equal(shots().length, 0);
    assert.equal(play.armed(), false);
    assert.equal(watch.resumed, 1);
});

test('a consecutive turn for the same player never takes the old arm', () => {
    const { play, sensors, shots, receive } = setup();
    play.press();
    sensors.push(ironSwing().slice(0, 30));
    receive(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 'turn2', turnPlayerId: 'p1', swingKind: 'iron' });
    sensors.push(ironSwing().slice(30));
    assert.equal(shots().length, 0);
    play.press();
    sensors.push(at(ironSwing(), 2000));
    assert.deepEqual(shots().map(s => [s.turnId, s.shotId]), [['turn2', 'shot1']]);
});

test('every arm on a new turn sends a fresh shot id', () => {
    const { play, sensors, shots, receive } = setup();
    play.press();
    sensors.push(ironSwing());
    receive(MSG.SHOT_RESULT, { turnId: 'turn1', shotId: 'shot1', status: 'accepted' });
    receive(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 'turn2', turnPlayerId: 'p1', swingKind: 'iron' });
    play.sync();
    play.press();
    sensors.push(at(ironSwing(), 3000));
    assert.deepEqual(shots().map(s => s.shotId), ['shot1', 'shot2']);
});

test('a mode switch cancels the armed swing', () => {
    const { play, sensors, shots, setMode } = setup();
    const picker = new InputModePicker({
        caps: { secureContext: true },
        initial: 'motion-arcade',
        surfaces: { 'motion-arcade': { cancel: () => play.cancel('Mode changed') } }
    });
    play.press();
    sensors.push(ironSwing().slice(0, 30));
    picker.select('trackball');
    setMode('trackball');
    sensors.push(ironSwing().slice(30));
    assert.equal(shots().length, 0);
    assert.equal(play.press(), false, 'no motion surface in trackball mode');
});

test('screen rotation, disconnect, a hidden page and a sensor gap each cancel', () => {
    const rotated = setup();
    rotated.play.press();
    rotated.sensors.push(ironSwing().slice(0, 30));
    rotated.rotate();
    rotated.sensors.push(ironSwing().slice(30));
    assert.equal(rotated.shots().length, 0);

    const dropped = setup();
    dropped.play.press();
    dropped.sensors.push(ironSwing().slice(0, 30));
    dropped.client.handleDisconnect();
    dropped.play.sync();
    dropped.sensors.push(ironSwing().slice(30));
    assert.equal(dropped.shots().length, 0);

    const hidden = setup();
    hidden.play.press();
    hidden.sensors.push(ironSwing().slice(0, 30));
    hidden.play.cancel('Page hidden');
    hidden.sensors.push(ironSwing().slice(30));
    assert.equal(hidden.shots().length, 0);

    const gap = setup();
    gap.play.press();
    const samples = ironSwing();
    gap.sensors.push(samples.slice(0, 30));
    gap.sensors.push(at(samples.slice(30), 150));
    assert.equal(gap.shots().length, 0);
    assert.match(gap.play.message, /paused/);
});

test('releasing before contact asks the player to finish through the ball', () => {
    const { play, sensors, shots } = setup();
    play.press();
    sensors.push(ironSwing().slice(0, 40));
    play.release();
    assert.equal(play.message, 'Finish through the ball');
    assert.equal(shots().length, 0);
});

test('a clipped or doubled swing is rejected with one cue and no stroke', () => {
    const hard = setup();
    hard.play.press();
    hard.sensors.push(swing({ amplitude: 200, backMs: 600, downMs: 300, stillMs: 100 }));
    assert.equal(hard.play.message, 'Smaller swing — sensor maxed');
    assert.equal(hard.shots().length, 0);

    const twice = setup();
    twice.play.press();
    twice.sensors.push(path([{ ms: 100 }, { to: 40, ms: 500 }, { to: 20, ms: 200 }, { to: 40, ms: 200 }, { to: -40, ms: 300 }]));
    assert.equal(twice.play.message, 'Swing once, smoothly');
    assert.equal(twice.shots().length, 0);
});

test('not my turn or practice: nothing is ever sent', () => {
    const waiting = setup();
    waiting.receive(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 'turn2', turnPlayerId: 'p2', swingKind: 'iron' });
    assert.equal(waiting.play.press(), false);

    const practice = setup({ practice: true });
    practice.receive(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 'turn2', turnPlayerId: 'p2', swingKind: 'iron' });
    assert.equal(practice.play.press(), true);
    practice.sensors.push(ironSwing());
    assert.equal(practice.shots().length, 0);
    assert.match(practice.play.message, /^Practice · \d+%/);
});

test('power rises with the swing within each kind', () => {
    const cases = {
        putt: [10, 20, 30].map(a => arc(a)),
        iron: [25, 40, 60].map(a => swing({ amplitude: a, backMs: 600, downMs: 300, stillMs: 100 })),
        driver: [30, 50, 75].map(a => swing({ amplitude: a, backMs: 700, downMs: 300, stillMs: 100 }))
    };
    for (const [kind, swings] of Object.entries(cases)) {
        const powers = swings.map((samples) => {
            const { play, sensors, shots } = setup({ kind });
            play.press();
            sensors.push(samples);
            assert.equal(shots().length, 1, kind);
            return shots()[0].intent.power;
        });
        assert.ok(powers[0] < powers[1] && powers[1] < powers[2], `${kind}: ${powers}`);
    }
});

test('a mirrored grip gives the same power and a mirrored face', () => {
    for (const kind of ['putt', 'iron']) {
        const samples = kind === 'putt' ? arc(20) : ironSwing();
        const right = setup({ kind });
        right.play.press();
        right.sensors.push(samples.map(s => ({ ...s, y: s.x * 0.05 })));
        const left = setup({ kind });
        left.play.press();
        left.sensors.push(samples.map(s => ({ ...s, x: -s.x, y: -s.x * 0.05 })));
        const [r, l] = [right.shots()[0].intent, left.shots()[0].intent];
        assert.ok(Math.abs(r.power - l.power) < 1e-9, kind);
        assert.ok(Math.abs(r.directionOffset + l.directionOffset) < 1e-9, kind);
    }
});

test('the summary reads power, direction and club kind', () => {
    assert.equal(shotSummary({ power: 0.764, directionOffset: 0.2 }, 'iron'), '76% · Straight · Iron');
    assert.equal(shotSummary({ power: 0.5, directionOffset: -3.4 }, 'driver'), '50% · 3° left · Driver');
    assert.equal(shotSummary({ power: 1, directionOffset: 2 }, 'putt'), '100% · 2° right · Putting');
});

test('a club change waits for the host, and a new swing kind cancels an armed swing', () => {
    const { play, client, receive, sensors, shots } = setup({ kind: 'iron' });
    client.chooseClub('putter');
    assert.equal(play.press(), false);
    receive(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 'turn1', turnPlayerId: 'p1', club: 'iron7', swingKind: 'iron' });
    client.state.club = null;
    assert.equal(play.press(), true);
    receive(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 'turn1', turnPlayerId: 'p1', club: 'putter', swingKind: 'putt' });
    play.sync();
    assert.equal(play.armed(), false);
    sensors.push(ironSwing());
    assert.equal(shots().length, 0);
});

test('a live shot carries its sensor readings for the server log', () => {
    const { play, sensors, shots } = setup({ kind: 'driver' });
    play.press();
    sensors.push(swing({ amplitude: 80, backMs: 800, downMs: 400, stillMs: 100 }));
    const { swing: reading } = shots()[0];
    assert.equal(reading.kind, 'driver');
    assert.ok(Math.abs(reading.back - 80) < 3 && reading.speed > 400 && reading.raw > 0);
});

test('a Pro swing is recorded whole, hit or miss; an Arcade one is not', () => {
    const hit = setup({ mode: 'motion-pro', profile: proProfile });
    hit.play.press();
    hit.sensors.push(at(ironSwing(), 600));
    assert.equal(hit.shots().length, 1);
    const [first] = hit.traces();
    assert.equal(first.outcome, 'hit');
    assert.ok(first.profile.axis && first.read.speed > 0);
    assert.ok(hit.traces().flatMap(part => part.rows).length > 60);
    const miss = setup({ mode: 'motion-pro', profile: proProfile });
    miss.play.press();
    miss.play.release();
    assert.equal(miss.traces()[0].outcome, 'miss-through');
    const arcade = setup({ kind: 'iron' });
    arcade.play.press();
    arcade.sensors.push(ironSwing());
    assert.equal(arcade.traces().length, 0);
});
