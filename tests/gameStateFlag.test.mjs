import test from 'node:test';
import assert from 'node:assert/strict';
import * as GameState from '../js/gameState.js';
import { eventBus } from '../js/events.js';

const vector = () => ({ x: 0, y: 0, z: 0, set(x, y, z) { Object.assign(this, { x, y, z }); }, copy(v) { this.set(v.x, v.y, v.z); } });

test('off the green the flag stays in, cannot be chosen, and stops a firm chip', () => {
    const ball = { position: vector(), rotation: vector(), visible: true };
    GameState.initGameState({}, ball, { position: vector(), rotation: vector(), visible: true });
    GameState.setHoleData({ position: { x: 0, y: 0, z: -4 }, par: 3, distance: 100 });
    GameState.loadBallSnapshot({ x: 0, y: 0.1, z: 0, strokes: 1 });
    assert.deepEqual(GameState.getFlag(), { isIn: true, canChoose: false });
    assert.equal(GameState.setFlagIn(false), false);

    GameState.setCurrentClub('putter');
    const hits = [];
    eventBus.on('flagHit', ({ speed }) => hits.push(speed));
    GameState.setControlMode('trackball');
    assert.ok(GameState.takeShotFromIntent({ power: 1, accuracy: 0.5, directionOffset: 0, source: 'trackball' }));
    for (let i = 0; i < 400 && !hits.length; i++) GameState.updateBallPhysics();
    assert.equal(hits.length, 1);
    assert.ok(hits[0] > 0.1);
});

test('one player\'s flag choice does not carry over to the next', async () => {
    const { generateNewHole, initCourse } = await import('../js/course.js');
    assert.ok(generateNewHole && initCourse);
    const source = await (await import('node:fs/promises')).readFile(new URL('../js/gameState.js', import.meta.url), 'utf8');
    for (const name of ['loadBallSnapshot', 'nextHole', 'resetGame']) {
        assert.match(source.slice(source.indexOf(`function ${name}(`)).split('\n}')[0], /state\.flagChoice = null/, name);
    }
});
