import test from 'node:test';
import assert from 'node:assert/strict';
import { MotionSetup } from '../../js/controller/MotionSetup.js';

function setup({ results = [{ ok: true }], missing = ['driver', 'iron', 'putt'], kindNow = null, scheme = 'arcade' } = {}) {
    const world = { scheme, missing: new Set(missing), opened: [], gaveUp: [], asked: 0, free: true };
    const guide = new MotionSetup({
        start: () => Promise.resolve(results[Math.min(world.asked++, results.length - 1)]),
        scheme: () => world.scheme,
        isMissing: (_, kind) => world.missing.has(kind),
        kindNow: () => kindNow,
        canCalibrate: () => world.free,
        calibrate: ({ scheme, kind }, { position, next }) => world.opened.push([scheme, kind, position, next]),
        giveUp: (reason) => { world.gaveUp.push(reason); world.scheme = null; }
    });
    return { guide, world };
}

test('choosing motion asks for access, then walks through every missing swing', async () => {
    const { guide, world } = setup();
    guide.choose();
    guide.tapped();
    await new Promise(setImmediate);
    assert.equal(guide.isReady, true);
    assert.deepEqual(world.opened, [['arcade', 'driver', '1 of 3', 'iron']]);
    guide.calibrated(true);
    guide.calibrated(true);
    guide.calibrated(true);
    assert.deepEqual(world.opened.slice(1), [['arcade', 'iron', '2 of 3', 'putt'], ['arcade', 'putt', '3 of 3', null]]);
    guide.guide();
    assert.equal(world.opened.length, 3, 'only once');
});

test('the swing needed now comes first, saved ones are skipped, and Later ends the guide until the mode is chosen again', async () => {
    const { guide, world } = setup({ missing: ['driver', 'putt'], kindNow: 'putt', scheme: 'pro' });
    await guide.enable();
    assert.deepEqual(world.opened, [['pro', 'putt', '1 of 2', 'driver']]);
    guide.calibrated(false);
    guide.guide();
    assert.equal(world.opened.length, 1);
    guide.choose();
    guide.guide();
    assert.equal(world.opened.length, 2);
});

test('nothing opens over a swing or another dialog', async () => {
    const { guide, world } = setup();
    world.free = false;
    await guide.enable();
    assert.equal(world.opened.length, 0);
    world.free = true;
    guide.guide();
    assert.equal(world.opened.length, 1);
});

test('a dropped sensor is asked for again on the next tap, and calibration carries on', async () => {
    const { guide, world } = setup();
    await guide.enable();
    guide.lost('hidden');
    guide.calibrated(false);
    assert.equal(guide.isReady, false);
    guide.tapped();
    await new Promise(setImmediate);
    assert.equal(guide.isReady, true);
    assert.equal(world.opened.length, 2);
});

test('a refusal waits for the button, while a device without sensors goes back', async () => {
    const denied = setup({ results: [{ ok: false, reason: 'permission-denied' }, { ok: true }] });
    await denied.guide.enable();
    denied.guide.tapped();
    assert.equal(denied.world.asked, 1, 'taps do not nag');
    assert.equal(denied.world.gaveUp.length, 0);
    await denied.guide.enable();
    assert.equal(denied.guide.isReady, true);

    const desktop = setup({ results: [{ ok: false, reason: 'no-data' }] });
    await desktop.guide.enable();
    assert.equal(desktop.world.gaveUp.length, 1);
    assert.equal(desktop.world.opened.length, 0);
});

test('a refusal without a tap leaves the next tap free to ask', async () => {
    const { guide, world } = setup({ results: [{ ok: false, reason: 'permission-denied' }, { ok: true }] });
    await guide.enable({ quiet: true });
    guide.tapped();
    await new Promise(setImmediate);
    assert.equal(world.asked, 2);
    assert.equal(guide.isReady, true);
});

test('a gap in the readings never takes motion away once it has worked', async () => {
    const { guide, world } = setup({ results: [{ ok: true }, { ok: false, reason: 'no-data' }, { ok: true }] });
    let gaveUp = 0;
    guide.giveUp = () => gaveUp++;
    await guide.enable();
    guide.lost('no-data');
    await guide.enable();
    assert.equal(gaveUp, 0);
    assert.match(guide.message, /Tap anywhere/);
    guide.tapped();
    await new Promise(setImmediate);
    assert.equal(guide.isReady, true);
    assert.equal(world.asked, 3);
});

test('taps outside a motion mode never ask', () => {
    const { guide, world } = setup({ scheme: null });
    guide.tapped();
    assert.equal(world.asked, 0);
});

test('calibrating one swing by hand carries on with the missing ones, and Calibrate all redoes them all', async () => {
    const { guide, world } = setup({ missing: ['putt'], scheme: 'pro' });
    guide.begin('iron', { asked: true });
    guide.calibrated(true);
    assert.deepEqual(world.opened.map(([, kind]) => kind), ['iron', 'putt']);
    guide.calibrated(true);
    world.opened.length = 0;
    guide.begin('putt', { again: true });
    guide.calibrated(true);
    guide.calibrated(true);
    assert.deepEqual(world.opened.map(([, kind]) => kind), ['putt', 'driver', 'iron']);
});
