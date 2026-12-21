import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { createAimArrow, pointAimArrow } from '../js/sceneSetup.js';

test('the arrow head lies ahead of the ball and its tip points down the shot line', () => {
    const arrow = createAimArrow({ guide: true });
    for (const degrees of [0, 30, -45]) {
        pointAimArrow(arrow, { x: 5, y: 0, z: -20 }, degrees);
        arrow.updateMatrixWorld(true);
        const head = arrow.children[0];
        const base = head.localToWorld(new THREE.Vector3(0, -0.35, 0));
        const tip = head.localToWorld(new THREE.Vector3(0, 0.35, 0));
        const shot = new THREE.Vector3(Math.sin(degrees * Math.PI / 180), 0, -Math.cos(degrees * Math.PI / 180));
        assert.ok(tip.clone().sub(base).normalize().dot(shot) > 0.999);
        assert.ok(base.sub(new THREE.Vector3(5, 0.3, -20)).dot(shot) > 1);
    }
});
