import test from 'node:test';
import assert from 'node:assert/strict';

import { TreeColliders } from '../../js/courses/TreeColliders.js';
import { BallPhysics } from '../../js/physics.js';
import { getClub } from '../../js/clubs.js';

const RADIUS = 0.1;
const pine = (x = 0, z = -20) => new TreeColliders([x, z, 10], { tree: 'pine' }, () => 0);

function pass(trees, from, velocity) {
    const position = { x: from.x + velocity.x, y: from.y + velocity.y, z: from.z + velocity.z };
    return { hit: trees.collide(from, position, velocity, RADIUS), position, velocity };
}

test('a fast ball cannot skip through a trunk between frames', () => {
    const { hit, position, velocity } = pass(pine(), { x: 0, y: 0.5, z: -19 }, { x: 0, y: 0, z: -2 });
    assert.equal(hit, 'trunk');
    assert.ok(position.z > -20 && velocity.z > 0 && velocity.z < 2);
});

test('a glancing hit sends the ball sideways and a wide one misses', () => {
    const glancing = pass(pine(), { x: 0.2, y: 0.5, z: -19 }, { x: 0, y: 0, z: -2 });
    assert.equal(glancing.hit, 'trunk');
    assert.ok(glancing.velocity.x > 0);
    assert.equal(pass(pine(), { x: 1.5, y: 0.5, z: -19 }, { x: 0, y: 0, z: -2 }).hit, null);
});

test('leaves slow the ball without turning it, and the air above is clear', () => {
    const { hit, velocity } = pass(pine(), { x: 1, y: 3, z: -19 }, { x: 0, y: 0, z: -1 });
    assert.equal(hit, 'leaves');
    assert.equal(velocity.x, 0);
    assert.ok(velocity.z < -0.5 && velocity.z > -1);
    assert.equal(pass(pine(), { x: 0, y: 12, z: -19 }, { x: 0, y: 0, z: -2 }).hit, null);
});

test('a ball against the bark can be played away from the tree', () => {
    assert.equal(pass(pine(), { x: 0, y: 0.1, z: -20.2 }, { x: 0, y: 0, z: -1 }).hit, null);
});

test('trees on a cell border are found from either side', () => {
    const trees = pine(0, -12);
    assert.equal(pass(trees, { x: -0.05, y: 0.5, z: -11 }, { x: 0, y: 0, z: -2 }).hit, 'trunk');
    assert.equal(pass(trees, { x: 0.05, y: 0.5, z: -13 }, { x: 0, y: 0, z: 2 }).hit, 'trunk');
});

test('a full shot into a trunk ends short of the tree', () => {
    const play = trees => {
        const ball = { position: { x: 0, y: 0.1, z: 0 }, rotation: { x: 0, y: 0, z: 0 } };
        const shot = new BallPhysics({ ...ball.position }, 0, 1, getClub('driver'));
        let frames = 0;
        while (shot.update(ball, { getHeightAt: () => 0, trees }) && frames < 3000) frames++;
        assert.ok(frames < 3000);
        return { z: ball.position.z, hit: shot.treeHit };
    };
    assert.equal(play(null).hit, null);
    const blocked = play(pine(0, -8));
    assert.equal(blocked.hit, 'trunk');
    assert.ok(blocked.z > -8, `${blocked.z}`);
});
