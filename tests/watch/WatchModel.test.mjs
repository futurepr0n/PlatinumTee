import test from 'node:test';
import assert from 'node:assert/strict';

import { WatchModel } from '../../js/watch/WatchModel.js';
import { overlayLines } from '../../js/watch/overlay.js';
import { MSG } from '../../js/net/protocol.js';

const hole = (seed, number, balls) => ({
    seed,
    hole: number,
    par: 4,
    yards: 320,
    tee: { x: 0, y: 0.1, z: 0 },
    holePosition: { x: 2, y: 0, z: -160 },
    balls
});
const tee = playerId => ({ playerId, x: 0, y: 0.1, z: 0 });

test('a new hole places every ball; a repeated hole keeps flights and rests already received', () => {
    const model = new WatchModel();
    assert.equal(model.handle(MSG.GAME_HOLE, hole(5, 1, [tee('a'), tee('b')]), 0), 'hole');
    assert.deepEqual(model.positions(0).get('b'), { x: 0, y: 0.1, z: 0, rest: true, holed: false });

    model.handle(MSG.GAME_BALL, { seq: 3, t: 900, playerId: 'a', x: 4, y: 0.1, z: -80, rest: true }, 10);
    assert.equal(model.handle(MSG.GAME_HOLE, hole(5, 1, [tee('a'), tee('b')]), 20), null);
    assert.equal(model.positions(20).get('a').z, -80);

    assert.equal(model.handle(MSG.GAME_HOLE, hole(6, 2, [tee('a')]), 30), 'hole');
    assert.equal(model.positions(30).get('a').z, 0);
    assert.equal(model.positions(30).has('b'), false);
});

test('invalid watch messages are ignored and camera hints wait for the playback delay', () => {
    const model = new WatchModel({ delayMs: 100 });
    assert.equal(model.handle(MSG.GAME_HOLE, { seed: 'x' }, 0), null);
    assert.equal(model.handle(MSG.GAME_BALL, { seq: 1, t: 0, playerId: 'a', x: Infinity, y: 0, z: 0 }, 0), null);
    assert.equal(model.handle(MSG.GAME_CAMERA, { mode: 'spin' }, 0), null);

    assert.equal(model.handle(MSG.GAME_CAMERA, { mode: 'flight', playerId: 'a' }, 1000), 'camera');
    assert.equal(model.dueCamera(1050), null);
    assert.equal(model.dueCamera(1100).mode, 'flight');
});

test('players keep a distinct colour in the order they appear', () => {
    const model = new WatchModel();
    model.handle(MSG.GAME_HOLE, hole(5, 1, [tee('a'), tee('b')]), 0);
    assert.notEqual(model.colorOf('a'), model.colorOf('b'));
});

test('overlay shows hole, whose turn with club and yards, and standings', () => {
    const lines = overlayLines({
        phase: 'aiming',
        turnPlayerName: 'Ann',
        club: 'iron7',
        yardsRemaining: 152,
        standings: [{ id: 'a', name: 'Ann', total: 9, toPar: 1, strokes: 2 }, { id: 'b', name: 'Bob', total: 8, toPar: 0, strokes: 0 }]
    }, hole(5, 3, []));

    assert.equal(lines.heading, 'Hole 3 · Par 4 · 320 yds');
    assert.equal(lines.turn, 'Ann to play · 7 Iron · 152 yds to go');
    assert.deepEqual(lines.standings.map(s => s.text), ['Ann  9 (+1) · 2 this hole', 'Bob  8 (E)']);
    assert.equal(overlayLines({ phase: 'in-flight', turnPlayerName: 'Bob' }, null).turn, "Bob's ball in flight");
    assert.equal(overlayLines(null, null).turn, 'Connecting to the round');
    assert.equal(overlayLines(null, null, { phase: 'lobby' }).turn, 'Waiting for the round to start');
});

test('the aim applies only to the turn it was sent for', () => {
    const model = new WatchModel();
    assert.equal(model.currentAim(), null);
    model.handle(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 't1', turnPlayerId: 'a' }, 0);
    assert.deepEqual(model.currentAim(), { playerId: 'a', aim: 0 });
    assert.equal(model.handle(MSG.GAME_AIM, { playerId: 'a', turnId: 't1', aim: 12 }, 0), 'aim');
    assert.equal(model.handle(MSG.GAME_AIM, { playerId: 'a', turnId: 't1', aim: NaN }, 0), null);
    assert.deepEqual(model.currentAim(), { playerId: 'a', aim: 12 });
    model.handle(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 't2', turnPlayerId: 'b' }, 0);
    assert.deepEqual(model.currentAim(), { playerId: 'b', aim: 0 });
    model.handle(MSG.GAME_UPDATE, { phase: 'in-flight', turnId: 't2', turnPlayerId: 'b' }, 0);
    assert.equal(model.currentAim(), null);
});
