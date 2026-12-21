import test from 'node:test';
import assert from 'node:assert/strict';

import { HostSession } from '../../js/net/HostSession.js';
import { MSG, PROTOCOL_VERSION, encode } from '../../js/net/protocol.js';
import { CONTROL_MODES } from '../../js/shotControls/controlModes.js';

function fakeBus() {
    const handlers = {};
    return {
        on(event, fn) { (handlers[event] ??= []).push(fn); },
        emit(event, data) { (handlers[event] ?? []).forEach(fn => fn(data)); }
    };
}

function fakeGame() {
    let snapshot = { x: 0, y: 0.1, z: 0, strokes: 0, holed: false };
    return {
        calls: [],
        club: 'driver',
        getCurrentClub() { return this.club; },
        land(next) { snapshot = { ...snapshot, ...next }; },
        setControlMode(mode) { this.calls.push(['mode', mode]); return true; },
        loadBallSnapshot(next) { this.calls.push(['load', next]); snapshot = { ...snapshot, ...next, holed: false }; return true; },
        takeShotFromIntent(intent) { this.calls.push(['shot', intent]); return true; },
        getBallSnapshot: () => ({ ...snapshot }),
        nextHole: () => true
    };
}

function setup() {
    const sent = [];
    const bus = fakeBus();
    const game = fakeGame();
    const session = new HostSession({
        socket: { send: raw => sent.push(JSON.parse(raw)) },
        game,
        bus,
        requestNewHole: () => bus.emit('holeDataUpdated', { holeData: { currentHole: 2, par: 3, position: { x: 0, y: 0, z: -50 } } })
    });
    bus.emit('holeDataUpdated', { holeData: { currentHole: 1, par: 4, position: { x: 0, y: 0, z: -100 } } });
    const roster = players => session.handleMessage(encode(MSG.ROOM_PLAYERS, { players }));
    let shotCount = 0;
    const lastUpdate = () => sent.filter(m => m.type === MSG.GAME_UPDATE).at(-1)?.payload;
    const request = (playerId, payload) => session.handleMessage(encode(MSG.PLAYER_SHOT, { playerId, ...payload }));
    const shot = (playerId, intent, overrides = {}) => request(playerId, {
        turnId: lastUpdate()?.turnId,
        shotId: `s${++shotCount}`,
        mode: 'trackball',
        intent,
        ...overrides
    });
    const results = () => sent.filter(m => m.type === MSG.SHOT_RESULT).map(m => m.payload);
    const launches = () => game.calls.filter(([kind]) => kind === 'shot').length;
    const finishShot = async (event, landing) => {
        game.land(landing);
        bus.emit(event, {});
        await Promise.resolve();
    };
    return { session, game, sent, roster, shot, request, results, launches, lastUpdate, finishShot };
}

const A = { id: 'a', name: 'Ann', connected: true };
const B = { id: 'b', name: 'Bob', connected: true };

test('open asks the server for a room', () => {
    const { session, sent } = setup();
    session.open();
    assert.deepEqual(sent[0], { type: MSG.HOST_CREATE, payload: { version: PROTOCOL_VERSION } });
});

test('startRound switches to remote control and gives the first player the tee', () => {
    const { session, game, roster, lastUpdate } = setup();
    roster([A, B]);
    assert.equal(session.startRound(), true);

    assert.deepEqual(game.calls[0], ['mode', CONTROL_MODES.REMOTE]);
    assert.equal(game.calls[1][0], 'load');
    assert.equal(lastUpdate().phase, 'aiming');
    assert.equal(lastUpdate().turnPlayerId, 'a');
    assert.equal(lastUpdate().turnPlayerName, 'Ann');
});

test('only the current player can shoot, and garbage intents never fire', () => {
    const { session, game, roster, shot, results, launches, lastUpdate } = setup();
    roster([A, B]);
    session.startRound();
    const { turnId } = lastUpdate();

    shot('b', { power: 1 });
    assert.equal(launches(), 0);
    assert.equal(results().at(-1).status, 'rejected');
    assert.equal(results().at(-1).reason, 'NOT_YOUR_TURN');

    for (const intent of [null, 'x', {}, { power: 0 }, { power: 2 }, { power: 0.5, curve: 'left' }]) {
        assert.doesNotThrow(() => shot('a', intent));
        assert.equal(results().at(-1).reason, 'INVALID_SHOT');
    }
    assert.equal(launches(), 0);

    shot('a', { power: 0.6, source: 'classic-meter' });
    const fired = game.calls.find(([kind]) => kind === 'shot')[1];
    assert.equal(fired.source, CONTROL_MODES.REMOTE);
    assert.equal(fired.power, 0.6);
    assert.deepEqual(results().at(-1), { playerId: 'a', turnId, shotId: 's8', status: 'accepted' });
});

test('after a shot lands the next player tees off, and holing out by all ends the hole', async () => {
    const { session, roster, shot, lastUpdate, finishShot } = setup();
    roster([A, B]);
    session.startRound();

    shot('a', { power: 0.8 });
    assert.equal(lastUpdate().phase, 'in-flight');
    await finishShot('holeComplete', { x: 0, z: -100, strokes: 1, holed: true });
    assert.equal(lastUpdate().turnPlayerId, 'b');

    shot('b', { power: 0.8 });
    await finishShot('holeComplete', { x: 0, z: -100, strokes: 1, holed: true });
    assert.equal(lastUpdate().phase, 'hole-complete');
    assert.deepEqual(lastUpdate().standings.map(s => s.toPar), [-3, -3]);
});

test('turn passes on when the current player drops; empty room waits then resumes', () => {
    const { session, roster, lastUpdate } = setup();
    roster([A, B]);
    session.startRound();

    roster([{ ...A, connected: false }, B]);
    assert.equal(lastUpdate().turnPlayerId, 'b');

    roster([{ ...A, connected: false }, { ...B, connected: false }]);
    assert.equal(lastUpdate().phase, 'waiting');

    roster([A, { ...B, connected: false }]);
    assert.equal(lastUpdate().phase, 'aiming');
    assert.equal(lastUpdate().turnPlayerId, 'a');
});

test('nextHole starts the following hole, or ends the round after the last one', async () => {
    const { session, game, roster, shot, lastUpdate, finishShot } = setup();
    roster([A]);
    session.startRound();
    shot('a', { power: 1 });
    await finishShot('holeComplete', { x: 0, z: -100, strokes: 1, holed: true });

    session.nextHole();
    assert.equal(lastUpdate().hole, 2);
    assert.equal(lastUpdate().phase, 'aiming');

    shot('a', { power: 1 });
    await finishShot('holeComplete', { x: 0, z: -50, strokes: 1, holed: true });
    game.nextHole = () => false;
    session.nextHole();
    assert.equal(lastUpdate().phase, 'round-complete');
});

test('startRound needs at least one connected player and only works from the lobby', () => {
    const { session, roster } = setup();
    assert.equal(session.startRound(), false);
    roster([A]);
    assert.equal(session.startRound(), true);
    assert.equal(session.startRound(), false);
});

test('removing the current shooter from the roster passes the turn', () => {
    const { session, roster, lastUpdate } = setup();
    roster([A, B]);
    session.startRound();
    assert.equal(lastUpdate().turnPlayerId, 'a');
    roster([B]);
    assert.equal(lastUpdate().phase, 'aiming');
    assert.equal(lastUpdate().turnPlayerId, 'b');
});

test('room:created join details are exposed in the view', () => {
    const { session } = setup();
    session.handleMessage(encode(MSG.ROOM_CREATED, { code: 'ABCD', joinHosts: ['192.168.1.5:8000'], publicOrigin: 'https://platinumtee.futurepr0n.com', lanOnly: false }));
    assert.deepEqual(session.view().joinHosts, ['192.168.1.5:8000']);
    assert.equal(session.view().code, 'ABCD');
    assert.equal(session.view().publicOrigin, 'https://platinumtee.futurepr0n.com');

    session.handleMessage(encode(MSG.ROOM_CREATED, { code: 'ABCD', publicOrigin: 'javascript:alert(1)' }));
    assert.equal(session.view().publicOrigin, null);
});

test('the host-screen start asks the server, and the server-approved start begins the round', () => {
    const { session, sent, roster, lastUpdate } = setup();
    roster([A]);
    session.requestStart();
    assert.deepEqual(sent.at(-1), { type: MSG.ROOM_START, payload: {} });
    assert.equal(session.phase, 'lobby');

    session.handleMessage(encode(MSG.ROOM_START, {}));
    assert.equal(lastUpdate().phase, 'aiming');
});

test('room:state gives the captain, spectator count and modes to the view and standings', () => {
    const { session, roster, lastUpdate } = setup();
    roster([{ ...A, captain: true, mode: 'classic' }, B]);
    session.handleMessage(encode(MSG.ROOM_STATE, { phase: 'lobby', captainId: 'a', captainName: 'Ann', players: [], spectators: 2 }));
    assert.equal(session.view().captainName, 'Ann');
    assert.equal(session.view().spectators, 2);
    assert.deepEqual(session.view().players.map(p => p.mode), ['classic', 'trackball']);
    session.startRound();
    assert.equal(lastUpdate().standings[0].mode, 'classic');
});

test('a throw while beginning the next turn parks the session in waiting', async () => {
    const { session, game, roster, shot, lastUpdate, finishShot } = setup();
    roster([A, B]);
    session.startRound();
    shot('a', { power: 1 });
    const original = game.loadBallSnapshot;
    let thrown = false;
    game.loadBallSnapshot = function (...args) {
        if (!thrown) { thrown = true; throw new Error('boom'); }
        return original.apply(this, args);
    };
    const realError = console.error;
    console.error = () => {};
    try {
        await finishShot('shotComplete', { x: 0, z: -30, strokes: 1, holed: false });
    } finally {
        console.error = realError;
    }
    assert.equal(lastUpdate().phase, 'waiting');
    roster([A, B]);
    assert.equal(lastUpdate().phase, 'aiming');
});

test('each aiming opportunity gets a fresh turnId with club, swing kind and yards remaining', async () => {
    const { session, game, roster, shot, lastUpdate, finishShot } = setup();
    roster([A]);
    session.startRound();
    const first = lastUpdate();
    assert.match(first.turnId, /^[A-Za-z0-9_-]+$/);
    assert.equal(first.club, 'driver');
    assert.equal(first.swingKind, 'driver');
    assert.equal(first.yardsRemaining, 200);

    roster([A]);
    assert.equal(lastUpdate().turnId, first.turnId);

    shot('a', { power: 0.5 });
    assert.equal(lastUpdate().turnId, first.turnId);
    game.club = 'putter';
    await finishShot('shotComplete', { x: 0, z: -95, strokes: 1, holed: false });
    const second = lastUpdate();
    assert.equal(second.turnPlayerId, 'a');
    assert.notEqual(second.turnId, first.turnId);
    assert.equal(second.swingKind, 'putt');
    assert.equal(second.yardsRemaining, 10);
});

test('a strike carrying an old turnId cannot count on the same player\'s next turn', async () => {
    const { session, roster, shot, results, launches, lastUpdate, finishShot } = setup();
    roster([A]);
    session.startRound();
    const oldTurn = lastUpdate().turnId;
    shot('a', { power: 0.5 });
    await finishShot('shotComplete', { x: 0, z: -60, strokes: 1, holed: false });

    shot('a', { power: 0.5 }, { turnId: oldTurn });
    assert.equal(launches(), 1);
    assert.equal(results().at(-1).reason, 'STALE_TURN');
    assert.equal(results().at(-1).turnId, oldTurn);
});

test('a duplicate shotId returns the cached result without replaying physics', () => {
    const { session, roster, request, results, launches, lastUpdate } = setup();
    roster([A]);
    session.startRound();
    const payload = { turnId: lastUpdate().turnId, shotId: 'dup', mode: 'classic', intent: { power: 0.7 } };
    request('a', payload);
    request('a', payload);
    assert.equal(launches(), 1);
    assert.equal(results().length, 2);
    assert.deepEqual(results()[0], results()[1]);
    assert.equal(results()[0].status, 'accepted');
});

test('a shot the game refuses is reported as rejected', () => {
    const { session, game, roster, shot, results } = setup();
    roster([A]);
    session.startRound();
    game.takeShotFromIntent = () => false;
    shot('a', { power: 0.5 });
    assert.equal(results().at(-1).status, 'rejected');
    assert.equal(results().at(-1).reason, 'NOT_READY');
    assert.equal(session.phase, 'aiming');
});

test('shots outside the aiming phase are rejected', () => {
    const { session, roster, shot, results, launches } = setup();
    roster([A]);
    shot('a', { power: 0.5 }, { turnId: 'nothing' });
    assert.equal(launches(), 0);
    assert.equal(results().at(-1).status, 'rejected');
});
