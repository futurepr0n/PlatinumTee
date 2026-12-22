import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import * as Course from '../../js/course.js';
import { HoleModel, HeightGrid } from '../../js/courses/HoleModel.js';
import { paintSurfaces, CHANNEL } from '../../js/courses/surfaceMask.js';
import { validateHole } from '../../js/net/watchMessages.js';
import { BallPhysics } from '../../js/physics.js';
import { getClub } from '../../js/clubs.js';

const file = path => readFile(new URL(`../../courses/${path}`, import.meta.url), 'utf8').then(JSON.parse);
const { courses } = await file('index.json');
const holes = await Promise.all(courses.flatMap(course => course.holes.map(async info => ({ course, info, hole: new HoleModel(await file(`${course.id}/hole-${info.number}.json`)) }))));

test('every built hole is playable from tee to pin', () => {
    assert.equal(holes.length, courses.length * 18);
    assert.equal(courses.length, 11);
    for (const { course, info, hole } of holes) {
        const name = `${course.id} ${info.number}`;
        assert.ok(info.par >= 3 && info.par <= 5, name);
        assert.ok(info.yards > 90 && info.yards < 700, name);
        assert.ok(Math.abs(hole.heightAt(0, 0)) < 0.2, `${name}: the tee is the zero height`);
        assert.equal(hole.surfaceAt(0, 0), 'fairway', name);
        assert.equal(hole.surfaceAt(hole.pin.x, hole.pin.z), 'green', name);
        assert.equal(hole.isOutOfBounds(hole.pin), false, name);
        // Steep greens mean the elevation and the map no longer line up
        const { y } = hole.normalAt(hole.pin.x, hole.pin.z);
        assert.ok(Math.sqrt(1 - y * y) < 0.1, `${name}: slope at the pin`);
    }
});

test('every course names who surveyed it, and ponds sit below their banks', () => {
    for (const course of courses) assert.ok(course.credit?.length > 5, course.id);
    for (const { course, info, hole } of holes) {
        assert.equal(hole.waterLevels.length, hole.areas.water.length, `${course.id} ${info.number}`);
    }
    const island = holes.find(({ course, info }) => course.id === 'palmetto-marsh' && info.number === 17).hole;
    assert.equal(island.surfaceAt(0, -40), 'water');
    assert.ok(island.heightAt(island.pin.x, island.pin.z) > island.waterLevels[1]);
});

test('ground below the tide is water', () => {
    const { hole } = holes.find(({ course, info }) => course.id === 'carmel-cliffs' && info.number === 7);
    assert.equal(hole.surfaceAt(40, -40), 'water');
});

test('the default aim follows a dogleg until the pin is in reach', () => {
    const dogleg = holes.find(({ hole }) => hole.line.length > 2 && Math.hypot(hole.pin.x, hole.pin.z) > 180).hole;
    assert.notDeepEqual(dogleg.aimPointFrom({ x: 0, z: 0 }), dogleg.pin);
    assert.deepEqual(dogleg.aimPointFrom({ x: dogleg.pin.x, z: dogleg.pin.z + 50 }), dogleg.pin);
});

test('grid heights are exact at samples and flat between equal ones', () => {
    const grid = new HeightGrid({ minX: 0, minZ: 0, columns: 3, rows: 2, spacing: 2, heights: [0, 2, 4, 0, 2, 4] });
    assert.equal(grid.at(2, 0), 2);
    assert.ok(Math.abs(grid.at(3, 1) - 3) < 1e-6);
    assert.ok(Math.abs(grid.at(99, 99) - 4) < 0.01, 'outside the grid the edge height carries on');
});

test('painted surfaces agree with the surfaces the ball feels', () => {
    const { hole } = holes[0];
    const { data, width, height } = paintSurfaces(hole);
    const { minX, maxX, minZ, maxZ } = hole.bounds;
    const at = (x, z, channel) => data[(Math.floor((z - minZ) / (maxZ - minZ) * height) * width + Math.floor((x - minX) / (maxX - minX) * width)) * 4 + channel];
    assert.ok(at(hole.pin.x, hole.pin.z, CHANNEL.green) > 200);
    assert.equal(at(hole.pin.x, hole.pin.z, CHANNEL.fairway), 0);
});

test('a real hole replaces the generated one and reports its course', () => {
    Course.initCourse({ add() {}, remove() {} });
    Course.generateNewHole(5);
    const data = Course.showRealHole(holes[3].hole);
    assert.equal(data.course, 'cypress-bluff');
    assert.equal(Course.getTerrainHeightAt(10, -50), holes[3].hole.heightAt(10, -50));
    Course.generateNewHole(5);
    assert.notEqual(Course.getSurfaceAt(0, 0), undefined);
    assert.deepEqual(Course.getAimPoint({ x: 0, z: 0 }, { x: 1, z: -9 }), { x: 1, z: -9 });
});

test('hole messages accept a plain course id and refuse a path', () => {
    const message = { seed: 0, hole: 3, par: 4, yards: 400, tee: { x: 0, y: 0, z: 0 }, holePosition: { x: 0, y: 0, z: -200 }, balls: [] };
    assert.equal(validateHole({ ...message, course: 'puget-links' }).course, 'puget-links');
    assert.equal(validateHole(message).course, null);
    assert.equal(validateHole({ ...message, course: '../secret' }), null);
});

function roll(slope, club) {
    const ball = { position: { x: 0, y: 0.1, z: 0 }, rotation: { x: 0, y: 0, z: 0 } };
    const length = Math.hypot(1, slope);
    const terrain = { getHeightAt: x => -x * slope, getNormalAt: () => ({ x: slope / length, y: 1 / length, z: 0 }), getSurfaceAt: () => 'green' };
    const shot = new BallPhysics({ ...ball.position }, 0, 0.5, getClub(club));
    let frames = 0;
    while (shot.update(ball, terrain) && frames < 3000) frames++;
    return { ...ball.position, frames };
}

test('putts break downhill, more on steeper greens, and always stop', () => {
    assert.ok(Math.abs(roll(0, 'putter').x) < 1e-9);
    const gentle = roll(0.02, 'putter'), steep = roll(0.05, 'putter');
    assert.ok(gentle.x > 0.05 && steep.x > gentle.x * 1.5, `${gentle.x} ${steep.x}`);
    assert.ok(steep.frames < 1000);
});
