import test from 'node:test';
import assert from 'node:assert/strict';

import * as Course from '../js/course.js';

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
