import test from 'node:test';
import assert from 'node:assert/strict';

import { listInputModes, modeAvailability, InputModePicker } from '../../js/controller/inputModes.js';
import { ClassicMeter } from '../../js/controller/ClassicMeter.js';

const secure = { secureContext: true };
const insecure = { secureContext: false };

test('classic and trackball are always available', () => {
    for (const id of ['classic', 'trackball']) assert.deepEqual(modeAvailability(id, insecure), { available: true, reason: '' });
});

test('motion modes need a secure page and sensors, and nothing else', () => {
    for (const id of ['motion-arcade', 'motion-pro']) {
        assert.match(modeAvailability(id, insecure).reason, /https/);
        assert.match(modeAvailability(id, { ...secure, motionSupported: false }).reason, /no motion sensors/);
        assert.deepEqual(modeAvailability(id, secure), { available: true, reason: '' });
    }
    assert.equal(modeAvailability('unknown', secure).available, false);
});

test('every mode is always listed', () => {
    assert.deepEqual(listInputModes(insecure).map(mode => [mode.id, mode.available]), [
        ['classic', true], ['trackball', true], ['motion-arcade', false], ['motion-pro', false]
    ]);
    assert.equal(listInputModes(insecure)[0].label, 'Classic');
});

function memoryStorage(initial = {}) {
    const data = new Map(Object.entries(initial));
    return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
}

test('the picker restores a stored, available mode and falls back to trackball', () => {
    const caps = insecure;
    assert.equal(new InputModePicker({ storage: memoryStorage({ 'platinumtee:inputMode': 'classic' }), caps }).mode, 'classic');
    assert.equal(new InputModePicker({ storage: memoryStorage({ 'platinumtee:inputMode': 'motion-pro' }), caps }).mode, 'trackball');
    assert.equal(new InputModePicker({ storage: memoryStorage({ 'platinumtee:inputMode': 'motion-pro' }), caps: secure }).mode, 'motion-pro');
    assert.equal(new InputModePicker({ storage: null, caps }).mode, 'trackball');
});

test('switching mode mid-turn cancels armed input without sending and reports the change', () => {
    const sent = [];
    const changes = [];
    const storage = memoryStorage();
    const meter = new ClassicMeter({ now: () => 0, onShot: intent => sent.push(intent) });
    let trackballCancelled = 0;
    const picker = new InputModePicker({
        storage,
        caps: insecure,
        initial: 'classic',
        surfaces: { classic: meter, trackball: { cancel: () => { trackballCancelled++; } } },
        onModeChange: mode => changes.push(mode)
    });

    meter.start();
    meter.tap();
    assert.equal(meter.phase, 'accuracy');
    assert.equal(picker.select('trackball'), true);
    assert.equal(meter.phase, 'idle');
    assert.deepEqual(sent, []);
    assert.deepEqual(changes, ['trackball']);
    assert.equal(storage.getItem('platinumtee:inputMode'), 'trackball');

    assert.equal(picker.select('trackball'), false);
    assert.equal(picker.select('motion-pro'), false);
    assert.equal(picker.select('classic'), true);
    assert.equal(trackballCancelled, 1);
    assert.deepEqual(changes, ['trackball', 'classic']);
});
