// motionUi.js - Motion on the controller: motion access and calibration when a motion mode is
// chosen, the Calibration screen, the turn-time prompt for a swing kind without a profile,
// and the live motion surface. Only MotionPlay sends, and only on the player's own turn.

import Motion from '../motion/Motion.js';
import { createSensors } from '../motion/sensors.js';
import { createHold } from '../motion/hold.js';
import { createProfileStore, profilePrompt, KIND_LABELS, SCHEME_LABELS } from './calibration.js';
import { tracePayloads } from '../motion/swingTrace.js';
import { createCalibrationDialog } from './calibrationDialog.js';
import { MotionPlay, directionText } from './motionPlay.js';
import { MotionSetup } from './MotionSetup.js';
import { MOTION_MODES } from './inputModes.js';

const AIM_REFRESH_MS = 50;
const STATUS_TEXT = { calibrated: '✓ Calibrated', defaults: 'Defaults', missing: 'Missing' };
export function screenAngle() {
    return globalThis.screen?.orientation?.angle ?? globalThis.orientation ?? 0;
}

// `watch` returns the watch view (pause/resume), paused while the player's own swing is armed.
export function createMotionUi({ storage, client, picker, rerender, finish, watch = () => null, doc = document }) {
    const byId = id => doc.getElementById(id);
    const els = {
        open: byId('calibration-open'),
        screen: byId('calibration-screen'),
        context: byId('calibration-context'),
        list: byId('calibration-list'),
        back: byId('calibration-back'),
        all: byId('calibration-all'),
        enable: byId('motion-enable'),
        sensorStatus: byId('motion-sensor-status'),
        prompt: byId('profile-prompt'),
        promptText: byId('profile-prompt-text'),
        promptCalibrate: byId('prompt-calibrate'),
        promptDefaults: byId('prompt-defaults'),
        promptSwipe: byId('prompt-swipe'),
        panel: byId('motion-panel'),
        reason: byId('motion-reason'),
        surface: byId('motion-surface'),
        label: byId('motion-label'),
        aimRow: byId('aim-row'),
        aim: byId('motion-aim'),
        aimReset: byId('aim-reset'),
        aimValue: byId('aim-value'),
        swing: byId('motion-swing'),
        power: byId('motion-power').firstElementChild,
        options: byId('motion-options'),
        tap: byId('motion-tap'),
        practice: byId('motion-practice'),
        feedback: byId('motion-feedback')
    };
    const store = createProfileStore({ storage });
    const sensors = createSensors();
    const sampleListeners = new Set();
    let swipeTurnId = null, prompt = null, plainMode = 'trackball', note = '', hasTriedQuietly = false;
    const scheme = () => MOTION_MODES[picker.mode] ?? null;
    const isPlayer = () => client.state.status === 'joined' && client.state.role === 'player';

    const ctx = () => ({ source: sensors.source() || store.lastSource() || 'devicemotion', hand: store.hand(), angle: screenAngle() });
    const dialog = createCalibrationDialog({
        store,
        sensors,
        angle: screenAngle,
        onSaved: () => rerender(),
        onTrace: swing => client.sendTrace(tracePayloads({ id: client.createId(), ...swing })),
        onClosed: (isDone) => {
            setup.calibrated(isDone);
            rerender();
        },
        doc
    });
    const setup = new MotionSetup({
        start: startSensors,
        scheme,
        isMissing: (scheme, kind) => store.status({ ...ctx(), scheme, kind }) === 'missing',
        kindNow: () => client.state.update?.swingKind ?? null,
        canCalibrate: () => isPlayer() && !dialog.active() && !swiping() && !play.armed(),
        calibrate: (target, place) => dialog.open(target, place),
        giveUp: (reason) => {
            picker.select(plainMode);
            note = `${reason} Switched back.`;
        },
        onChange: () => rerender()
    });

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
        onGrown: (target, profile) => store.save({ ...ctx(), ...target }, profile),
        finish,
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

    async function startSensors() {
        const pending = sensors.start(onSample, {
            onEnd: (reason) => {
                cancelPlay('Motion stopped');
                setup.lost(reason);
                dialog.close();
                rerender();
            }
        });
        const result = await pending;
        const source = sensors.source() || result.source;
        if (result.ok && source) store.setLastSource(source);
        return result;
    }

    // Where access was already given, or never has to be asked for, motion starts without a tap.
    function startQuietly() {
        if (!doc.hidden && scheme() && isPlayer() && setup.status === 'off' && !setup.isDenied) setup.enable({ quiet: true });
    }

    function swiping() {
        return swipeTurnId !== null && swipeTurnId === client.state.update?.turnId;
    }

    /** Call when the player picks a way to swing */
    function modeChosen(mode) {
        if (!MOTION_MODES[mode]) plainMode = mode;
        note = '';
        swipeTurnId = null;
        setup.choose();
    }

    function renderList() {
        const here = ctx();
        els.context.textContent = `${here.hand === 'left' ? 'Left' : 'Right'}-handed grip`;
        els.list.replaceChildren(...store.list(here).filter(row => row.scheme === scheme()).map((row) => {
            const item = doc.createElement('li');
            const label = doc.createElement('span');
            label.textContent = row.label;
            const status = doc.createElement('span');
            status.className = `profile-status ${row.status}`;
            status.textContent = STATUS_TEXT[row.status];
            const calibrate = doc.createElement('button');
            calibrate.type = 'button';
            calibrate.textContent = row.status === 'calibrated' ? 'Recalibrate' : 'Calibrate';
            calibrate.addEventListener('click', () => setup.begin(row.kind, { asked: true }));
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
        if (scheme() && isPlayer() && !hasTriedQuietly) {
            hasTriedQuietly = true;
            startQuietly();
        }
        setup.guide();
        renderPanel();

        prompt = setup.isReady && client.isMyTurn() && !dialog.active() && !swiping()
            ? profilePrompt({ mode: picker.mode, kind: state.update?.swingKind, store, ctx: ctx() })
            : null;
        els.prompt.hidden = !prompt;
        if (prompt) {
            els.promptText.textContent = `No ${KIND_LABELS[prompt.kind]} profile for ${SCHEME_LABELS[prompt.scheme]} yet. Your turn waits.`;
            els.promptDefaults.hidden = !prompt.options.includes('defaults');
        }
        renderSurface(state);
    }

    function renderPanel() {
        const isMotion = Boolean(scheme()), isBusy = setup.status === 'checking';
        els.panel.hidden = !isMotion;
        els.enable.textContent = isBusy ? 'Checking…' : setup.isReady ? 'Motion ready ✓' : 'Enable motion';
        els.enable.disabled = isBusy || play.armed() || Boolean(play.aiming);
        els.enable.classList.toggle('needed', !setup.isReady);
        els.sensorStatus.textContent = setup.isReady ? '' : setup.message;
        if (!isMotion) els.screen.hidden = true;
        els.open.disabled = play.armed() || Boolean(play.aiming);
        els.open.setAttribute('aria-expanded', String(!els.screen.hidden));
        if (!els.screen.hidden) renderList();
        els.reason.textContent = note || picker.modes().find(mode => MOTION_MODES[mode.id] && !mode.available)?.reason || '';
    }

    function renderSurface(state) {
        play.sync();
        const isPro = scheme() === 'pro';
        els.surface.hidden = els.options.hidden = !scheme() || !setup.isReady || swiping();
        document.body.classList.toggle('motion-play', !els.surface.hidden);
        if (els.surface.hidden) return;
        store.setScheme(scheme());
        const kind = state.update?.swingKind ?? null;
        els.label.textContent = kind ? `${KIND_LABELS[kind]} · ${SCHEME_LABELS[scheme()]}` : SCHEME_LABELS[scheme()];
        els.aimRow.hidden = isPro;
        els.aim.hidden = isPro;
        els.aimValue.textContent = `Aim: ${directionText(play.aim)}`;
        els.aim.classList.toggle('active', Boolean(play.aiming));
        els.aim.textContent = play.aiming ? 'TURN TO AIM' : 'HOLD TO AIM';
        els.aim.disabled = !play.aiming && (play.armed() || Boolean(prompt) || !(play.practice || client.isMyTurn()));
        els.aimReset.disabled = play.armed() || Boolean(play.aiming) || play.aim === 0;
        const tap = play.tap && !isPro;
        els.tap.hidden = isPro;
        els.tap.textContent = play.tap ? 'Tap once' : 'Hold';
        els.tap.setAttribute('aria-pressed', String(play.tap));
        els.tap.disabled = els.practice.disabled = play.armed() || Boolean(play.aiming);
        els.practice.textContent = play.practice ? 'Practice: on' : 'Practice: off';
        els.practice.setAttribute('aria-pressed', String(play.practice));
        els.swing.classList.toggle('active', play.armed());
        els.swing.disabled = !play.armed() && (Boolean(prompt) || !(play.practice || client.isMyTurn()));
        els.swing.textContent = play.armed() ? (tap ? 'CANCEL' : play.phase === 'aim' ? 'AIM · SWING' : 'SWING')
            : isPro ? 'HOLD' : tap ? 'TAP TO ARM' : 'HOLD & SWING';
        els.power.style.width = `${Math.round((1 - Math.max(0, Math.min(1, play.power))) * 100)}%`;
        els.feedback.textContent = play.message;
    }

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
    els.enable.addEventListener('click', () => setup.enable());
    doc.addEventListener('click', () => isPlayer() && setup.tapped());
    els.open.addEventListener('click', () => {
        els.screen.hidden = !els.screen.hidden;
        rerender();
    });
    els.all.addEventListener('click', () => setup.begin(client.state.update?.swingKind ?? null, { again: true }));
    els.back.addEventListener('click', () => {
        els.screen.hidden = true;
        rerender();
    });
    els.promptCalibrate.addEventListener('click', () => prompt && setup.begin(prompt.kind, { asked: true }));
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
        if (!doc.hidden) return startQuietly();
        dialog.close();
        cancelPlay('Page hidden');
    });

    return {
        render,
        store,
        sensors,
        dialog,
        ctx,
        setup,
        swiping,
        modeChosen,
        showsPrompt: () => Boolean(prompt),
        play,
        onSample: listener => sampleListeners.add(listener)
    };
}
