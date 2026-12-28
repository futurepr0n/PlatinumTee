import test from 'node:test';
import assert from 'node:assert/strict';
import { treeDetail, treeShapes } from '../../js/courses/trees.js';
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
    const stands = standsOf(trees, line);
    const picked = outer => stands.filter(stand => stand.outer === outer).flatMap(stand => stand.members);
    assert.equal(stands.flatMap(stand => stand.members).length, trees.length);
    assert.deepEqual(picked(true), [trees[2], trees[4]]);
    assert.ok(standsOf(trees).every(stand => !stand.outer));
});

test('outer trees show before the ball can reach them', () => {
    const stand = { members: [{ x: 50, z: -60 }], outer: true };
    assert.equal(isRevealed(stand, { x: 0, z: 0 }), false);
    assert.equal(isRevealed(stand, { x: 30, z: -40 }), true);
});
