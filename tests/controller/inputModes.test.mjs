import test from 'node:test';
import assert from 'node:assert/strict';

import { listInputModes, modeAvailability, InputModePicker } from '../../js/controller/inputModes.js';
import { ClassicMeter } from '../../js/controller/ClassicMeter.js';

const noMotion = { secureContext: false, motionVerified: false, kind: 'iron', hasProfile: () => false, motionEnabled: true };
const verified = { ...noMotion, secureContext: true, motionVerified: true };

test('classic and trackball are always available', () => {
    for (const id of ['classic', 'trackball']) assert.deepEqual(modeAvailability(id, noMotion), { available: true, reason: '' });
});

test('motion modes need a secure context, then verified readings', () => {
    assert.equal(modeAvailability('motion-arcade', noMotion).available, false);
    assert.match(modeAvailability('motion-arcade', noMotion).reason, /https/);
    const insecureVerified = { ...noMotion, motionVerified: true };
    assert.match(modeAvailability('motion-pro', insecureVerified).reason, /https/);
    assert.match(modeAvailability('motion-arcade', { ...noMotion, secureContext: true }).reason, /not verified/);
});

test('arcade plays on a profile or defaults; pro needs a profile for the current kind', () => {
    assert.equal(modeAvailability('motion-arcade', verified).available, true);
    assert.equal(modeAvailability('motion-arcade', { ...verified, allowDefaults: false }).available, false);
    assert.match(modeAvailability('motion-arcade', { ...verified, allowDefaults: false }).reason, /Calibrate Arcade for Iron/);

    assert.deepEqual(modeAvailability('motion-pro', verified), { available: false, reason: 'Calibrate Pro for Iron first.' });
    const proIron = { ...verified, hasProfile: (scheme, kind) => scheme === 'pro' && kind === 'iron' };
    assert.equal(modeAvailability('motion-pro', proIron).available, true);
    assert.equal(modeAvailability('motion-pro', { ...proIron, kind: 'driver' }).available, false);
    assert.equal(modeAvailability('unknown', verified).available, false);
});

test('motion modes stay hidden until motion is enabled, with their reasons kept', () => {
    const hidden = listInputModes({ ...verified, motionEnabled: false });
    assert.deepEqual(hidden.filter(mode => !mode.hidden).map(mode => mode.id), ['classic', 'trackball']);
    const shown = listInputModes(noMotion);
    assert.deepEqual(shown.map(mode => [mode.id, mode.available, mode.hidden]), [
        ['classic', true, false],
        ['trackball', true, false],
        ['motion-arcade', false, false],
        ['motion-pro', false, false]
    ]);
    assert.equal(shown[0].label, 'Classic');
});

function memoryStorage(initial = {}) {
    const data = new Map(Object.entries(initial));
    return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
}

test('the picker restores a stored, available mode and falls back to trackball', () => {
    const caps = { ...verified, motionEnabled: false };
    assert.equal(new InputModePicker({ storage: memoryStorage({ 'platinumtee:inputMode': 'classic' }), caps }).mode, 'classic');
    assert.equal(new InputModePicker({ storage: memoryStorage({ 'platinumtee:inputMode': 'motion-pro' }), caps }).mode, 'trackball');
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
        caps: { ...verified, motionEnabled: false },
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
