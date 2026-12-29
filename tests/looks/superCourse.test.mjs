import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { HoleModel, HeightGrid } from '../../js/courses/HoleModel.js';
import { HoleView } from '../../js/courses/HoleView.js';
import { themeOf } from '../../js/courses/themes.js';
import { Look } from '../../js/looks/Look.js';
import { placeOf } from '../../js/looks/places.js';
import { SunGlow } from '../../js/looks/sunGlow.js';
import { bankHeights } from '../../js/looks/pond.js';
import { terrainLight } from '../../js/looks/terrainLight.js';
import { SKIES } from '../../js/weather/conditions.js';
import { addLights } from '../../js/sceneSetup.js';

test('a hill blocks low sun on its far side and reduces skylight at its foot', () => {
    const grid = new HeightGrid({ minX: 0, minZ: 0, columns: 9, rows: 3, spacing: 1, heights: new Float32Array(27) });
    const sun = new THREE.Vector3(1, 0.12, 0).normalize();
    assert.ok(terrainLight(grid, sun).image.data.every(n => n === 255));
    for (let r = 0; r < 3; r++) grid.heights[r * 9 + 4] = 2;
    const { data } = terrainLight(grid, sun).image;
    assert.ok(data[2 * 2] < 50);
    assert.equal(data[6 * 2], 255);
    assert.ok(data[3 * 2 + 1] < 255);
});

const hole = new HoleModel(JSON.parse(await readFile(new URL('../../courses/muskoka-rock/hole-10.json', import.meta.url))));
hole.cupRadius = 0.1875;

function draw(name, low = false) {
    const scene = new THREE.Scene(), light = addLights(scene);
    const renderer = { extensions: { has: () => true }, capabilities: { precision: 'highp', maxTextureSize: 8192, maxTextures: 16, maxSamples: 4 } };
    const look = new Look({ scene, light, renderer, low });
    look.set(name);
    // Exercise the material hooks without requiring WebGL for a sky bake.
    look.goTo = (theme, sky) => { look.place = placeOf(themeOf(theme), theme, sky); };
    return new HoleView(scene, hole, { look, low, sky: { ...SKIES.rain, azimuth: 120, elevation: 7 } });
}

function shaderOf(material, lib = THREE.ShaderLib.standard) {
    const shader = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader };
    material.onBeforeCompile(shader);
    return shader;
}

function trees(view) {
    return view.group.children.filter(mesh => mesh.name === 'trees');
}

function instances(view) {
    return trees(view).flatMap(mesh => Array.from({ length: mesh.count }, (_, i) => {
        const matrix = new THREE.Matrix4();
        mesh.getMatrixAt(i, matrix);
        return [mesh.geometry.uuid, ...matrix.elements].join(',');
    })).sort();
}

test('SuperGFX preserves the playable mesh, pin and every enhanced tree transform', () => {
    const base = draw('enhanced'), fine = draw('super');
    for (const name of ['ground', 'cup', 'stick']) {
        const a = base.group.getObjectByName(name), b = fine.group.getObjectByName(name);
        assert.deepEqual(a.position, b.position);
        assert.ok(a.quaternion.equals(b.quaternion));
        assert.deepEqual(a.geometry?.attributes.position.array, b.geometry?.attributes.position.array);
        assert.deepEqual(a.geometry?.index.array, b.geometry?.index.array);
    }
    assert.deepEqual(instances(base), instances(fine));
    const ground = view => view.group.getObjectByName('ground').material;
    const a = shaderOf(ground(base)), b = shaderOf(ground(fine));
    assert.equal(a.vertexShader, b.vertexShader);
    assert.notEqual(ground(base).customProgramCacheKey(), ground(fine).customProgramCacheKey());
    assert.match(b.fragmentShader, /gRelief = slope/);
    assert.match(b.fragmentShader, /reflectedLight.directDiffuse \*= sunlight/);
    assert.equal(b.uniforms.uCover.value.y, 0);
    const grass = shaderOf(fine.grass.mesh.material);
    assert.equal(b.uniforms.uTerrain.value, grass.uniforms.uTerrain.value);
    assert.match(grass.fragmentShader, /texture2D\(uTerrain, \(vRoot/);
    fine.setClearing({ x: 1, y: 3, z: 5 });
    assert.deepEqual(b.uniforms.uBall.value.toArray(), [1, 3, 5]);
    base.dispose();
    fine.dispose();
});

test('leaf shadows share wind and cutouts, and new GPU resources dispose once per hole', () => {
    const fine = draw('super');
    const crown = trees(fine).find(mesh => mesh.customDepthMaterial);
    assert.ok(crown.receiveShadow);
    const leaf = shaderOf(crown.material), depth = shaderOf(crown.customDepthMaterial, THREE.ShaderLib.depth);
    assert.equal(leaf.uniforms.uTime, depth.uniforms.uTime);
    assert.equal(leaf.uniforms.uSway, depth.uniforms.uSway);
    assert.match(depth.vertexShader, /transformed.xz \+=/);
    assert.match(depth.fragmentShader, /diffuseColor.a \*=/);
    assert.match(leaf.fragmentShader, /vOpenSky/);
    const { uniforms } = shaderOf(fine.group.getObjectByName('ground').material);
    const resources = new Set([uniforms.uTurf.value, uniforms.uGravel.value, uniforms.uTerrain.value]);
    for (const mesh of trees(fine)) if (mesh.customDepthMaterial) resources.add(mesh.customDepthMaterial);
    for (const { close, far } of fine.crowns.shapes.values()) {
        resources.add(close);
        resources.add(far);
    }
    let disposed = 0;
    for (const resource of resources) resource.addEventListener('dispose', () => disposed++);
    fine.dispose();
    assert.equal(disposed, resources.size);
});

test('legacy looks allocate no SuperGFX resources and low detail needs no grass mesh', () => {
    for (const name of ['light', 'original', 'enhanced', 'super']) {
        const view = draw(name, true);
        assert.equal(view.grass, undefined);
        assert.ok(trees(view).every(mesh => !mesh.customDepthMaterial && !mesh.receiveShadow));
        const { uniforms } = shaderOf(view.group.getObjectByName('ground').material);
        assert.equal(Boolean(uniforms.uTurf), name === 'super');
        assert.equal(Boolean(uniforms.uTerrain), name === 'super');
        view.dispose();
    }
});

test('moving the camera trades distant sprays for fine leaves without moving trees', () => {
    const view = draw('super');
    const { mesh, shapes, members } = view.crowns.stands[0];
    const matrices = mesh.instanceMatrix.array.slice();
    view.revealTrees([members[0]]);
    assert.equal(mesh.geometry, shapes.close);
    assert.ok(mesh.geometry.attributes.position.count > shapes.base.attributes.position.count);
    view.revealTrees([{ x: 2000, z: 2000 }]);
    assert.equal(mesh.geometry, shapes.far);
    assert.ok(mesh.geometry.attributes.position.count < shapes.base.attributes.position.count);
    assert.deepEqual(mesh.instanceMatrix.array, matrices);
    view.dispose();
});

test('the denser patch keeps short blades clear of the moving ball and fixed cup', () => {
    const base = draw('enhanced'), fine = draw('super');
    const blades = view => {
        const { instanceCount, attributes } = view.grass.mesh.geometry;
        return instanceCount * attributes.position.count / 3;
    };
    assert.ok(blades(fine) > 2 * blades(base));
    const { vertexShader, uniforms } = shaderOf(fine.grass.mesh.material);
    fine.setClearing({ x: 2, z: -7 });
    assert.deepEqual(uniforms.uClearing.value.toArray(), [2, -7]);
    const positions = new Map([['a', { x: 2, z: -7 }], ['b', { x: 5, z: 3 }]]);
    fine.setClearing(positions.get('a'), positions);
    assert.equal(uniforms.uBallCount.value, 2);
    assert.deepEqual([...uniforms.uBalls.value.slice(0, 4)], [2, -7, 5, 3]);
    positions.delete('b');
    fine.setClearing(positions.get('a'), positions);
    assert.equal(uniforms.uBallCount.value, 1);
    assert.deepEqual(uniforms.uPin.value.toArray(), [hole.pin.x, hole.pin.z]);
    assert.match(vertexShader, /min\(ballGap, pinGap\)/);
    assert.equal(shaderOf(base.grass.mesh.material).uniforms.uPin, undefined);
    fine.dispose();
    base.dispose();
});

test('the pond reflection field follows the surveyed bank and crown and is owned by the water', () => {
    const grid = new HeightGrid({ minX: 0, minZ: 0, columns: 9, rows: 9, spacing: 1, heights: new Float32Array(81).fill(2) });
    const field = bankHeights({ grid, trees: [4, 4, 8] });
    const values = Array.from(field.image.data, THREE.DataUtils.fromHalfFloat);
    assert.deepEqual(values.slice(0, 4), [2, 2, 2, 0]);
    assert.deepEqual(values.slice(160, 164), [2, 2, 10, 1]);
    field.dispose();
    const fine = draw('super'), base = draw('enhanced');
    const pond = fine.richWater(), original = base.richWater();
    let disposed = 0;
    pond.uniforms.uBanks.value.addEventListener('dispose', () => disposed++);
    assert.match(pond.fragmentShader, /textureLod\(uBanks/);
    assert.doesNotMatch(original.fragmentShader, /uBanks/);
    pond.dispose();
    original.dispose();
    assert.equal(disposed, 1);
    fine.dispose();
    base.dispose();
});

test('sun scattering follows the camera and vanishes in overcast light', () => {
    const renderer = {
        getDrawingBufferSize: size => size.set(10, 10),
        getRenderTarget() {}, setRenderTarget() {}, render() {}
    };
    const glow = new SunGlow(renderer);
    const camera = new THREE.PerspectiveCamera(), scene = new THREE.Scene();
    const place = { sun: new THREE.Vector3(0, 0, -1), sunColour: new THREE.Color(), disc: 1 };
    glow.render(scene, camera, place);
    assert.deepEqual(glow.light.toArray(), [0.5, 0.5, 1, 1]);
    place.disc = 0;
    glow.render(scene, camera, place);
    assert.equal(glow.light.w, 0);
    place.disc = 1;
    camera.rotation.y = Math.PI;
    glow.render(scene, camera, place);
    assert.equal(glow.light.w, 0);
    glow.dispose();
});
