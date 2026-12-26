import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Look } from '../../js/looks/Look.js';
import { LookSwitch } from '../../js/looks/LookSwitch.js';
import { naturalTheme, placeOf } from '../../js/looks/places.js';
import { shoreDistance } from '../../js/looks/water.js';
import { AdaptiveResolution } from '../../js/adaptiveResolution.js';
import { addLights } from '../../js/sceneSetup.js';
import { addSky } from '../../js/sky.js';
import { THEMES, themeOf } from '../../js/courses/themes.js';

function view({ floats = true } = {}) {
    const scene = new THREE.Scene();
    addSky(scene);
    const renderer = { extensions: { has: () => floats }, getContext: () => { throw new Error('none'); }, toneMappingExposure: 1 };
    const light = addLights(scene);
    return { scene, renderer, light, look: new Look({ scene, renderer, light }) };
}

test('going back to the original restores its light, haze, sky and shadows', () => {
    const { scene, renderer, light, look } = view();
    look.set('original');
    const read = () => [scene.fog, scene.environment, renderer.toneMappingExposure, light.color.getHex(), light.intensity, light.shadow.mapSize.x, light.shadow.camera.right, light.shadow.camera.far, scene.getObjectByName('sky').visible, scene.getObjectByName('ambient').visible];
    const before = read();
    look.set('enhanced');
    assert.equal(scene.fog, null);
    assert.equal(scene.getObjectByName('sky').visible, false);
    look.set('original');
    assert.deepEqual(read(), before);
});

test('a device without high-range drawing keeps the original', () => {
    const { look } = view({ floats: false });
    look.set('enhanced');
    assert.equal(look.rich, false);
});

test('the original look leaves materials alone; enhanced ones get their own shader names', () => {
    const { look } = view();
    look.set('original');
    const material = new THREE.MeshStandardMaterial();
    const untouched = material.onBeforeCompile;
    assert.equal(look.finish(material, 'ground').onBeforeCompile, untouched);
    look.set('enhanced');
    const keys = ['ground', 'grass', 'leaves', 'bark'].map(kind => look.finish(new THREE.MeshStandardMaterial(), kind).customProgramCacheKey());
    assert.equal(new Set(keys).size, 4);
});

test('every course has a sun ahead of the player, above the horizon and off the centre line', () => {
    for (const name of Object.keys(THEMES)) {
        const { sun } = placeOf(themeOf(name), name);
        assert(sun.z < 0, `${name} sun ahead`);
        assert(sun.y > 0.2 && sun.y < 0.6, `${name} height ${sun.y}`);
        assert(Math.abs(sun.x) > 0.4, `${name} aside ${sun.x}`);
    }
});

test('natural colours keep every surface but dull the greens', () => {
    const saturation = value => new THREE.Color(value).getHSL({}).s;
    for (const theme of Object.values(THEMES)) {
        const natural = naturalTheme(theme);
        assert.deepEqual(Object.keys(natural), Object.keys(theme));
        assert(saturation(natural.fairway) < saturation(theme.fairway));
        assert.equal(natural.sand, theme.sand);
    }
});

test('shore distance grows from the land out to sea', () => {
    const height = x => x < 0 ? 5 : -1;
    const shore = shoreDistance({ bounds: { minX: -30, maxX: 30, minZ: -30, maxZ: 30 }, seaLevel: 0, heightAt: height, far: { at: height } });
    const at = (x, z) => shore.data[Math.round((z - shore.minZ) / 1.5) * shore.columns + Math.round((x - shore.minX) / 1.5)] / 255 * 25;
    assert.equal(at(-12, 0), 0);
    assert(Math.abs(at(9, 0) - 10) < 2, `near shore ${at(9, 0)}`);
    assert(at(18, 5) > at(9, 5));
    assert.equal(at(60, 0), 25);
});

test('only an automatic look gives way, one step at a time, when the device struggles', () => {
    let struggles = 0;
    const resolution = new AdaptiveResolution({ setPixelRatio() {} }, 1, () => struggles++);
    for (let i = 0, now = 0; i < 1200; i++) resolution.tick(now += 60);
    assert(struggles > 0);

    const quick = new AdaptiveResolution({ setPixelRatio() {} }, 1, () => assert.fail('fast enough'));
    for (let i = 0, now = 0; i < 1200; i++) quick.tick(now += 25);

    const picks = [];
    const press = look => LookSwitch.prototype.tooSlow.call({ look, pick: (...args) => picks.push(args) });
    press({ isAutomatic: false, name: 'enhanced' });
    press({ isAutomatic: true, name: 'light' });
    assert.equal(picks.length, 0);
    press({ isAutomatic: true, name: 'enhanced' });
    press({ isAutomatic: true, name: 'original' });
    assert.deepEqual(picks.map(([name, options]) => [name, options.remember]), [['original', false], ['light', false]]);
});

test('the light look drops shadows and cloud detail, and gives them back', () => {
    const { scene, light, look } = view();
    look.set('original');
    const clouds = () => scene.getObjectByName('sky').material.defines.OCTAVES;
    const before = clouds();
    look.set('light');
    assert.deepEqual([look.rich, look.pace, light.castShadow], [false, 'light', false]);
    assert.ok(clouds() < before);
    look.set('original');
    assert.deepEqual([look.pace, light.castShadow, clouds()], ['fast', true, before]);
});
