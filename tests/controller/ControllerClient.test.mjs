import test from 'node:test';
import assert from 'node:assert/strict';

import { ControllerClient, SHOT_ACK_TIMEOUT_MS } from '../../js/controller/ControllerClient.js';
import { MSG, PROTOCOL_VERSION, encode } from '../../js/net/protocol.js';

function memoryStorage() {
    const data = new Map();
    return {
        getItem: key => data.get(key) ?? null,
        setItem: (key, value) => data.set(key, value),
        removeItem: key => data.delete(key)
    };
}

function setup(storage = memoryStorage()) {
    const sent = [];
    let ids = 0;
    const client = new ControllerClient({ storage, createId: () => `id${++ids}` });
    client.attach({ send: raw => sent.push(JSON.parse(raw)) });
    const receive = (type, payload) => client.handleMessage(encode(type, payload));
    return { client, sent, storage, receive };
}

test('fresh phone shows the join form, joins, and remembers its token', () => {
    const { client, sent, storage, receive } = setup();
    client.handleOpen();
    assert.equal(client.state.status, 'joining');

    client.join('abcd', 'Ann');
    assert.deepEqual(sent[0], { type: MSG.PLAYER_JOIN, payload: { code: 'abcd', name: 'Ann', version: PROTOCOL_VERSION } });

    receive(MSG.PLAYER_WELCOME, { playerId: 'p1', token: 't1', code: 'ABCD', name: 'Ann' });
    assert.equal(client.state.status, 'joined');
    assert.deepEqual(JSON.parse(storage.getItem('platinumtee:session')), { code: 'ABCD', token: 't1' });
});

test('a phone with a saved session rejoins automatically, and falls back to the form if rejected', () => {
    const storage = memoryStorage();
    storage.setItem('platinumtee:session', JSON.stringify({ code: 'ABCD', token: 't1' }));
    const { client, sent, receive } = setup(storage);

    client.handleOpen();
    assert.deepEqual(sent[0], { type: MSG.PLAYER_REJOIN, payload: { code: 'ABCD', token: 't1', version: PROTOCOL_VERSION } });

    receive(MSG.ERROR, { code: 'INVALID_TOKEN' });
    assert.equal(client.state.status, 'joining');
    assert.equal(client.state.error, 'INVALID_TOKEN');
    assert.equal(storage.getItem('platinumtee:session'), null);
});

test('shots are only sent on my turn and only once per turn', () => {
    const { client, sent, receive } = setup();
    receive(MSG.PLAYER_WELCOME, { playerId: 'p1', token: 't1', code: 'ABCD', name: 'Ann' });

    receive(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 't1', turnPlayerId: 'p2' });
    assert.equal(client.sendShot({ power: 1 }, 'trackball'), false);

    receive(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 't2', turnPlayerId: 'p1' });
    assert.equal(client.isMyTurn(), true);
    assert.equal(client.sendShot(null, 'trackball'), false);
    assert.equal(client.sendShot({ power: 1 }, 'trackball'), true);
    assert.equal(client.sendShot({ power: 1 }, 'trackball'), false);
    const shots = sent.filter(m => m.type === MSG.PLAYER_SHOT);
    assert.equal(shots.length, 1);
    assert.deepEqual(shots[0].payload, { turnId: 't2', shotId: 'id1', mode: 'trackball', intent: { power: 1 } });
    assert.deepEqual(client.state.shot, { turnId: 't2', shotId: 'id1', status: 'pending', reason: null });
});

test('room closing clears the saved session and disconnects mark reconnecting', () => {
    const { client, storage, receive } = setup();
    receive(MSG.PLAYER_WELCOME, { playerId: 'p1', token: 't1', code: 'ABCD', name: 'Ann' });

    client.handleDisconnect();
    assert.equal(client.state.status, 'reconnecting');

    receive(MSG.ROOM_CLOSED, {});
    assert.equal(client.state.status, 'closed');
    assert.equal(storage.getItem('platinumtee:session'), null);
    client.handleDisconnect();
    assert.equal(client.state.status, 'closed');
});

test('works when storage is unavailable', () => {
    const client = new ControllerClient({ storage: null });
    client.attach({ send: () => {} });
    assert.doesNotThrow(() => client.handleOpen());
    assert.doesNotThrow(() => client.handleMessage(encode(MSG.PLAYER_WELCOME, { playerId: 'p', token: 't', code: 'ABCD', name: 'A' })));
});

function timedSetup() {
    const timers = [];
    const cleared = [];
    const sent = [];
    let ids = 0;
    const client = new ControllerClient({
        storage: memoryStorage(),
        createId: () => `id${++ids}`,
        setTimer: (fn, ms) => { const timer = { fn, ms }; timers.push(timer); return timer; },
        clearTimer: timer => cleared.push(timer)
    });
    client.attach({ send: raw => sent.push(JSON.parse(raw)) });
    const receive = (type, payload) => client.handleMessage(encode(type, payload));
    receive(MSG.PLAYER_WELCOME, { playerId: 'p1', token: 't1', code: 'ABCD', name: 'Ann' });
    receive(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 'turn1', turnPlayerId: 'p1' });
    const shots = () => sent.filter(m => m.type === MSG.PLAYER_SHOT);
    return { client, sent, shots, timers, cleared, receive };
}

test('a lost acknowledgment asks for state and never restores the turn or resends', () => {
    const { client, sent, shots, timers } = timedSetup();
    assert.equal(client.sendShot({ power: 1 }, 'classic'), true);
    assert.equal(client.isMyTurn(), false);
    assert.equal(timers.length, 1);
    assert.equal(timers[0].ms, SHOT_ACK_TIMEOUT_MS);

    timers[0].fn();
    assert.equal(sent.at(-1).type, MSG.STATE_REQUEST);
    assert.equal(client.isMyTurn(), false);
    assert.equal(client.state.shot.status, 'pending');
    assert.equal(client.sendShot({ power: 1 }, 'classic'), false);
    assert.equal(shots().length, 1);
});

test('an unrelated broadcast on the same turn does not rearm a pending shot', () => {
    const { client, receive, cleared, timers } = timedSetup();
    client.sendShot({ power: 1 }, 'classic');
    receive(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 'turn1', turnPlayerId: 'p1', standings: [] });
    assert.equal(client.state.shot.status, 'pending');
    assert.equal(client.isMyTurn(), false);
    assert.deepEqual(cleared, []);
    assert.equal(timers.length, 1);
});

test('only a matching result resolves the shot', () => {
    const { client, receive, cleared, timers } = timedSetup();
    client.sendShot({ power: 1 }, 'classic');
    receive(MSG.SHOT_RESULT, { turnId: 'turn1', shotId: 'other', status: 'accepted' });
    assert.equal(client.state.shot.status, 'pending');

    receive(MSG.SHOT_RESULT, { turnId: 'turn1', shotId: 'id1', status: 'accepted' });
    assert.equal(client.state.shot.status, 'accepted');
    assert.deepEqual(cleared, [timers[0]]);
    assert.equal(client.isMyTurn(), false);
});

test('a rejected shot can be retried with a new shotId on the same turn', () => {
    const { client, receive, shots } = timedSetup();
    client.sendShot({ power: 1 }, 'classic');
    receive(MSG.SHOT_RESULT, { turnId: 'turn1', shotId: 'id1', status: 'rejected', reason: 'RATE_LIMITED' });
    assert.equal(client.state.shot.status, 'rejected');
    assert.equal(client.state.shot.reason, 'RATE_LIMITED');
    assert.equal(client.isMyTurn(), true);
    assert.equal(client.sendShot({ power: 0.8 }, 'classic'), true);
    assert.equal(shots()[1].payload.shotId, 'id2');
});

test('an authoritative turn change clears the shot', () => {
    const { client, receive, cleared, timers } = timedSetup();
    client.sendShot({ power: 1 }, 'classic');
    receive(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 'turn2', turnPlayerId: 'p1' });
    assert.equal(client.state.shot, null);
    assert.deepEqual(cleared, [timers[0]]);
    assert.equal(client.isMyTurn(), true);
});

test('disconnect clears stale state and the pending timer; rearming needs fresh state', () => {
    const { client, timers, cleared, receive } = timedSetup();
    client.sendShot({ power: 1 }, 'classic');
    client.handleDisconnect();
    assert.deepEqual(cleared, [timers[0]]);
    assert.equal(client.state.update, null);
    assert.equal(client.isMyTurn(), false);

    receive(MSG.PLAYER_WELCOME, { playerId: 'p1', token: 't1', code: 'ABCD', name: 'Ann' });
    assert.equal(client.isMyTurn(), false);
    receive(MSG.SHOT_RESULT, { turnId: 'turn1', shotId: 'id1', status: 'accepted' });
    receive(MSG.GAME_UPDATE, { phase: 'in-flight', turnId: 'turn1', turnPlayerId: 'p1' });
    assert.equal(client.state.shot.status, 'accepted');
    assert.equal(client.isMyTurn(), false);
});

test('a protocol version mismatch asks the player to reload', () => {
    const { client, receive } = timedSetup();
    receive(MSG.ERROR, { code: 'VERSION_MISMATCH' });
    assert.equal(client.state.status, 'outdated');
    assert.equal(client.isMyTurn(), false);
});
