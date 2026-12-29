import test from 'node:test';
import assert from 'node:assert/strict';
import { treeDetail, treeShapes } from '../../js/courses/trees.js';
import { solidMaterial, solidTree } from '../../js/courses/solidTrees.js';
import * as THREE from 'three';
import { HoleView } from '../../js/courses/HoleView.js';
import { standsOf, isRevealed } from '../../js/courses/treePlacement.js';

const THEMES = ['cypress', 'pine', 'mixed', 'florida', 'georgia'].map(tree => ({ tree, shrub: 'gorse' }));
const triangles = (theme, detail) => treeShapes(theme, detail).map(({ leaves, wood }) => (leaves.attributes.position.count + (wood?.attributes.position.count ?? 0)) / 3);
const sum = values => values.reduce((total, value) => total + value, 0);

test('every kind of tree gets much lighter from enhanced to original to light', () => {
    for (const theme of THEMES) for (const low of [false, true]) {
        const [enhanced, original, light] = [[true, false], [false, false], [false, true]].map(([rich, simple]) => triangles(theme, treeDetail({ rich, simple, low, near: true })));
        assert.ok(sum(original) < sum(enhanced) * 0.75, `${theme.tree} ${low}: original ${sum(original)}, enhanced ${sum(enhanced)}`);
        assert.ok(sum(light) < sum(original) * 0.4, `${theme.tree}: light ${sum(light)}, original ${sum(original)}`);
        assert.ok(light.every(count => count <= 30));
    }
});

test('trees of the original and light looks are solid, still and as tall and wide as the ball expects', () => {
    for (const theme of THEMES) for (const detail of ['plain', 'light']) for (const { leaves, wood } of treeShapes(theme, detail)) {
        assert.equal(wood, null);
        assert.equal(leaves.attributes.uv, undefined);
        for (const { array } of Object.values(leaves.attributes)) assert.ok(array.every(Number.isFinite));
    }
    for (const kind of ['pine', 'broadleaf', 'cypress', 'tallPine', 'palm']) for (const detail of ['plain', 'light']) {
        const { leaves } = solidTree(kind, detail);
        leaves.computeBoundingBox();
        const { min, max } = leaves.boundingBox;
        assert.ok(max.y > 0.85 && max.y < 1.08, `${kind} ${detail} height ${max.y}`);
        assert.ok(max.x - min.x < 0.8, `${kind} ${detail} width ${max.x - min.x}`);
    }
    const material = solidMaterial();
    assert.equal(material.map, null);
    assert.equal(material.alphaTest, 0);
});

test('the light look keeps trees beside play and marks the rest as outer, losing none', () => {
    const line = [[0, 0], [0, -100], [60, -160]];
    const trees = [[10, -50], [-21, -90], [45, -70], [60, -175], [-60, -150]].map(([x, z]) => ({ x, z }));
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
        assert.deepEqual(meshes.map(mesh => mesh.count), rich ? [1, 1] : [1]); // Solid trees are one mesh
    }
});

test('far trees hide and return with the ball, also on a hole without a mapped line', () => {
    const { view, meshes } = treesOf({ rich: false, simple: true, trees: [5, -20, 6, 90, -100, 6] });
    const shown = () => meshes.filter(mesh => mesh.visible).length;
    assert.equal(shown(), 1);
    view.revealTrees([{ x: 0, z: 0 }, { x: 60, z: -100 }]);
    assert.equal(shown(), 2);
    view.revealTrees([{ x: 0, z: 0 }]);
    assert.equal(shown(), 1);
});
