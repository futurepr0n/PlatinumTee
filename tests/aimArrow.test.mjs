import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { createAimArrow, pointAimArrow } from '../js/sceneSetup.js';

test('the arrow starts ahead of the ball, narrows to a tip down the shot line and curves upward', () => {
    const arrow = createAimArrow({ guide: true });
    const body = arrow.getObjectByName('body');
    const positions = body.geometry.attributes.position;
    const at = i => body.localToWorld(new THREE.Vector3().fromBufferAttribute(positions, i));
    for (const degrees of [0, 30, -45]) {
        const ball = new THREE.Vector3(5, 0, -20);
        pointAimArrow(arrow, ball, degrees);
        arrow.updateMatrixWorld(true);
        const shot = new THREE.Vector3(Math.sin(degrees * Math.PI / 180), 0, -Math.cos(degrees * Math.PI / 180));
        const tip = at(positions.count - 1);
        assert.ok(tip.distanceTo(at(positions.count - 2)) < 0.01);
        const flat = tip.clone().sub(ball).setY(0);
        assert.ok(flat.normalize().dot(shot) > 0.999);
        assert.ok(at(0).sub(ball).dot(shot) > 0.2);
        assert.ok(tip.y > at(0).y + 0.5);
    }
});

test('the arrow is white and see-through', () => {
    const { material } = createAimArrow().getObjectByName('body');
    assert.equal(material.color.getHex(), 0xffffff);
    assert.ok(material.transparent && material.opacity < 1);
});
