// motionUi.js - Motion on the controller: the opt-in beta switch, sensor access,
// the Calibration screen listing all six profiles, the calibration dialog, the
// turn-time prompt for a swing kind without a profile, and the live motion surface.
// Only MotionPlay sends, and only on the player's own turn.

import Motion from '../motion/Motion.js';
import { createSensors } from '../motion/sensors.js';
import { createHold } from '../motion/hold.js';
import { createProfileStore, profilePrompt, KIND_LABELS, SCHEME_LABELS } from './calibration.js';
import { createCalibrationDialog } from './calibrationDialog.js';
import { MotionPlay, directionText } from './motionPlay.js';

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
const AIM_REFRESH_MS = 50;
const STATUS_TEXT = { calibrated: '✓ Calibrated', defaults: 'Defaults', missing: 'Missing' };
export const BETA_KEY = 'platinumtee.motion.beta';
const MOTION_MODES = { 'motion-arcade': 'arcade', 'motion-pro': 'pro' };

function readBeta(storage) {
    try {
        return storage?.getItem(BETA_KEY) === '1';
    } catch {
        return false;
    }
}

export function screenAngle() {
    return globalThis.screen?.orientation?.angle ?? globalThis.orientation ?? 0;
}

// `watch` returns the watch view (pause/resume), paused while the player's own swing is armed.
export function createMotionUi({ storage, client, picker, rerender, watch = () => null, doc = document }) {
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
        promptSwipe: byId('prompt-swipe'),
        beta: byId('motion-beta'),
        reason: byId('motion-reason'),
        tools: byId('motion-tools'),
        surface: byId('motion-surface'),
        label: byId('motion-label'),
        aimRow: byId('aim-row'),
        aim: byId('motion-aim'),
        aimReset: byId('aim-reset'),
        aimValue: byId('aim-value'),
        swing: byId('motion-swing'),
        power: byId('motion-power').firstElementChild,
        tap: byId('motion-tap'),
        practice: byId('motion-practice'),
        feedback: byId('motion-feedback')
    };
    const store = createProfileStore({ storage });
    const sensors = createSensors();
    const sampleListeners = new Set();
    let verified = false, starting = false, swipeTurnId = null, prompt = null, beta = readBeta(storage);
    const preferredMode = picker.readStored();
    let sensorText = 'Motion is off. Tap Enable motion to check this device.';

    const ctx = () => ({ source: sensors.source() || store.lastSource() || 'devicemotion', hand: store.hand(), angle: screenAngle() });
    const dialog = createCalibrationDialog({ store, sensors, angle: screenAngle, onSaved: () => rerender(), doc });

    // A saved profile for this grip, or Arcade defaults the player accepted
    // (with the grip's shared twist and bias when another kind has them).
    function resolveProfile({ scheme, kind, source }) {
        const here = { ...ctx(), source, scheme, kind };
        const saved = store.read(here);
        if (saved || scheme !== 'arcade' || !store.usesDefaults(kind)) return saved;
        const shared = store.shared(here);
        return { ...Motion.defaults, ...(shared ? { twist: shared.twist, bias: shared.bias } : {}) };
    }

    const play = new MotionPlay({
        client,
        sensors,
        mode: () => (swiping() ? null : picker.mode),
        resolveProfile,
        blocked: () => dialog.active() || Boolean(prompt),
        angle: screenAngle,
        watch,
        onChange: () => rerender()
    });
    const hold = createHold(reason => play.cancel(reason));
    const cancelPlay = reason => (hold.active() ? hold.cancel(reason) : play.cancel(reason));
    for (const mode of Object.keys(MOTION_MODES)) {
        picker.surfaces[mode] = {
            cancel: () => {
                cancelPlay('Mode changed');
                play.resetAim();
            }
        };
    }

    function onSample(key, sample) {
        dialog.feed(key, sample);
        for (const listener of sampleListeners) listener(key, sample);
    }

    function syncCaps() {
        picker.caps = {
            ...picker.caps,
            motionEnabled: beta,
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
                cancelPlay('Motion stopped');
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
            syncCaps();
            if (result.ok && MOTION_MODES[preferredMode] && picker.mode !== preferredMode) picker.select(preferredMode);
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
        renderBeta();
        renderSurface(state);
    }

    function renderBeta() {
        els.beta.checked = beta;
        els.tools.hidden = !beta;
        els.sensorStatus.hidden = !beta;
        if (!beta) els.screen.hidden = true;
        const blocked = picker.modes().find(mode => MOTION_MODES[mode.id] && !mode.hidden && !mode.available);
        els.reason.textContent = beta && blocked ? `${blocked.label}: ${blocked.reason}` : '';
    }

    function renderSurface(state) {
        play.sync();
        const scheme = MOTION_MODES[picker.mode];
        els.surface.hidden = !scheme || swiping();
        if (els.surface.hidden) return;
        store.setScheme(scheme);
        const kind = state.update?.swingKind ?? null;
        els.label.textContent = kind ? `${KIND_LABELS[kind]} · ${SCHEME_LABELS[scheme]}` : SCHEME_LABELS[scheme];
        els.aimRow.hidden = scheme === 'pro';
        els.aim.hidden = scheme === 'pro';
        els.aimValue.textContent = `Aim: ${directionText(play.aim)}`;
        els.aim.classList.toggle('active', Boolean(play.aiming));
        els.aim.textContent = play.aiming ? 'TURN TO AIM' : 'HOLD TO AIM';
        els.aim.disabled = !play.aiming && (play.armed() || Boolean(prompt) || !(play.practice || client.isMyTurn()));
        els.aimReset.disabled = play.armed() || Boolean(play.aiming) || play.aim === 0;
        const tap = play.tap && scheme === 'arcade';
        els.tap.hidden = scheme === 'pro';
        els.tap.textContent = play.tap ? 'Tap once' : 'Hold';
        els.tap.setAttribute('aria-pressed', String(play.tap));
        els.tap.disabled = els.practice.disabled = play.armed() || Boolean(play.aiming);
        els.practice.textContent = play.practice ? 'Practice: on' : 'Practice: off';
        els.practice.setAttribute('aria-pressed', String(play.practice));
        els.swing.classList.toggle('active', play.armed());
        els.swing.disabled = !play.armed() && (Boolean(prompt) || !(play.practice || client.isMyTurn()));
        els.swing.textContent = play.armed() ? (tap ? 'CANCEL' : play.phase === 'aim' ? 'AIM · SWING' : 'SWING')
            : scheme === 'pro' ? 'HOLD' : tap ? 'TAP TO ARM' : 'HOLD & SWING';
        els.power.style.width = `${Math.round((1 - Math.max(0, Math.min(1, play.power))) * 100)}%`;
        els.feedback.textContent = play.message;
    }

    els.beta.addEventListener('change', () => {
        beta = els.beta.checked;
        try {
            if (beta) storage?.setItem(BETA_KEY, '1');
            else storage?.removeItem(BETA_KEY);
        } catch {
            // Kept for this tab only.
        }
        if (!beta && MOTION_MODES[picker.mode]) picker.select('trackball');
        syncCaps();
        rerender();
    });
    hold.bind(els.swing, () => play.press(), () => play.release());
    hold.bind(els.aim, () => play.startAim(), () => play.endAim());
    els.aimReset.addEventListener('click', () => play.resetAim());
    els.tap.addEventListener('click', () => {
        if (play.armed()) return;
        play.tap = !play.tap;
        rerender();
    });
    els.practice.addEventListener('click', () => {
        if (play.armed()) return;
        play.resetAim();
        play.practice = !play.practice;
        rerender();
    });
    setInterval(() => play.tick(), 250);
    setInterval(() => play.moveAim(), AIM_REFRESH_MS);
    globalThis.addEventListener?.('orientationchange', () => cancelPlay('Screen rotated'));
    globalThis.addEventListener?.('pagehide', () => cancelPlay('Page closed'));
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
        play.resetAim();
        swipeTurnId = client.state.update?.turnId ?? null;
        rerender();
    });
    doc.addEventListener('visibilitychange', () => {
        if (!doc.hidden) return;
        dialog.close();
        cancelPlay('Page hidden');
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
        play,
        onSample: listener => sampleListeners.add(listener)
    };
}
