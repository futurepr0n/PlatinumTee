import test from 'node:test';
import assert from 'node:assert/strict';
import { treeDetail, treeShapes } from '../../js/courses/trees.js';
import * as THREE from 'three';
import { HoleView } from '../../js/courses/HoleView.js';
import { standsOf, isRevealed } from '../../js/courses/treePlacement.js';

const triangles = detail => treeShapes({ tree: 'mixed' }, detail).reduce((sum, { leaves, wood }) => sum + (leaves.attributes.position.count + wood.attributes.position.count) / 3, 0);

test('the original look always has simpler trees than the enhanced one on the same device', () => {
    for (const low of [false, true]) for (const near of [false, true]) {
        const enhanced = triangles(treeDetail({ rich: true, simple: false, low, near }));
        const original = triangles(treeDetail({ rich: false, simple: false, low, near }));
        const light = triangles(treeDetail({ rich: false, simple: true, low, near }));
        assert.ok(original < enhanced * 0.7, `${low} ${near}: ${original} of ${enhanced}`);
        assert.ok(light <= original);
    }
});

test('the light look keeps trees beside play and marks the rest as outer, losing none', () => {
    const line = [[0, 0], [0, -100], [60, -160]];
    const trees = [[10, -50], [-29, -90], [50, -60], [60, -175], [-60, -150]].map(([x, z]) => ({ x, z }));
    const stands = standsOf(trees, [line]);
    const picked = outer => stands.filter(stand => stand.outer === outer).flatMap(stand => stand.members);
    assert.equal(stands.flatMap(stand => stand.members).length, trees.length);
    assert.deepEqual(picked(true), [trees[2], trees[4]]);
    assert.ok(standsOf(trees, [line, [[0, 0], [60, -160]]]).every(stand => !stand.members.includes(trees[2]) || !stand.outer)); // Beside the direct line
    assert.ok(standsOf(trees).every(stand => !stand.outer));
});

test('outer trees show before the ball can reach them', () => {
    const stand = { members: [{ x: 50, z: -60 }], outer: true };
    assert.equal(isRevealed(stand, { x: 0, z: 0 }), false);
    assert.equal(isRevealed(stand, { x: 30, z: -40 }), true);
});

/** Only the trees of a hole: no canvas or graphics card needed */
function treesOf({ rich, simple, line, trees }) {
    const view = Object.create(HoleView.prototype);
    const meshes = [];
    Object.assign(view, {
        look: { rich }, simple, low: true, theme: { tree: 'mixed', shrub: 'gorse' }, time: { value: 0 }, breeze: { value: 1 },
        hole: { trees, line, pin: { x: 0, z: -200 }, heightAt: () => 0 },
        finished: () => new THREE.MeshBasicMaterial(),
        add: (name, mesh) => { meshes.push(mesh); return mesh; }
    });
    view.addTrees();
    return { view, meshes };
}

test('no empty tree meshes are made in any look', () => {
    for (const [rich, simple] of [[true, false], [false, false], [false, true]]) {
        const { meshes } = treesOf({ rich, simple, trees: [5, -20, 6] });
        assert.deepEqual(meshes.map(mesh => mesh.count), [1, 1]);
    }
});

test('far trees hide and return with the ball, also on a hole without a mapped line', () => {
    const { view, meshes } = treesOf({ rich: false, simple: true, trees: [5, -20, 6, 90, -100, 6] });
    const shown = () => meshes.filter(mesh => mesh.visible).length / 2;
    assert.equal(shown(), 1);
    view.revealTrees([{ x: 0, z: 0 }, { x: 60, z: -100 }]);
    assert.equal(shown(), 2);
    view.revealTrees([{ x: 0, z: 0 }]);
    assert.equal(shown(), 1);
});
