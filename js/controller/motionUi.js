// motionUi.js - Motion settings on the controller: sensor access, the Calibration
// screen listing all six profiles, the calibration dialog, and the turn-time prompt
// shown when a turn's swing kind has no profile. Nothing here sends a shot.

import { createSensors } from '../motion/sensors.js';
import { createProfileStore, profilePrompt, KIND_LABELS, SCHEME_LABELS } from './calibration.js';
import { createCalibrationDialog } from './calibrationDialog.js';

const SENSOR_TEXT = {
    'insecure-context': 'Motion needs the secure (https) site.',
    unsupported: 'This browser has no motion sensors.',
    'permission-denied': 'Motion access was denied. Allow it in the browser settings, then retry.',
    'permission-error': 'Motion access could not be requested. Retry.',
    'no-data': 'No motion readings on this device.',
    'all-null': 'This device reports empty motion readings.',
    frozen: 'Motion readings are frozen. Move the phone and retry.',
    hidden: 'Motion paused while the page was hidden. Tap Enable motion.',
    stopped: 'Motion stopped.'
};
const STATUS_TEXT = { calibrated: '✓ Calibrated', defaults: 'Defaults', missing: 'Missing' };

export function screenAngle() {
    return globalThis.screen?.orientation?.angle ?? globalThis.orientation ?? 0;
}

export function createMotionUi({ storage, client, picker, rerender, doc = document }) {
    const byId = id => doc.getElementById(id);
    const els = {
        open: byId('calibration-open'),
        screen: byId('calibration-screen'),
        context: byId('calibration-context'),
        list: byId('calibration-list'),
        back: byId('calibration-back'),
        enable: byId('motion-enable'),
        sensorStatus: byId('motion-sensor-status'),
        prompt: byId('profile-prompt'),
        promptText: byId('profile-prompt-text'),
        promptCalibrate: byId('prompt-calibrate'),
        promptDefaults: byId('prompt-defaults'),
        promptSwipe: byId('prompt-swipe')
    };
    const store = createProfileStore({ storage });
    const sensors = createSensors();
    const sampleListeners = new Set();
    let verified = false, starting = false, swipeTurnId = null, prompt = null;
    let sensorText = 'Motion is off. Tap Enable motion to check this device.';

    const ctx = () => ({ source: sensors.source() || store.lastSource() || 'devicemotion', hand: store.hand(), angle: screenAngle() });
    const dialog = createCalibrationDialog({ store, sensors, angle: screenAngle, onSaved: () => rerender(), doc });

    function onSample(key, sample) {
        dialog.feed(key, sample);
        for (const listener of sampleListeners) listener(key, sample);
    }

    function syncCaps() {
        picker.caps = {
            ...picker.caps,
            motionVerified: verified,
            kind: client.state.update?.swingKind ?? null,
            allowDefaults: true,
            hasProfile: (scheme, kind) => store.status({ ...ctx(), scheme, kind }) === 'calibrated'
        };
    }

    // Must run straight from a click: iOS asks for motion access synchronously.
    function enable() {
        if (starting) return;
        starting = true;
        const pending = sensors.start(onSample, {
            onEnd: (reason) => {
                verified = false;
                sensorText = SENSOR_TEXT[reason] ?? 'Motion stopped.';
                dialog.close();
                rerender();
            }
        });
        sensorText = 'Checking motion readings. Move the phone gently…';
        rerender();
        pending.then((result) => {
            starting = false;
            verified = result.ok;
            const source = sensors.source() || result.source;
            if (result.ok && source) store.setLastSource(source);
            sensorText = result.ok ? `Motion ready${source ? ` · ${source}` : ''}` : SENSOR_TEXT[result.reason] ?? 'Motion is unavailable.';
            rerender();
        });
    }

    function swiping() {
        return swipeTurnId !== null && swipeTurnId === client.state.update?.turnId;
    }

    function renderList() {
        const here = ctx();
        els.context.textContent = `${here.hand === 'left' ? 'Left' : 'Right'}-handed grip · ${here.source} · ${here.angle}°`;
        els.list.replaceChildren(...store.list(here).map((row) => {
            const item = doc.createElement('li');
            const label = doc.createElement('span');
            label.textContent = row.label;
            const status = doc.createElement('span');
            status.className = `profile-status ${row.status}`;
            status.textContent = STATUS_TEXT[row.status];
            const calibrate = doc.createElement('button');
            calibrate.type = 'button';
            calibrate.textContent = row.status === 'calibrated' ? 'Recalibrate' : 'Calibrate';
            calibrate.addEventListener('click', () => dialog.open(row));
            const reset = doc.createElement('button');
            reset.type = 'button';
            reset.textContent = 'Reset';
            reset.disabled = row.status === 'missing';
            reset.addEventListener('click', () => {
                store.reset({ ...here, scheme: row.scheme, kind: row.kind });
                rerender();
            });
            item.append(label, status, calibrate, reset);
            return item;
        }));
    }

    function render(state) {
        const turnId = state.update?.turnId ?? null;
        if (swipeTurnId !== null && swipeTurnId !== turnId) swipeTurnId = null;
        syncCaps();
        els.sensorStatus.textContent = sensorText;
        els.enable.textContent = verified ? 'Motion ready' : 'Enable motion';
        els.enable.disabled = verified || starting;
        els.open.setAttribute('aria-expanded', String(!els.screen.hidden));
        if (!els.screen.hidden) renderList();

        prompt = client.isMyTurn() && !dialog.active() && !swiping()
            ? profilePrompt({ mode: picker.mode, kind: state.update?.swingKind, store, ctx: ctx() })
            : null;
        els.prompt.hidden = !prompt;
        if (prompt) {
            els.promptText.textContent = `No ${KIND_LABELS[prompt.kind]} profile for ${SCHEME_LABELS[prompt.scheme]} yet. Your turn waits.`;
            els.promptDefaults.hidden = !prompt.options.includes('defaults');
        }
    }

    els.enable.addEventListener('click', enable);
    els.open.addEventListener('click', () => {
        els.screen.hidden = !els.screen.hidden;
        rerender();
    });
    els.back.addEventListener('click', () => {
        els.screen.hidden = true;
        rerender();
    });
    els.promptCalibrate.addEventListener('click', () => prompt && dialog.open(prompt));
    els.promptDefaults.addEventListener('click', () => {
        if (prompt?.scheme === 'arcade') store.useDefaults(prompt.kind);
        rerender();
    });
    els.promptSwipe.addEventListener('click', () => {
        swipeTurnId = client.state.update?.turnId ?? null;
        rerender();
    });
    doc.addEventListener('visibilitychange', () => {
        if (doc.hidden) dialog.close();
    });

    return {
        render,
        store,
        sensors,
        dialog,
        ctx,
        swiping,
        verified: () => verified,
        showsPrompt: () => Boolean(prompt),
        onSample: listener => sampleListeners.add(listener)
    };
}
