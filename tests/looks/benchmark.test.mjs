import test from 'node:test';
import assert from 'node:assert/strict';
import { settleLook, timeFrame } from '../../js/looks/benchmark.js';
import { LookSwitch } from '../../js/looks/LookSwitch.js';
import { AdaptiveResolution } from '../../js/adaptiveResolution.js';
import { rememberAutomatic, rememberedAutomatic, saveLook, startsLight } from '../../js/looks/preference.js';

function settle(costs, { name = 'original', television = true, ...rest } = {}) {
    const look = { isAutomatic: true, isRemembered: false, supported: true, gpu: 'test', name, ...rest };
    const shown = [];
    settleLook({ look, television, time: () => costs[look.name], change: (next) => { look.name = next; shown.push(next); } });
    return { name: look.name, shown };
}

test('a strong TV is moved up, a weak one down, and an average one stays', () => {
    assert.equal(settle({ original: 6, enhanced: 12 }).name, 'enhanced');
    assert.deepEqual(settle({ original: 9, enhanced: 40 }), { name: 'original', shown: ['enhanced', 'original'] });
    assert.equal(settle({ original: 17, enhanced: 18 }).name, 'enhanced'); // Both held back by the same thing
    assert.equal(settle({ original: 12, enhanced: 26 }).name, 'enhanced'); // A little less sharpness makes up for it
    assert.deepEqual(settle({ original: 18 }, { supported: false }).shown, []);
    assert.equal(settle({ original: 90 }).name, 'light');
    assert.equal(settle({ original: 5 }, { supported: false }).name, 'original');
});

test('phones are never moved up, to spare the battery, and a computer that cannot cope moves down', () => {
    assert.equal(settle({ original: 3, enhanced: 5 }, { television: false }).name, 'original');
    assert.equal(settle({ enhanced: 10 }, { television: false, name: 'enhanced' }).name, 'enhanced');
    assert.equal(settle({ enhanced: 200, original: 60 }, { television: false, name: 'enhanced' }).name, 'light');
});

test('a look the player chose, or one measured before, is left alone', () => {
    for (const rest of [{ isAutomatic: false }, { isRemembered: true }]) assert.deepEqual(settle({ original: 500 }, rest).shown, []);
});

test('timing leaves out the first frame, which builds shaders, and stops early when it is hopeless', () => {
    const run = (costs) => {
        let now = 0, drawn = 0;
        const gl = { readPixels() {} };
        const best = timeFrame({ getContext: () => gl }, () => { now += costs[Math.min(drawn++, costs.length - 1)]; }, () => now);
        return [best, drawn];
    };
    assert.deepEqual(run([900, 30, 8, 9, 8.5]), [8, 5]);
    assert.deepEqual(run([900, 300]), [300, 3]);
});

test('the measured look is kept for a few days, for the same graphics card only', () => {
    const values = new Map();
    const store = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
    const day = 24 * 3600_000;
    rememberAutomatic('light', 'Mali', { store, now: 0 });
    assert.equal(rememberedAutomatic('Mali', { store, now: day }), 'light');
    assert.equal(rememberedAutomatic('Tegra', { store, now: day }), null);
    assert.equal(rememberedAutomatic('Mali', { store, now: 10 * day }), null);
    assert.equal(startsLight({ store, search: '', now: day }), true);
    assert.equal(startsLight({ store, search: '', now: 10 * day }), false);
    saveLook('original', store);
    assert.equal(startsLight({ store, search: '', now: day }), false);
});

test('each look is timed at the sharpness it is played in', () => {
    let ratio = 0;
    const timed = [];
    const renderer = { setPixelRatio(value) { ratio = value; }, getContext: () => ({ readPixels() {} }) };
    const look = {
        isAutomatic: true, isRemembered: false, supported: true, gpu: 'test', name: 'enhanced', renderer,
        get pace() { return this.name === 'enhanced' ? false : this.name === 'light' ? 'light' : 'fast'; },
        render() {
            timed.push([this.name, ratio]);
            for (const until = performance.now() + (this.name === 'enhanced' ? 50 : 26); performance.now() < until;);
        }
    };
    const resolution = new AdaptiveResolution(renderer, 2, null, () => look.pace);
    LookSwitch.prototype.settle.call({ look, label() {}, pick(name) { look.name = name; } }, { resolution });
    assert.deepEqual([...new Set(timed.map(String))], ['enhanced,2', 'original,1.25']);
    assert.equal(look.name, 'light');
});
