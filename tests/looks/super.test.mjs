import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Look } from '../../js/looks/Look.js';
import { LookSwitch } from '../../js/looks/LookSwitch.js';
import { chosenLook, rememberAutomatic, rememberedAutomatic, LOOKS } from '../../js/looks/preference.js';
import { AdaptiveResolution } from '../../js/adaptiveResolution.js';
import { addLights } from '../../js/sceneSetup.js';

function view({ floats = true, maxTextureSize = 8192 } = {}) {
    const scene = new THREE.Scene(), light = addLights(scene);
    const renderer = {
        extensions: { has: () => floats },
        capabilities: { precision: 'highp', maxTextureSize, maxTextures: 16, maxSamples: 4 },
        debug: { onShaderError: null }, setPixelRatio() {}
    };
    const look = new Look({ scene, renderer, light });
    look.isAutomatic = false;
    return { scene, look, renderer };
}

test('SuperGFX is a manual choice only, including stored and stale measurements', () => {
    const items = new Map(), store = { getItem: k => items.get(k), setItem: (k, v) => items.set(k, v) };
    assert.equal(chosenLook({ search: '?graphics=super', store }), 'super');
    assert.equal(chosenLook({ search: '', store }), 'super');
    rememberAutomatic('enhanced', 'gpu', { store });
    rememberAutomatic('super', 'gpu', { store });
    assert.equal(rememberedAutomatic('gpu', { store }), 'enhanced');
    for (const [key, value] of items) items.set(key, value.replace('enhanced', 'super'));
    assert.equal(rememberedAutomatic('gpu', { store }), null);
});

test('the button offers SuperGFX after Enhanced and skips it without enough support', () => {
    const { look } = view();
    look.set('enhanced');
    const button = {};
    const control = Object.assign(Object.create(LookSwitch.prototype), { look, button, onChange() {} });
    control.next();
    assert.equal(look.name, 'super');
    assert.equal(look.rich, true);
    assert.equal(look.pace, 0);
    assert.equal(button.textContent, 'Graphics: SuperGFX');
    assert.deepEqual(LOOKS.filter(name => look.allowed(name) === name), ['light', 'original', 'enhanced', 'super']);
    assert.equal(view({ maxTextureSize: 2048 }).look.allowed('super'), 'enhanced');
    assert.equal(view({ floats: false }).look.allowed('super'), 'original');
});

test('sustained struggles at the resolution floor step manual SuperGFX down once', () => {
    const { look, renderer } = view();
    look.set('super');
    let redraws = 0;
    const control = Object.assign(Object.create(LookSwitch.prototype), { look, button: {}, onChange: () => redraws++ });
    const resolution = new AdaptiveResolution(renderer, 2, () => control.tooSlow(), () => look.pace);
    let now = 0;
    while (look.name === 'super' && now < 60000) resolution.tick(now += 55);
    assert.equal(look.name, 'enhanced');
    assert.equal(redraws, 1);
    resolution.tick(now += 16);
    assert.equal(resolution.ratio, 2); // Enhanced starts at its own full sharpness

    assert.equal(look.isAutomatic, true); // Still too slow, so it goes on down
    for (const end = now + 60000; look.name === 'enhanced' && now < end;) resolution.tick(now += 55);
    assert.equal(look.name, 'original');
});

test('a driver rejecting a shader falls back outside rendering and restores the debug handler', () => {
    const { look, renderer } = view();
    let errors = 0;
    const previous = renderer.debug.onShaderError = () => errors++;
    look.set('super');
    const control = Object.assign(Object.create(LookSwitch.prototype), { look, button: {}, onChange() {} });
    renderer.debug.onShaderError();
    assert.equal(look.name, 'super');
    control.tick(10);
    assert.equal(errors, 1);
    assert.equal(look.name, 'enhanced');
    assert.equal(look.allowed('super'), 'enhanced');
    assert.equal(renderer.debug.onShaderError, previous);
});

test('a shared sky keeps the weather haze when crossing the SuperGFX boundary', () => {
    const { look } = view();
    look.placeName = 'shared';
    look.place = { haze: 1500, exposure: 2 };
    look.set('super');
    assert.ok(look.haze.value < 1500);
    assert.equal(look.renderer.toneMappingExposure, 1.8);
    look.set('enhanced');
    assert.equal(look.haze.value, 1500);
    assert.equal(look.renderer.toneMappingExposure, 1.8);
    look.place.haze = 82;
    look.set('super');
    assert.equal(look.haze.value, 82);
});

test('changing between the rich looks releases each glow target once and keeps the sky', () => {
    const { look } = view();
    let released = 0;
    const sky = { dispose() { released++; } };
    look.set('enhanced');
    look.target = sky;
    for (const name of ['super', 'enhanced']) {
        let disposed = 0;
        look.glow = { dispose() { disposed++; } };
        look.set(name);
        assert.equal(disposed, 1);
        assert.equal(look.glow, null);
        assert.equal(look.target, sky);
        assert.equal(released, 0);
    }
    look.dispose();
    assert.equal(released, 1);
});
