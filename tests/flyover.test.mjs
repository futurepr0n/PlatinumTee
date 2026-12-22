import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Flyover, greenShape, shadeOf, slopeColour } from '../js/flyover.js';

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

test('the grid bends over a mound, and stops at the edge of the green', () => {
    const mound = (x, z) => 0.5 * Math.exp(-(x * x + (z + 5) ** 2) / 8);
    const { lines, skin } = greenShape({ from: { x: 0, z: 0 }, pin: { x: 0, z: -10 }, heightAt: mound, surfaceAt: (x, z) => Math.hypot(x, z + 5) < 9 ? 'green' : 'rough' });
    for (const point of lines.flat()) {
        assert.ok(Math.abs(point.y - mound(point.x, point.z)) < 1e-9);
        assert.ok(Math.hypot(point.x, point.z + 5) < 9);
    }
    const over = lines.find(line => line.every(point => Math.abs(point.x) < 1e-9));
    assert.ok(Math.max(...over.map(point => point.y)) > 0.49 && over[0].y < 0.05, 'the middle line climbs over the top');
    for (const end of [over[0], over[over.length - 1]]) assert.ok(Math.hypot(end.x, end.z + 5) > 8.95, 'and reaches the edge');
    const light = { x: 0, z: 1 };
    const near = skin.points.find(point => point && Math.abs(point.x) < 0.01 && Math.abs(point.z + 3) < 0.2), far = skin.points.find(point => point && Math.abs(point.x) < 0.01 && Math.abs(point.z + 7) < 0.2);
    assert.ok(shadeOf(near, light) > 0.5 && shadeOf(far, light) < -0.5, 'one side lit, the other in shade');
});

test('colour goes from green when level to red when steep', () => {
    assert.ok(slopeColour(0).g > slopeColour(0).r && slopeColour(0.09).r > slopeColour(0.09).g);
});

test('a hold that is never released ends by itself', () => {
    const { flyover, run } = setup();
    flyover.start({ from: { x: 0, y: 0, z: 0 }, pin, isPutt: false });
    assert.deepEqual(run(22000).toArray(), [0, 3, 8]);
});
