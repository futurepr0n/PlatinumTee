import test from 'node:test';
import assert from 'node:assert/strict';

import * as Course from '../js/course.js';
import { BallPhysics } from '../js/physics.js';
import { getClub } from '../js/clubs.js';

test('the cup is a flat dark disc sitting just above the green surface', () => {
    const added = [];
    Course.initCourse({ add: object => added.push(object), remove() {} });
    const hole = Course.createHole({ x: 2, z: -120 }, 4, 300);
    const cup = added[0].getObjectByName('cup');

    assert.equal(cup.geometry.type, 'CircleGeometry', 'cup should be a flat circle, not a cylinder');
    assert.equal(cup.geometry.parameters.radius, Course.HOLE_RADIUS_VISUAL);
    assert.equal(cup.rotation.x, -Math.PI / 2);
    assert.ok(cup.position.y > hole.position.y && cup.position.y - hole.position.y < 0.02, 'cup must be flush with the green');
});

test('every putt comes to rest, including those that clip the edge of the cup', () => {
    let holed = 0;
    for (let i = 0; i < 6000; i++) {
        const z = -(1 + (i % 40) * 0.2);
        const aim = ((i * 7) % 61 - 30) / 6;
        const ball = { position: { x: 0, y: 0.1, z: 0 }, rotation: { x: 0, y: 0, z: 0 } };
        const putt = new BallPhysics({ ...ball.position }, aim, 0.05 + (i % 97) / 140, getClub('putter'), undefined, { x: 0, y: 0, z });
        let frames = 0;
        while (putt.update(ball, null)) assert.ok(++frames < 3000, `putt ${i} never stopped, y ${ball.position.y}`);
        if (putt.inHole) holed++;
    }
    assert.ok(holed > 100);
});
