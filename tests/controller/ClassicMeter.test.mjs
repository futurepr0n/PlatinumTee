import test from 'node:test';
import assert from 'node:assert/strict';

import { ClassicMeter, powerAt, accuracyAt, METER_TICK_MS } from '../../js/controller/ClassicMeter.js';
import { createClassicShotIntent } from '../../js/shotControls/ShotIntent.js';

function fakeElement() {
    return { style: {}, appendChild() {}, querySelector: () => null };
}

async function hostMeterValue(modulePath, className, ticks, args) {
    const realDocument = globalThis.document;
    const realSetInterval = globalThis.setInterval;
    const realClearInterval = globalThis.clearInterval;
    let tick = null;
    globalThis.document = { getElementById: id => (id === 'power-container' ? null : fakeElement()), createElement: fakeElement };
    globalThis.setInterval = (fn) => { tick = fn; return 1; };
    globalThis.clearInterval = () => {};
    try {
        const Meter = (await import(modulePath))[className];
        const meter = new Meter(...args);
        meter.startAnimation();
        for (let i = 0; i < ticks; i++) tick();
        return meter.stopAnimation();
    } finally {
        globalThis.document = realDocument;
        globalThis.setInterval = realSetInterval;
        globalThis.clearInterval = realClearInterval;
    }
}

test('phone meter values match the host PowerMeter and AccuracyMeter tick for tick', async () => {
    for (const ticks of [1, 10, 40, 66, 67, 68, 100, 133, 134, 135, 150, 300, 1001]) {
        const elapsed = ticks * METER_TICK_MS + 7;
        assert.equal(powerAt(elapsed), await hostMeterValue('../../js/ui/PowerMeter.js', 'PowerMeter', ticks, ['power-meter']), `power ${ticks}`);
        assert.equal(accuracyAt(elapsed), await hostMeterValue('../../js/ui/AccuracyMeter.js', 'AccuracyMeter', ticks, ['accuracy-meter', 'marker']), `accuracy ${ticks}`);
    }
});

function clockedMeter() {
    let clock = 0;
    const shots = [];
    const meter = new ClassicMeter({ now: () => clock, onShot: intent => shots.push(intent) });
    return { meter, shots, advance: ms => { clock += ms; } };
}

test('start, power tap and accuracy tap produce the same intent as the host meter', () => {
    const { meter, shots, advance } = clockedMeter();
    assert.equal(meter.phase, 'idle');
    meter.start();
    assert.equal(meter.phase, 'power');
    advance(40 * METER_TICK_MS);
    meter.tap();
    assert.equal(meter.phase, 'accuracy');
    advance(10 * METER_TICK_MS);
    const intent = meter.tap();
    assert.equal(meter.phase, 'idle');

    const power = powerAt(40 * METER_TICK_MS);
    const accuracy = accuracyAt(10 * METER_TICK_MS);
    assert.deepEqual(shots, [{ directionOffset: 0, power, accuracy }]);
    assert.deepEqual(intent, shots[0]);
    const { source, ...hostIntent } = createClassicShotIntent({ directionOffset: 0, power, accuracy });
    assert.deepEqual({ ...hostIntent, curve: 0, spin: 0, launchModifier: 1 }, { ...hostIntent, ...shots[0] });
});

test('a zero-power tap and cancel never send', () => {
    const { meter, shots, advance } = clockedMeter();
    meter.start();
    meter.tap();
    assert.equal(meter.phase, 'accuracy');
    advance(METER_TICK_MS);
    assert.equal(meter.tap(), null);
    assert.equal(meter.phase, 'idle');
    assert.equal(meter.lastMiss, 'NO_POWER');

    meter.start();
    advance(20 * METER_TICK_MS);
    meter.tap();
    meter.cancel();
    assert.equal(meter.phase, 'idle');
    assert.equal(meter.tap(), null);
    assert.deepEqual(shots, []);
});

test('read reports the live marker positions for the view', () => {
    const { meter, advance } = clockedMeter();
    assert.deepEqual(meter.read(), { phase: 'idle', power: 0, accuracy: 0.5 });
    meter.start();
    advance(10 * METER_TICK_MS);
    assert.equal(meter.read().power, powerAt(10 * METER_TICK_MS));
});
