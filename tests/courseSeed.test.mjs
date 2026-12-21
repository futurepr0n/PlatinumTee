import test from 'node:test';
import assert from 'node:assert/strict';

import * as Course from '../js/course.js';
import { createRandom, randomSeed } from '../js/random.js';

function trackingScene() {
    const objects = new Set();
    return {
        objects,
        add(object) { objects.add(object); },
        remove(object) { objects.delete(object); }
    };
}

test('seeded generator repeats its sequence and stays in [0, 1)', () => {
    const a = createRandom(12345);
    const b = createRandom(12345);
    const values = Array.from({ length: 1000 }, () => a());
    assert.deepEqual(values, Array.from({ length: 1000 }, () => b()));
    assert.ok(values.every(v => v >= 0 && v < 1));
    assert.notEqual(createRandom(12346)(), createRandom(12345)());
});

test('seeded generator rejects seeds outside unsigned 32-bit range', () => {
    for (const seed of [-1, 1.5, 2 ** 32, Number.NaN, '7', undefined]) {
        assert.throws(() => createRandom(seed), RangeError);
    }
    assert.doesNotThrow(() => createRandom(0));
    assert.doesNotThrow(() => createRandom(2 ** 32 - 1));
});

test('random seeds are unsigned 32-bit integers', () => {
    for (let i = 0; i < 50; i++) {
        const seed = randomSeed();
        assert.ok(Number.isInteger(seed) && seed >= 0 && seed < 2 ** 32);
    }
});

test('the same seed gives an identical hole layout', () => {
    const layout = Course.generateHoleLayout(987654321);
    assert.deepEqual(Course.generateHoleLayout(987654321), layout);
    assert.ok([3, 4, 5].includes(layout.par));
    assert.equal(layout.hills.length, 8);
    assert.ok(layout.trees.length > 0);
    assert.equal(layout.bunkers.length, 8);
});

test('different seeds give different layouts', () => {
    const layouts = [1, 2, 3, 4, 5].map(seed => JSON.stringify(Course.generateHoleLayout(seed)));
    assert.equal(new Set(layouts).size, layouts.length);
});

test('a seeded hole rebuilds the same course and reports its seed', () => {
    const build = seed => {
        Course.initCourse(trackingScene());
        const holeData = Course.generateNewHole(seed);
        return {
            holeData,
            hills: Course.getTerrainData().hills,
            bunkers: Course.getBunkerZones(),
            heightOnFairway: Course.getTerrainHeightAt(10, -150)
        };
    };

    const first = build(42);
    assert.equal(first.holeData.seed, 42);
    assert.deepEqual(build(42), first);
    assert.notDeepEqual(build(43).holeData, first.holeData);
});

test('a new hole replaces the previous hills instead of adding to them', () => {
    const scene = trackingScene();
    Course.initCourse(scene);
    Course.generateNewHole(1);
    Course.generateNewHole(2);
    const hillMeshes = [...scene.objects].filter(o => o.geometry?.type === 'SphereGeometry');
    assert.equal(hillMeshes.length, 8);
    assert.deepEqual(Course.getTerrainData().hills, Course.generateHoleLayout(2).hills);
});

test('unseeded holes still vary and expose the seed they used', () => {
    Course.initCourse(trackingScene());
    const holes = Array.from({ length: 5 }, () => Course.generateNewHole());
    assert.ok(holes.every(hole => Number.isInteger(hole.seed)));
    assert.ok(new Set(holes.map(hole => hole.seed)).size > 1);
    assert.ok(new Set(holes.map(hole => JSON.stringify(hole.position))).size > 1);
});
