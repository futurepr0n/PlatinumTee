import test from 'node:test';
import assert from 'node:assert/strict';

import * as Course from '../js/course.js';

function trackingScene() {
    const objects = new Set();
    return {
        objects,
        add(object) { objects.add(object); },
        remove(object) { objects.delete(object); }
    };
}

function disposedFlag(resource) {
    const state = { disposed: false };
    resource.addEventListener('dispose', () => { state.disposed = true; });
    return state;
}

test('replacing a hole frees the old hole meshes but keeps shared tree shapes', () => {
    const scene = trackingScene();
    Course.initCourse(scene);
    Course.generateNewHole();

    const [first] = scene.objects;
    const own = [], shared = [];
    first.traverse(object => {
        if (object.geometry) (object.name === 'trees' ? shared : own).push(disposedFlag(object.geometry));
    });
    Course.generateNewHole();

    assert.ok(own.length >= 5 && shared.length >= 1);
    assert.ok(own.every(flag => flag.disposed));
    assert.ok(shared.every(flag => !flag.disposed));
    assert.equal(scene.objects.has(first), false);
    assert.equal(scene.objects.size, 1);
});
