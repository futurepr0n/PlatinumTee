import test from 'node:test';
import assert from 'node:assert/strict';
import { BallPhysics } from '../js/physics.js';
import { getClub } from '../js/clubs.js';

const HOLE = { x: 0, y: 0, z: -5 };
const flat = { getHeightAt: () => 0, getSurfaceAt: () => 'green' };

function play({ club = 'putter', power, x = 0, flagIn, velocity, at }) {
    const ball = { position: { x, y: 0.1, z: 0, ...at } };
    const physics = new BallPhysics({ ...ball.position }, 0, power, getClub(club), undefined, HOLE, undefined, flagIn);
    if (velocity) physics.velocity = { ...velocity };
    let hit = null;
    for (let i = 0; i < 4000 && physics.isInFlight; i++) {
        physics.update(ball, flat);
        hit ??= physics.flagHit;
    }
    return { ball: ball.position, holed: physics.inHole, hit };
}

test('a firm putt drops against the flag but runs past without it', () => {
    const withFlag = play({ power: 0.8, flagIn: true }), without = play({ power: 0.8, flagIn: false });
    assert.ok(withFlag.hit > 0.1 && withFlag.holed);
    assert.ok(!without.holed && without.hit === null && without.ball.z < -6);
});

test('a putt hit far too hard comes back off the flag', () => {
    const { holed, ball } = play({ power: 1, flagIn: true, velocity: { x: 0, y: 0, z: -0.9 } });
    assert.ok(!holed && ball.z > HOLE.z + 0.1, String(ball.z));
});

test('a glancing hit sends the ball off to that side', () => {
    const { ball, hit } = play({ power: 1, flagIn: true, x: 0.09, velocity: { x: 0, y: 0, z: -0.9 } });
    assert.ok(hit && ball.x > 0.3, String(ball.x));
    assert.equal(play({ power: 1, flagIn: true, x: 0.2 }).hit, null, 'a miss is a miss');
});

test('a ball in the air strikes the stick, but flies over the top of it', () => {
    const fly = y => play({ club: 'iron9', power: 0.5, flagIn: true, at: { y, z: -2 }, velocity: { x: 0, y: 0, z: -1 } });
    const struck = fly(3);
    assert.ok(struck.hit && struck.ball.z > -8, String(struck.ball.z));
    assert.equal(fly(6).hit, null);
});
