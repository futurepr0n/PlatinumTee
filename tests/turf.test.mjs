import test from 'node:test';
import assert from 'node:assert/strict';
import { BallPhysics } from '../js/physics.js';
import { getClub } from '../js/clubs.js';

function shot(club, { power = 1, normal = { x: 0, y: 1, z: 0 } } = {}) {
    const ball = { position: { x: 0, y: 0.1, z: 0 } };
    const physics = new BallPhysics({ x: 0, y: 0.1, z: 0 }, 0, power, getClub(club), { direction: 0, speed: 0 });
    const terrain = { getHeightAt: () => 0, getSurfaceAt: () => 'fairway', getNormalAt: () => (physics.bounceCount ? { x: 0, y: 1, z: 0 } : normal) };
    let apex = 0, hop = 0, carry = null;
    for (let i = 0; i < 6000 && physics.update(ball, terrain); i++) {
        if (!physics.hasLanded) apex = Math.max(apex, ball.position.y);
        else {
            carry ??= -ball.position.z * 2;
            hop = Math.max(hop, ball.position.y);
        }
    }
    return { apex, hop, carry, total: -ball.position.z * 2, side: ball.position.x * 2 };
}

test('a hard landing hops a little and runs on, instead of flying again', () => {
    for (const club of ['driver', 'iron7', 'sandWedge']) {
        const { apex, hop, carry, total } = shot(club);
        assert.ok(hop < apex * 0.1, `${club} hopped ${hop} from ${apex}`);
        assert.ok(hop > 0.3, `${club} is not dead on landing`);
        assert.ok(total > carry + 5 && total < carry * 1.35, `${club} ${carry} then ${total}`);
    }
});

test('a gentle side slope nudges a drive rather than throwing it off the fairway', () => {
    const tilt = 5 * Math.PI / 180;
    const { side } = shot('driver', { normal: { x: Math.sin(tilt), y: Math.cos(tilt), z: 0 } });
    assert.ok(side > 0.3 && side < 6, `${side} yards`);
});
