import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';

import * as GameState from '../js/gameState.js';
import * as Course from '../js/course.js';
import * as Camera from '../js/camera.js';
import { HoleModel } from '../js/courses/HoleModel.js';
import { BallPhysics } from '../js/physics.js';
import { getClub } from '../js/clubs.js';
import { BallEffects } from '../js/effects/BallEffects.js';
import { eventBus } from '../js/events.js';
import { CONTROL_MODES } from '../js/shotControls/controlModes.js';

async function play(course, number) {
    const hole = new HoleModel(JSON.parse(await readFile(new URL(`../courses/${course}/hole-${number}.json`, import.meta.url))));
    const scene = new THREE.Scene();
    Camera.initCamera(new THREE.PerspectiveCamera());
    Course.initCourse(scene, { low: true });
    const holeData = Course.showRealHole(hole);
    const ball = new THREE.Object3D();
    GameState.initGameState(scene, ball, new THREE.Object3D());
    GameState.setHoleData(holeData);
    GameState.setControlMode(CONTROL_MODES.TRACKBALL);
    return { hole, ball, scene };
}

function finishShot(onFrame = () => {}) {
    let frames = 0;
    while (GameState.getGameState() === GameState.GameState.IN_FLIGHT && frames++ < 6000) {
        GameState.updateBallPhysics();
        onFrame();
    }
}

test('a ball in the water splashes, costs a stroke, and drops beside the edge it crossed', async () => {
    let drops = 0;
    for (const [course, number] of [['palmetto-marsh', 17], ['carmel-cliffs', 18], ['muskoka-rock', 9], ['georgia-pines', 12]]) {
        const { hole, ball, scene } = await play(course, number);
        for (const power of [0.35, 0.5, 0.65, 0.8]) for (const direction of [-24, -12, 0, 12]) {
            GameState.loadBallSnapshot({ x: 0, y: hole.heightAt(0, 0) + 0.1, z: 0, strokes: 0 });
            GameState.setCurrentClub('iron7');
            GameState.setDirection(direction);
            const seen = [], listener = data => seen.push(data);
            const effects = new BallEffects(scene, { heightAt: Course.getTerrainHeightAt, waterLevelAt: Course.getWaterLevelAt });
            let splashes = 0, wet = null;
            eventBus.on('outOfBounds', listener);
            GameState.takeShotFromIntent({ source: CONTROL_MODES.TRACKBALL, power });
            finishShot(() => {
                effects.follow('ball', ball, { x: 0, y: 5, z: 5 });
                splashes = Math.max(splashes, effects.splashes.length);
                if (effects.splashes.length) wet ??= effects.splashes[0].group.position.clone();
            });
            eventBus.off('outOfBounds', listener);
            effects.clear();
            if (!seen[0]?.inWater) { assert.equal(splashes, 0); continue; }
            const where = `${course} ${number} at ${power}, ${direction}`;
            assert.equal(splashes, 1, where);
            assert.equal(seen[0].strokes, 2, where);
            if (!seen[0].dropped) continue;
            drops++;
            const { x, y, z } = ball.position, pin = hole.pin;
            assert.notEqual(hole.surfaceAt(x, z), 'water', where);
            assert.ok(Math.abs(y - hole.heightAt(x, z) - 0.1) < 1e-6, `${where}: on the ground`);
            assert.ok(Math.hypot(x - pin.x, z - pin.z) >= Math.hypot(wet.x - pin.x, wet.z - pin.z) - 25, `${where}: not a shortcut`);
        }
    }
    assert.ok(drops > 12, `${drops} drops`);
    Course.clearCourse();
});

test('a full shot slows gradually instead of freezing', () => {
    for (const club of ['driver', 'iron7', 'sandWedge']) {
        const ball = { position: { x: 0, y: 0.1, z: 0 } };
        const shot = new BallPhysics({ ...ball.position }, 0, 1, getClub(club));
        const speeds = [];
        for (let i = 0; i < 5000; i++) {
            const from = ball.position.z;
            const moving = shot.update(ball, null);
            speeds.push(Math.abs(ball.position.z - from));
            if (!moving) break;
        }
        assert.ok(speeds.at(-1) < 0.006, `${club} stops from ${speeds.at(-1)}`);
        assert.ok(speeds.slice(-20).every((speed, i, all) => !i || speed <= all[i - 1] + 1e-9), club);
    }
});

test('a ball on a steep bank still comes to rest', () => {
    const steep = { x: 0.6, y: 0.8, z: 0 };
    const terrain = { getHeightAt: x => -x * 0.75, getNormalAt: () => steep, getSurfaceAt: () => 'fairway' };
    const ball = { position: { x: 0, y: 0.1, z: 0 } };
    const shot = new BallPhysics({ ...ball.position }, 0, 0.3, getClub('iron9'));
    let frames = 0;
    while (shot.update(ball, terrain) && frames++ < 3000);
    assert.ok(frames < 1500, `${frames} frames`);
});
