import test from 'node:test';
import assert from 'node:assert/strict';

import { RoomRegistry } from '../../server/RoomRegistry.js';

function setup(options) {
    const registry = new RoomRegistry(options);
    const code = registry.createRoom('host-conn');
    return { registry, code };
}

test('players join a room by code and appear in the public roster', () => {
    const { registry, code } = setup();
    const result = registry.joinRoom(code.toLowerCase(), 'p1-conn', 'Ann');

    assert.equal(result.player.name, 'Ann');
    assert.deepEqual(registry.publicPlayers(result.room), [
        { id: result.player.id, name: 'Ann', connected: true, captain: true, mode: 'trackball' }
    ]);
    assert.equal(registry.lookup('p1-conn').role, 'player');
});

test('join rejects unknown rooms, bad names and duplicate connections', () => {
    const { registry, code } = setup({ maxPlayers: 1 });
    assert.deepEqual(registry.joinRoom('ZZZZ', 'x', 'Ann'), { error: 'ROOM_NOT_FOUND' });
    assert.deepEqual(registry.joinRoom(code, 'x', '  '), { error: 'INVALID_NAME' });
    registry.joinRoom(code, 'p1', 'Ann');
    assert.equal(registry.createRoom('p1'), null);
});

test('a dropped player keeps their slot and can rejoin with their token', () => {
    const { registry, code } = setup();
    const { player } = registry.joinRoom(code, 'p1-old', 'Ann');

    const left = registry.leave('p1-old');
    assert.equal(left.role, 'player');
    assert.equal(player.connected, false);

    assert.deepEqual(registry.rejoinRoom(code, 'p1-new', 'wrong'), { error: 'INVALID_TOKEN' });
    const rejoined = registry.rejoinRoom(code, 'p1-new', player.token);
    assert.equal(rejoined.player.id, player.id);
    assert.equal(rejoined.player.connected, true);
    assert.equal(registry.lookup('p1-new').playerId, player.id);
});

test('a late close from a replaced connection does not disconnect the player', () => {
    const { registry, code } = setup();
    const { player } = registry.joinRoom(code, 'old', 'Ann');
    registry.rejoinRoom(code, 'new', player.token);

    assert.equal(registry.leave('old'), null);
    assert.equal(player.connected, true);
});

test('host leaving deletes the room and forgets every player connection', () => {
    const { registry, code } = setup();
    registry.joinRoom(code, 'p1', 'Ann');

    assert.equal(registry.leave('host-conn').role, 'host');
    assert.equal(registry.lookup('p1'), null);
    assert.deepEqual(registry.joinRoom(code, 'p2', 'Bob'), { error: 'ROOM_NOT_FOUND' });
});

test('a connection already in a room cannot rejoin another slot', () => {
    const { registry, code } = setup();
    const { player: ann } = registry.joinRoom(code, 'p1', 'Ann');
    const { player: bob } = registry.joinRoom(code, 'p2', 'Bob');

    assert.deepEqual(registry.rejoinRoom(code, 'p2', ann.token), { error: 'ALREADY_IN_ROOM' });
    assert.equal(bob.connected, true);
    assert.equal(bob.connId, 'p2');
    assert.equal(ann.connId, 'p1');

    assert.deepEqual(registry.rejoinRoom(code, 'host-conn', ann.token), { error: 'ALREADY_IN_ROOM' });
    assert.equal(registry.leave('host-conn').role, 'host');
    assert.equal(registry.lookup('p1'), null);
});

test('joinRoom rejects a connection that is already in a room', () => {
    const { registry, code } = setup();
    registry.joinRoom(code, 'p1', 'Ann');
    assert.deepEqual(registry.joinRoom(code, 'p1', 'Ann again'), { error: 'ALREADY_IN_ROOM' });
});

test('a full room evicts a disconnected player for a newcomer and voids the old token', () => {
    const { registry, code } = setup({ maxPlayers: 2 });
    const { player: ann } = registry.joinRoom(code, 'p1', 'Ann');
    registry.joinRoom(code, 'p2', 'Bob');
    registry.leave('p1');

    const result = registry.joinRoom(code, 'p3', 'Cy');
    assert.equal(result.player.name, 'Cy');
    assert.deepEqual(registry.publicPlayers(result.room).map(p => p.name), ['Bob', 'Cy']);
    assert.deepEqual(registry.rejoinRoom(code, 'p4', ann.token), { error: 'INVALID_TOKEN' });
});

test('a named joiner beyond the cap becomes a spectator with ROOM_FULL as the reason', () => {
    const { registry, code } = setup();
    ['Ann', 'Bob', 'Cy', 'Di'].forEach((name, i) => registry.joinRoom(code, `p${i}`, name));
    const fifth = registry.joinRoom(code, 'p5', 'Ed');
    assert.equal(fifth.spectator, true);
    assert.equal(fifth.reason, 'ROOM_FULL');
    assert.equal(fifth.player, undefined);
    assert.equal(registry.lookup('p5').role, 'spectator');
    assert.equal(registry.publicPlayers(fifth.room).length, 4);
});

test('the first registered player is captain, and later players are not', () => {
    const { registry, code } = setup();
    registry.joinSpectator(code, 's1');
    const { player: ann, room } = registry.joinRoom(code, 'p1', 'Ann');
    const { player: bob } = registry.joinRoom(code, 'p2', 'Bob');
    assert.equal(room.captainId, ann.id);
    assert.deepEqual(registry.publicPlayers(room).map(p => p.captain), [true, false]);
    assert.equal(bob.id === room.captainId, false);
});

test('ghost eviction happens only in the lobby; joins after start become spectators', () => {
    const { registry, code } = setup({ maxPlayers: 2 });
    const { player: ann } = registry.joinRoom(code, 'p1', 'Ann');
    registry.joinRoom(code, 'p2', 'Bob');
    assert.deepEqual(registry.startRound('p1'), { room: registry.findRoom(code) });
    registry.confirmStart('host-conn');
    registry.leave('p2');

    const late = registry.joinRoom(code, 'p3', 'Cy');
    assert.equal(late.spectator, true);
    assert.equal(late.reason, 'ROUND_STARTED');
    assert.deepEqual(registry.publicPlayers(late.room).map(p => p.name), ['Ann', 'Bob']);
    assert.equal(registry.rejoinRoom(code, 'p2b', [...late.room.players.values()][1].token).player.name, 'Bob');
    assert.equal(ann.connected, true);
});

test('only the captain or the host can start, once, with a connected player', () => {
    const { registry, code } = setup();
    assert.deepEqual(registry.startRound('host-conn'), { error: 'NO_PLAYERS' });
    registry.joinRoom(code, 'p1', 'Ann');
    registry.joinRoom(code, 'p2', 'Bob');
    registry.joinSpectator(code, 's1');
    assert.deepEqual(registry.startRound('p2'), { error: 'NOT_CAPTAIN' });
    assert.deepEqual(registry.startRound('s1'), { error: 'NOT_CAPTAIN' });
    assert.deepEqual(registry.startRound('stranger'), { error: 'NOT_IN_ROOM' });
    assert.equal(registry.startRound('p1').room.phase, 'lobby');
    assert.deepEqual(registry.startRound('host-conn'), { error: 'START_PENDING' });
    assert.equal(registry.confirmStart('host-conn').room.phase, 'playing');
    assert.deepEqual(registry.startRound('host-conn'), { error: 'ALREADY_STARTED' });
});

test('a start stays pending until the host confirms or reports failure, and only the host may answer', () => {
    let clock = 0;
    const { registry, code } = setup({ now: () => clock, startTimeoutMs: 10_000 });
    registry.joinRoom(code, 'p1', 'Ann');
    assert.deepEqual(registry.confirmStart('host-conn'), { error: 'NO_PENDING_START' });
    registry.startRound('p1');
    assert.deepEqual(registry.confirmStart('p1'), { error: 'NOT_HOST' });

    const failed = registry.failStart('host-conn');
    assert.equal(failed.requester, 'p1');
    assert.equal(failed.room.phase, 'lobby');
    assert.deepEqual(registry.failStart('host-conn'), { error: 'NO_PENDING_START' });

    registry.startRound('p1');
    clock += 10_000;
    assert.equal(registry.startRound('host-conn').room.phase, 'lobby');
    assert.equal(registry.confirmStart('host-conn').requester, 'host-conn');
});

test('the captain hands over after a 30 second grace and keeps the role on a timely rejoin', () => {
    let clock = 1000;
    const { registry, code } = setup({ now: () => clock });
    const { player: ann, room } = registry.joinRoom(code, 'p1', 'Ann');
    const { player: bob } = registry.joinRoom(code, 'p2', 'Bob');
    registry.joinRoom(code, 'p3', 'Cy');

    registry.leave('p1');
    clock += 29_999;
    assert.equal(registry.refreshCaptain(room), false);
    registry.rejoinRoom(code, 'p1b', ann.token);
    clock += 60_000;
    assert.equal(registry.refreshCaptain(room), false);
    assert.equal(room.captainId, ann.id);

    registry.leave('p1b');
    registry.leave('p2');
    clock += 30_000;
    assert.equal(registry.refreshCaptain(room), true);
    assert.equal(registry.publicPlayers(room).find(p => p.captain).name, 'Cy');
    assert.equal(bob.connected, false);
});

test('an evicted captain is replaced immediately', () => {
    const { registry, code } = setup({ maxPlayers: 1 });
    const { room } = registry.joinRoom(code, 'p1', 'Ann');
    registry.leave('p1');
    const { player: bob } = registry.joinRoom(code, 'p2', 'Bob');
    assert.equal(room.captainId, bob.id);
});

test('spectators are capped, never touch the roster and can be promoted in the lobby', () => {
    const { registry, code } = setup({ maxPlayers: 1, maxSpectators: 2 });
    assert.equal(registry.joinSpectator(code, 's1').room.code, code);
    registry.joinSpectator(code, 's2');
    assert.deepEqual(registry.joinSpectator(code, 's3'), { error: 'SPECTATORS_FULL' });
    assert.deepEqual(registry.joinSpectator('ZZZZ', 's4'), { error: 'ROOM_NOT_FOUND' });
    assert.deepEqual(registry.joinSpectator(code, 's1'), { error: 'ALREADY_IN_ROOM' });

    const left = registry.leave('s2');
    assert.equal(left.role, 'spectator');
    assert.equal(left.room.spectators.size, 1);
    assert.equal(registry.publicPlayers(left.room).length, 0);

    const promoted = registry.promote('s1', 'Ann');
    assert.equal(promoted.player.name, 'Ann');
    assert.equal(promoted.room.captainId, promoted.player.id);
    assert.equal(promoted.room.spectators.size, 0);
    assert.equal(registry.lookup('s1').role, 'player');

    registry.joinSpectator(code, 's5');
    assert.deepEqual(registry.promote('s5', 'Bob'), { error: 'ROOM_FULL' });
    assert.deepEqual(registry.promote('p9', 'Bob'), { error: 'NOT_SPECTATOR' });
    registry.startRound('host-conn');
    registry.confirmStart('host-conn');
    registry.leave('s1');
    assert.deepEqual(registry.promote('s5', 'Bob'), { error: 'ROUND_STARTED' });
});

test('players set a validated input mode and room state summarises the room', () => {
    const { registry, code } = setup();
    const { room, player } = registry.joinRoom(code, 'p1', 'Ann');
    registry.joinSpectator(code, 's1');
    assert.equal(registry.setMode('p1', 'classic'), room);
    assert.equal(registry.setMode('p1', 'cheat'), null);
    assert.equal(registry.setMode('s1', 'classic'), null);
    assert.deepEqual(registry.roomState(room), {
        phase: 'lobby',
        captainId: player.id,
        captainName: 'Ann',
        players: [{ id: player.id, name: 'Ann', connected: true, captain: true, mode: 'classic' }],
        spectators: 1
    });
});

test('host leaving forgets spectator connections too', () => {
    const { registry, code } = setup();
    registry.joinSpectator(code, 's1');
    const left = registry.leave('host-conn');
    assert.deepEqual([...left.room.spectators], ['s1']);
    assert.equal(registry.lookup('s1'), null);
});
