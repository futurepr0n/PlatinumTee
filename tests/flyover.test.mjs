import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Flyover, greenLines, slopeColour } from '../js/flyover.js';

const pin = { x: 0, y: 0, z: -200 };
function setup(heightAt = () => 0, surfaceAt = () => 'green') {
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 3, 8);
    camera.lookAt(0, 0, -10);
    const flyover = new Flyover({ scene, camera, heightAt, surfaceAt });
    let clock = 0;
    const run = (ms) => {
        let seen;
        for (const end = clock + ms; clock < end; clock += 50) flyover.render(clock, () => { seen = camera.position.clone(); });
        return seen;
    };
    return { scene, camera, flyover, run };
}

test('holding flies to the hole, over the hills, and letting go returns the exact view', () => {
    const { camera, flyover, run } = setup((x, z) => z < -90 && z > -110 ? 60 : 0);
    const before = [camera.position.toArray(), camera.quaternion.toArray()];
    flyover.start({ from: { x: 0, y: 0, z: 0 }, pin, isPutt: false });
    let lowest = Infinity;
    for (let i = 0; i < 80; i++) {
        const at = run(50);
        if (at.z < -90 && at.z > -110) lowest = Math.min(lowest, at.y);
        assert.deepEqual([camera.position.toArray(), camera.quaternion.toArray()], before, 'the game keeps its own camera');
    }
    assert.ok(lowest > 60, `${lowest}`);
    assert.ok(Math.hypot(run(50).z - pin.z) < 15);
    flyover.stop();
    assert.deepEqual(run(600).toArray(), before[0]);
});

test('putting shows the lines on the green instead of flying, and takes them away', () => {
    const { scene, flyover, run } = setup(x => x * 0.03);
    flyover.start({ from: { x: 0, y: 0, z: -190 }, pin, isPutt: true });
    assert.equal(scene.children.length, 1);
    assert.deepEqual(run(500).toArray(), [0, 3, 8]);
    flyover.stop();
    assert.equal(scene.children.length, 0);
});

test('each line runs downhill, only on the green, with its own slope', () => {
    const sides = greenLines({ from: { x: 0, z: 0 }, pin: { x: 0, z: -10 }, heightAt: x => x * 0.03, surfaceAt: x => x > 3 ? 'rough' : 'green' });
    assert.ok(sides.length > 100 && sides.every(({ a, b }) => a.y >= b.y && a.x <= 3 && b.x <= 3));
    const steepest = Math.max(...sides.map(side => side.slope));
    assert.ok(Math.abs(steepest - 0.03) < 1e-9);
    assert.ok(slopeColour(0).g > slopeColour(0).r && slopeColour(0.06).r > slopeColour(0.06).g);
});

test('a hold that is never released ends by itself', () => {
    const { flyover, run } = setup();
    flyover.start({ from: { x: 0, y: 0, z: 0 }, pin, isPutt: false });
    assert.deepEqual(run(22000).toArray(), [0, 3, 8]);
});
