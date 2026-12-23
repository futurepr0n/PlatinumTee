import test from 'node:test';
import assert from 'node:assert/strict';

import { HostSession } from '../../js/net/HostSession.js';
import { MSG, PROTOCOL_VERSION, encode } from '../../js/net/protocol.js';
import { CONTROL_MODES } from '../../js/shotControls/controlModes.js';
import { generateHoleLayout } from '../../js/course.js';
import { validateHole, validateBall } from '../../js/net/watchMessages.js';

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
        setCurrentClub(club) { this.club = club; },
        setDirection(value) { this.calls.push(['direction', value]); },
        takeShotFromIntent(intent) { this.calls.push(['shot', intent]); return true; },
        getBallSnapshot: () => ({ ...snapshot }),
        nextHole: () => true
    };
}

function setup({ now } = {}) {
    const sent = [];
    const bus = fakeBus();
    const game = fakeGame();
    const session = new HostSession({
        socket: { send: raw => sent.push(JSON.parse(raw)) },
        game,
        bus,
        ...(now ? { now } : {}),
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
    return { session, game, bus, sent, roster, shot, request, results, launches, lastUpdate, finishShot };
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
    assert.deepEqual(sent.filter(m => m.type === MSG.ROOM_STARTED), [{ type: MSG.ROOM_STARTED, payload: {} }]);
});

test('a server start the host cannot honour is reported back instead of wedging the room', () => {
    const { session, sent, roster } = setup();
    session.handleMessage(encode(MSG.ROOM_START, {}));
    assert.equal(sent.at(-1).type, MSG.ROOM_START_FAILED);

    roster([A]);
    session.holeInfo = null;
    assert.doesNotThrow(() => session.handleMessage(encode(MSG.ROOM_START, {})));
    assert.equal(sent.at(-1).type, MSG.ROOM_START_FAILED);
    assert.equal(session.phase, 'lobby');
    assert.equal(session.startHole(), false);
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

function seededHoleData(seed, currentHole) {
    const layout = generateHoleLayout(seed);
    return {
        currentHole,
        par: layout.par,
        distance: layout.distance,
        position: { x: layout.holePosition.x, y: 0, z: layout.holePosition.z },
        seed
    };
}

const watchMessages = (sent, type) => sent.filter(m => m.type === type).map(m => m.payload);

test('game:hole carries the seed, and that seed rebuilds an identical layout', () => {
    const { session, bus, sent, roster } = setup();
    bus.emit('holeDataUpdated', { holeData: seededHoleData(4242, 1) });
    session.handleMessage(encode(MSG.ROOM_CREATED, { code: 'ABCD' }));
    assert.equal(watchMessages(sent, MSG.GAME_HOLE).at(-1).balls.length, 0);

    roster([A, B]);
    session.startRound();
    const hole = watchMessages(sent, MSG.GAME_HOLE).at(-1);
    assert.deepEqual(validateHole(hole), hole);
    assert.equal(hole.seed, 4242);
    assert.equal(hole.hole, 1);
    assert.deepEqual(hole.tee, { x: 0, y: 0.1, z: 0 });
    assert.deepEqual(hole.balls, [{ playerId: 'a', x: 0, y: 0.1, z: 0 }, { playerId: 'b', x: 0, y: 0.1, z: 0 }]);

    const rebuilt = generateHoleLayout(hole.seed);
    assert.deepEqual(rebuilt, generateHoleLayout(4242));
    assert.equal(rebuilt.par, hole.par);
    assert.equal(rebuilt.distance, hole.yards);
    assert.equal(rebuilt.holePosition.x, hole.holePosition.x);
    assert.equal(rebuilt.holePosition.z, hole.holePosition.z);
});

test('game:hole carries the weather and wind so watchers see the same conditions', () => {
    const { session, bus, sent, roster } = setup();
    const sky = { azimuth: 200, elevation: 12, cloud: 1, rain: 0.9, snow: 0, visibility: 3500 };
    bus.emit('holeDataUpdated', { holeData: { ...seededHoleData(7, 1), sky } });
    bus.emit('windDataUpdated', { windData: { direction: 135, speed: 18 } });
    session.handleMessage(encode(MSG.ROOM_CREATED, { code: 'ABCD' }));
    roster([A]);
    session.startRound();
    const hole = validateHole(watchMessages(sent, MSG.GAME_HOLE).at(-1));
    assert.deepEqual(hole.sky, sky);
    assert.deepEqual(hole.wind, { direction: 135, speed: 18 });
});

test('each new hole sends a fresh game:hole with every ball back on the tee', async () => {
    const { session, bus, sent, roster, shot, finishShot } = setup();
    bus.emit('holeDataUpdated', { holeData: seededHoleData(1, 1) });
    session.requestNewHole = () => bus.emit('holeDataUpdated', { holeData: seededHoleData(2, 2) });
    roster([A]);
    session.startRound();
    shot('a', { power: 1 });
    await finishShot('holeComplete', { x: 1, z: -100, strokes: 1, holed: true });
    session.nextHole();

    const holes = watchMessages(sent, MSG.GAME_HOLE);
    assert.deepEqual(holes.map(hole => [hole.seed, hole.hole]), [[1, 1], [2, 2]]);
    assert.deepEqual(holes[1].balls, [{ playerId: 'a', x: 0, y: 0.1, z: 0 }]);
});

test('flight samples stream at about 15 Hz only in flight, then a rest sample and camera hints follow', async () => {
    let clock = 1000;
    const { session, bus, sent, roster, shot, finishShot, game } = setup({ now: () => clock });
    bus.emit('holeDataUpdated', { holeData: seededHoleData(9, 1) });
    roster([A, B]);
    session.startRound();
    assert.deepEqual(watchMessages(sent, MSG.GAME_CAMERA).at(-1), { mode: 'tee', playerId: 'a' });

    session.sampleFlight({ x: 0, y: 0.1, z: 0 }, 1000);
    assert.equal(watchMessages(sent, MSG.GAME_BALL).length, 0);

    shot('a', { power: 1 });
    assert.deepEqual(watchMessages(sent, MSG.GAME_CAMERA).at(-1), { mode: 'flight', playerId: 'a' });
    for (let frame = 0; frame <= 60; frame++) session.sampleFlight({ x: 0, y: 5, z: -frame }, 1000 + frame * 1000 / 60);
    const flight = watchMessages(sent, MSG.GAME_BALL);
    assert.ok(flight.length >= 14 && flight.length <= 16, `got ${flight.length} samples in one second`);
    assert.ok(flight.every(sample => validateBall(sample) && sample.playerId === 'a' && !sample.rest));
    assert.deepEqual(flight.map(sample => sample.seq), [...flight.map(sample => sample.seq)].sort((x, y) => x - y));

    clock = 2100;
    game.club = 'putter';
    await finishShot('shotComplete', { x: 3, y: 0.1, z: -150, strokes: 1, holed: false });
    const rest = watchMessages(sent, MSG.GAME_BALL).at(-1);
    assert.deepEqual(rest, { seq: flight.at(-1).seq + 1, t: 2100, playerId: 'a', x: 3, y: 0.1, z: -150, rest: true });
    assert.deepEqual(watchMessages(sent, MSG.GAME_CAMERA).at(-1), { mode: 'putting', playerId: 'b' });

    const count = watchMessages(sent, MSG.GAME_BALL).length;
    session.sampleFlight({ x: 9, y: 9, z: 9 }, 5000);
    assert.equal(watchMessages(sent, MSG.GAME_BALL).length, count);
});

test('the shooter\'s aim shows on the host and goes to watchers, and is cleared before the shot', () => {
    const { session, game, sent, roster, shot, lastUpdate } = setup();
    roster([A, B]);
    session.startRound();
    const { turnId } = lastUpdate();
    const aim = payload => session.handleMessage(encode(MSG.PLAYER_AIM, payload));
    aim({ playerId: 'a', turnId, aim: -12.5 });
    aim({ playerId: 'b', turnId, aim: 5 });
    aim({ playerId: 'a', turnId: 'old', aim: 5 });
    aim({ playerId: 'a', turnId, aim: 90 });
    assert.deepEqual(sent.filter(m => m.type === MSG.GAME_AIM).map(m => m.payload), [{ playerId: 'a', turnId, aim: -12.5 }]);
    assert.deepEqual(game.calls.filter(([kind]) => kind === 'direction'), [['direction', -12.5]]);

    shot('a', { power: 0.5, directionOffset: -12.5 });
    const [reset, fired] = game.calls.slice(-2);
    assert.deepEqual(reset, ['direction', 0], 'the previewed aim is not added to the shot twice');
    assert.equal(fired[1].directionOffset, -12.5);
});

test('only the shooter can switch club, and the update carries its swing kind on the same turn', () => {
    const { session, game, sent, roster, lastUpdate } = setup();
    roster([A, B]);
    session.startRound();
    const { turnId } = lastUpdate();
    const choose = payload => session.handleMessage(encode(MSG.PLAYER_CLUB, payload));
    choose({ playerId: 'b', turnId, club: 'putter' });
    choose({ playerId: 'a', turnId: 'old', club: 'putter' });
    choose({ playerId: 'a', turnId, club: 'constructor' });
    assert.equal(game.club, 'driver');

    choose({ playerId: 'a', turnId, club: 'iron7' });
    assert.equal(game.club, 'iron7');
    assert.deepEqual([lastUpdate().club, lastUpdate().swingKind, lastUpdate().turnId], ['iron7', 'iron', turnId]);
    choose({ playerId: 'a', turnId, club: 'putter' });
    assert.equal(sent.at(-1).payload.mode, 'putting');
});

test('updates carry the scorecard: the round, the pars so far and each finished hole', async () => {
    const { session, game, roster, shot, lastUpdate, finishShot } = setup();
    game.getRound = () => ({ first: 1, count: 9 });
    roster([A]);
    assert.deepEqual(lastUpdate().round, { first: 1, count: 9, pars: [4] });
    session.startRound();
    shot('a', { power: 0.8 });
    await finishShot('holeComplete', { x: 0, z: -100, strokes: 3, holed: true });
    assert.deepEqual([lastUpdate().round.pars, lastUpdate().standings[0].scores], [[4], [3]]);
    session.nextHole();
    assert.deepEqual([lastUpdate().hole, lastUpdate().round.pars, lastUpdate().standings[0].scores], [2, [4, 3], [3]]);
});

test('only the shooter may fly on the host screen, and the next turn ends it', () => {
    const { session, bus, roster, lastUpdate } = setup();
    const asked = [];
    bus.on('lookRequested', ({ held }) => asked.push(held));
    roster([A, B]);
    session.startRound();
    asked.length = 0;
    const look = (playerId, turnId, held) => session.handleMessage(encode(MSG.PLAYER_LOOK, { playerId, turnId, held }));
    look('b', lastUpdate().turnId, true);
    look('a', 'old', true);
    assert.deepEqual(asked, []);
    look('a', lastUpdate().turnId, true);
    roster([{ ...A, connected: false }, B]);
    assert.deepEqual(asked, [true, false]);
});

test('the shooter chooses the flag, and every screen is told', () => {
    const { session, game, roster, lastUpdate } = setup();
    let isIn = false;
    game.getFlag = () => ({ isIn, canChoose: true });
    game.setFlagIn = (next) => { isIn = next; return true; };
    roster([A, B]);
    session.startRound();
    assert.deepEqual(lastUpdate().flag, { isIn: false, canChoose: true });
    const ask = playerId => session.handleMessage(encode(MSG.PLAYER_FLAG, { playerId, turnId: lastUpdate().turnId, isIn: true }));
    ask('b');
    assert.equal(lastUpdate().flag.isIn, false);
    ask('a');
    assert.equal(lastUpdate().flag.isIn, true);
});

async function finishedRound() {
    const all = setup();
    all.roster([A, B]);
    all.session.startRound();
    for (const id of ['a', 'b']) {
        all.shot(id, { power: 1 });
        await all.finishShot('holeComplete', { x: 0, z: -100, strokes: id === 'a' ? 3 : 5, holed: true });
    }
    all.game.nextHole = () => false;
    all.session.nextHole();
    assert.equal(all.lastUpdate().phase, 'round-complete');
    return all;
}

test('a finished round goes on with the same card once the game has more holes', async () => {
    const { session, game, lastUpdate } = await finishedRound();
    assert.equal(session.keepPlaying(), false);
    game.nextHole = () => true;
    assert.equal(session.keepPlaying(), true);
    assert.equal(lastUpdate().phase, 'aiming');
    assert.deepEqual(lastUpdate().standings.map(({ total }) => total), [3, 5]);
    assert.equal(session.keepPlaying(), false);
});

test('a new round puts the room back in its lobby with the same players and clean cards', async () => {
    const { session, sent, lastUpdate } = await finishedRound();
    assert.equal(session.reopen(), true);
    assert.ok(sent.some(message => message.type === MSG.ROOM_REOPENED));
    assert.equal(lastUpdate().phase, 'lobby');
    assert.deepEqual(lastUpdate().standings.map(({ name, total, scores }) => [name, total, scores]), [['Ann', 0, []], ['Bob', 0, []]]);
    assert.equal(session.reopen(), false);
    assert.equal(session.startRound(), true);
    assert.equal(lastUpdate().turnPlayerId, 'a');
});

test('the captain\'s choice counts only after a round, and only if it makes sense', async () => {
    const { session } = await finishedRound();
    const chosen = [];
    session.onNext = next => chosen.push(next);
    const choose = payload => session.handleMessage(encode(MSG.ROOM_NEXT, payload));
    choose({ action: 'more', holes: 99 });
    choose({ action: 'more', holes: 3 });
    session.reopen();
    choose({ action: 'more', holes: 3 });
    assert.deepEqual(chosen, [{ action: 'more', holes: 3 }]);
});
