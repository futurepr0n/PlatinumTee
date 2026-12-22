import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { createLandmarks, showsLandmarks } from '../../js/courses/landmarks.js';
import { HoleModel } from '../../js/courses/HoleModel.js';
import { readLandmark, landmarksNear, withoutRooftops } from '../../tools/course-builder/landmarks.mjs';

const flatHole = extra => ({ theme: 'usual', bounds: { minX: -50, maxX: 50, minZ: -50, maxZ: 50 }, heightAt: () => 2, far: { at: () => 0 }, ...extra });
const square = { kind: 'building', height: 6, ring: [0, 0, 6, 0, 6, 4, 0, 4] };

test('a building stands on the ground at its mapped height, with roofs facing the sky', () => {
    for (const ring of [square.ring, [0, 4, 6, 4, 6, 0, 0, 0]]) {
        const { geometry } = createLandmarks(flatHole({ buildings: [{ ...square, ring }] }));
        geometry.computeBoundingBox();
        const { min, max } = geometry.boundingBox;
        assert(min.y < 2, 'foundations reach below the ground');
        assert(max.y > 2 + 6 / 1.8288 - 0.1 && max.y < 2 + 6 / 1.8288 + 1, `top ${max.y}`);
        const { position, normal, wall } = geometry.attributes;
        for (let i = 0; i < position.count; i += 3) {
            if (wall.getZ(i) > 0) { // Walls face away from the middle
                const mx = (position.getX(i) + position.getX(i + 1) + position.getX(i + 2)) / 3 - 3, mz = (position.getZ(i) + position.getZ(i + 1) + position.getZ(i + 2)) / 3 - 2;
                assert(mx * normal.getX(i) + mz * normal.getZ(i) > 0, 'wall faces out');
            } else if (Math.abs(normal.getY(i)) > 0.1) assert(normal.getY(i) > 0, 'roof faces up');
        }
    }
});

test('holes without landmarks add nothing, and the address can turn them off', () => {
    assert.equal(createLandmarks(flatHole({})), null);
    assert.equal(showsLandmarks('?landmarks=off'), false);
    assert.equal(showsLandmarks('?solo'), true);
});

test('landmarks stay cheap on every hole and have clean shapes', async () => {
    const root = new URL('../../courses/', import.meta.url);
    let seen = 0;
    for (const id of (await readdir(root, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name)) {
        for (let number = 1; number <= 18; number++) {
            const mesh = createLandmarks(new HoleModel(JSON.parse(await readFile(new URL(`${id}/hole-${number}.json`, root)))));
            if (!mesh) continue;
            seen++;
            const { position } = mesh.geometry.attributes;
            assert(position.count / 3 < 12000, `${id} ${number}: ${position.count / 3} triangles`);
            assert(position.array.every(Number.isFinite), `${id} ${number}`);
        }
    }
    assert(seen > 60, `${seen} holes with landmarks`);
});

test('the builder reads buildings and bridges, and ignores television towers', () => {
    const nodes = new Map([[1, [0, 0]], [2, [20, 0]], [3, [20, 10]], [4, [0, 10]]]);
    const read = (tags, ids = [1, 2, 3, 4, 1]) => readLandmark({ type: 'way', nodes: ids }, tags, id => nodes.get(id), () => []);
    assert.equal(read({ building: 'yes', 'building:levels': '2' }).guess, 7.5);
    assert.equal(read({ building: 'yes', height: '12 m' }).height, 12);
    assert.equal(read({ building: 'yes', man_made: 'tower' }), null);
    assert.equal(read({ highway: 'path', bridge: 'yes' }, [1, 2]).kind, 'bridge');
    const bounds = { minX: -50, maxX: 50, minZ: -50, maxZ: 50 }, local = ([x, y]) => [x / 1.8288, -y / 1.8288];
    const near = landmarksNear([read({ building: 'yes', 'building:levels': '2' })], bounds, local, () => 9);
    assert.equal(near.buildings[0].height, 9, 'a measured roof beats a storey count');
    assert.deepEqual(landmarksNear([read({ building: 'yes' })], { ...bounds, minX: 900, maxX: 1000 }, local, null), {});
});

test('rooftops are not planted as trees', () => {
    const trees = [3, 2, 5, 14, 2, 16, 14, 2, 6, 60, 2, 16];
    assert.deepEqual(withoutRooftops(trees, [square]), [14, 2, 6, 60, 2, 16]);
});
