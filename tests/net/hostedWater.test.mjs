import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';

import * as GameState from '../../js/gameState.js';
import * as Course from '../../js/course.js';
import * as Camera from '../../js/camera.js';
import { HoleModel } from '../../js/courses/HoleModel.js';
import { eventBus } from '../../js/events.js';
import { HostSession } from '../../js/net/HostSession.js';
import { MSG, encode, decode } from '../../js/net/protocol.js';

test('a hosted shot into water passes the turn on, and the player returns at the drop', async () => {
    const hole = new HoleModel(JSON.parse(await readFile(new URL('../../courses/palmetto-marsh/hole-17.json', import.meta.url))));
    Camera.initCamera(new THREE.PerspectiveCamera());
    Course.initCourse(new THREE.Scene(), { low: true });
    const ball = new THREE.Object3D();
    GameState.initGameState(new THREE.Scene(), ball, new THREE.Object3D());
    const sent = [];
    const host = new HostSession({ socket: { send: raw => sent.push(decode(raw)) }, game: GameState, bus: eventBus, requestNewHole: () => {} });
    GameState.setHoleData(Course.showRealHole(hole));
    host.handleMessage(encode(MSG.ROOM_PLAYERS, { players: [{ id: 'p1', name: 'A', connected: true }, { id: 'p2', name: 'B', connected: true }] }));
    host.handleMessage(encode(MSG.ROOM_START, {}));
    assert.equal(host.phase, 'aiming');
    assert.equal(host.turns.currentId, 'p1');

    const shoot = async (playerId, shotId, power) => {
        host.handleMessage(encode(MSG.PLAYER_SHOT, { playerId, turnId: host.turnId, shotId, mode: 'trackball', intent: { source: 'trackball', power, directionOffset: 0, accuracy: 0.5 } }));
        assert.equal(sent.findLast(m => m.type === MSG.SHOT_RESULT).payload.status, 'accepted');
        for (let i = 0; host.phase === 'in-flight' && i < 6000; i++) {
            GameState.updateBallPhysics();
            host.sampleFlight(ball.position, i * 1000 / 60);
        }
        await new Promise(resolve => setImmediate(resolve));
    };
    GameState.setCurrentClub('iron9');
    await shoot('p1', 'shot-1', 0.5);

    const rest = sent.findLast(m => m.type === MSG.GAME_BALL && m.payload.rest).payload;
    assert.equal(rest.playerId, 'p1');
    assert.notEqual(hole.surfaceAt(rest.x, rest.z), 'water');
    const sunk = sent.filter(m => m.type === MSG.GAME_BALL && !m.payload.rest).some(({ payload: p }) => p.y < (hole.waterLevelAt(p.x, p.z) ?? -Infinity));
    assert.ok(sunk, 'watchers see the ball go under');
    assert.equal(host.turns.currentId, 'p2');
    assert.equal(host.turns.players.find(p => p.id === 'p1').strokes, 2);
    assert.equal(host.phase, 'aiming');
    Course.clearCourse();
});
