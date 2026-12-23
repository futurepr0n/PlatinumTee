// calibrationDialog.js - The guided calibration dialog: step title, progress, live
// reading, stillness prompt, tones and the animated phone demo.
// Ported from the putt game (futurepr0n/putt, public/calibration.js and the
// #calibration dialog in public/controller.html at 642993c). The routine itself
// lives in calibration.js; this file only renders it. It never sends a message.

import { createRoutine, KIND_LABELS, SCHEME_LABELS } from './calibration.js';

const NEXT_AFTER_MS = 2500;
const MAX_SHOWN_TURN_DEG = 60;
const SENSOR_STALL_MS = 800;
const NOUNS = { putt: 'putts', iron: 'iron swings', driver: 'drives' };

const MAX_TAPE = 600;
const RECORDED = new Set(['hit', 'again', 'fail', 'done']);

export function createCalibrationDialog({ store, sensors, angle = () => 0, onSaved = () => {}, onTrace = () => {}, onClosed = () => {}, doc = document }) {
    let tape = []; // Readings since the last movement was taken or refused
    const byId = id => doc.getElementById(id);
    const dialog = byId('calibration');
    const action = byId('cal-action');
    const title = byId('cal-title');
    const guide = byId('cal-guide');
    const reading = byId('cal-status');
    const live = byId('cal-live');
    const meter = byId('cal-progress');
    const hand = byId('cal-hand');
    const demo = byId('cal-demo');
    const skip = byId('cal-skip');
    const reset = byId('cal-reset');
    let audio = null, routine = null, target = null, source = null, token = null, timer = null, firstStep = 0, place = {}, isFinished = false, nextTimer = null;

    function cue(hz) {
        if (!audio || audio.state !== 'running') return;
        const tone = audio.createOscillator();
        const volume = audio.createGain();
        tone.frequency.value = hz;
        volume.gain.value = 0.08;
        volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.18);
        tone.connect(volume).connect(audio.destination);
        tone.start();
        tone.stop(audio.currentTime + 0.2);
    }

    function unlockAudio() {
        const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!Audio) return;
        try {
            audio ||= new Audio();
            audio.resume().catch(() => {});
        } catch {
            audio = null;
        }
    }

    const ctxFor = src => ({ ...target, source: src, hand: hand.value, angle: angle() });
    const keyFor = src => (src ? JSON.stringify(ctxFor(src)) : null);
    const recorded = () => routine.hits().slice(firstStep).some(Boolean);
    const clock = () => globalThis.performance.now();

    function build() {
        const src = sensors.source() || store.lastSource();
        const ctx = src ? ctxFor(src) : null;
        routine = createRoutine({
            scheme: target.scheme,
            kind: target.kind,
            hand: hand.value,
            shared: ctx ? store.shared(ctx) : null,
            previous: ctx ? store.read(ctx) : null
        });
        firstStep = 0;
    }

    function illustrate() {
        const d = routine.demo();
        demo.hidden = false;
        demo.dataset.kind = d.kind;
        demo.dataset.step = d.step;
        demo.dataset.side = d.side;
        demo.dataset.phase = d.phase;
        demo.dataset.turn = d.turn ?? '';
        demo.style.setProperty('--reach', d.reach);
        showTurn(0);
    }

    /** The drawn phone and club follow the real phone while a twist is measured */
    function showTurn(degrees) {
        const shown = Math.max(-MAX_SHOWN_TURN_DEG, Math.min(MAX_SHOWN_TURN_DEG, degrees));
        demo.style.setProperty('--turn', `${shown.toFixed(1)}deg`);
    }

    function intro() {
        if (target.scheme === 'arcade') return `Follow the phone for three ${NOUNS[target.kind]}: easy, medium and comfortable. Never swing at full force.`;
        return `Two backswings, open and close the face, then nine ${NOUNS[target.kind]}. Follow the moving phone. Pro swings are recorded without your name, to tune the game.`;
    }

    function ready(message = '') {
        clearInterval(timer);
        timer = null;
        const { done, total } = routine.progress();
        const started = done > firstStep || message;
        meter.max = total;
        meter.value = done;
        title.textContent = started ? routine.step().title : `${KIND_LABELS[target.kind]} · ${SCHEME_LABELS[target.scheme]} calibration${place.position ? ` (${place.position})` : ''}`;
        illustrate();
        guide.textContent = started ? routine.guide() : intro();
        reading.textContent = message || 'Start with the phone still';
        live.textContent = recorded() ? 'Your earlier movements are saved.' : 'Choose your grip. No buttons to hold.';
        action.disabled = false;
        action.textContent = message ? 'Try again' : 'Start calibration';
        hand.disabled = recorded();
        reset.disabled = hand.disabled || !store.read(ctxFor(sensors.source() || store.lastSource() || 'devicemotion'));
        skip.hidden = !routine.canSkip();
        skip.textContent = target.scheme === 'pro' ? 'Skip to swings' : 'Use these swings';
    }

    function running(message, justHit = false) {
        const { done, total } = routine.progress();
        meter.value = done;
        title.textContent = `${routine.step().title} · ${done + 1}/${total}`;
        guide.textContent = routine.guide();
        illustrate();
        reading.textContent = message;
        live.textContent = justHit ? '✓ Got it. Wait for the next high tone.' : 'Wait for the high tone.';
        action.disabled = reset.disabled = hand.disabled = true;
        action.textContent = 'Listening for motion';
        skip.hidden = !routine.canSkip();
        skip.textContent = target.scheme === 'pro' ? 'Skip to swings' : 'Use these swings';
        clearInterval(timer);
        const startedAt = clock();
        timer = setInterval(() => {
            if (keyFor(source) !== token) {
                build();
                return ready('Screen rotated. Start again in your preferred grip.');
            }
            if (clock() - startedAt > SENSOR_STALL_MS && !sensors.ready(source)) {
                return handle(routine.interrupt('Sensor stopped. Check motion access and retry.'));
            }
            handle(routine.tick(clock()));
        }, 100);
    }

    function save(profile) {
        clearInterval(timer);
        timer = null;
        isFinished = true;
        const where = store.save(ctxFor(source), profile);
        demo.hidden = true;
        meter.value = meter.max;
        title.textContent = `${KIND_LABELS[target.kind]} · ${SCHEME_LABELS[target.scheme]} calibrated`;
        guide.textContent = (profile.tuned ? 'Custom power curve.' : target.kind === 'putt' ? 'Standard power curve. Your swing direction is saved.' :
            'Power is set from your strongest swing. For finer control, recalibrate with clearly different strengths.') +
            (profile.straight ? ' Straight aim assist is on.' : '');
        reading.textContent = where === 'device' ? 'Saved on this phone' : 'Saved for this tab only';
        live.textContent = profile.assisted ? 'Twist correction is off for this grip.' : 'Ready for your next turn.';
        action.disabled = false;
        action.textContent = place.next ? `Next: ${KIND_LABELS[place.next]}` : 'Done';
        skip.hidden = true;
        if (place.next) nextTimer = setTimeout(close, NEXT_AFTER_MS); // Closing a finished one opens the next
        onSaved(target);
    }

    function handle(event) {
        if (!event) return;
        if (event.type === 'hold') reading.textContent = event.message;
        else if (event.type === 'progress') live.textContent = event.message;
        else if (event.type === 'go') {
            cue(880);
            illustrate();
            reading.textContent = event.message;
            live.textContent = routine.step().type === 'twist' ? 'The drawing follows your phone.' : 'Follow the gold arrow.';
        } else if (event.type === 'hit') {
            cue(440);
            running(event.message, true);
        } else if (event.type === 'again') {
            cue(220);
            running(event.message);
        } else if (event.type === 'done') {
            cue(440);
            save(event.profile);
        } else if (event.type === 'skipped') {
            firstStep = routine.progress().done;
            ready(event.message);
            action.textContent = 'Start swings';
        } else if (event.type === 'fail') ready(event.message);
    }

    function close() {
        clearTimeout(nextTimer);
        routine?.close();
        clearInterval(timer);
        timer = null;
        if (dialog.open) dialog.close();
    }

    action.addEventListener('click', () => {
        if (routine.phase() === 'done') return close();
        if (routine.phase() !== 'ready') return;
        unlockAudio();
        if (!recorded()) {
            source = sensors.source();
            token = keyFor(source);
            store.setHand(hand.value);
            if (source) store.setLastSource(source);
        }
        if (!source || !sensors.ready(source)) {
            if (recorded() && sensors.source()) {
                build();
                return ready('Sensor changed. Start again with the new source.');
            }
            return ready('No motion readings. Tap Enable motion, then retry.');
        }
        running(routine.begin(clock(), source).message);
    });

    skip.addEventListener('click', () => handle(routine.skip()));
    hand.addEventListener('change', () => {
        store.setHand(hand.value);
        build();
        ready();
    });
    reset.addEventListener('click', () => {
        store.reset(ctxFor(sensors.source() || store.lastSource() || 'devicemotion'));
        build();
        ready('Saved profile cleared.');
        onSaved(target);
    });
    // Later ends the whole run, even on the page that says a swing is saved
    const stop = () => {
        isFinished = false;
        close();
    };
    byId('cal-close').addEventListener('click', stop);
    dialog.addEventListener('cancel', stop);
    dialog.addEventListener('close', () => onClosed(isFinished)); // The routine itself is already closed by now

    return {
        close,
        active: () => dialog.open,
        feed(key, sample) {
            if (!routine || key !== source || keyFor(source) !== token) return;
            tape.push(sample);
            if (tape.length > MAX_TAPE) tape.shift();
            const step = routine.progress().done + 1;
            const event = routine.feed(sample, clock());
            if (RECORDED.has(event?.type)) {
                if (target.scheme === 'pro') onTrace({ kind: target.kind, outcome: `calibrate-${step}-${event.type}`, samples: tape, profile: event.profile ?? null });
                tape = [];
            }
            handle(event);
            const turn = routine.turn();
            if (turn !== null) showTurn(turn);
        },
        /** @param {Object} [where] - {position, next} when it is one of several in a row */
        open({ scheme, kind }, where = {}) {
            close();
            isFinished = false;
            place = where;
            byId('cal-close').textContent = where.position ? 'Later' : 'Close';
            target = { scheme, kind };
            hand.value = store.hand();
            tape = [];
            build();
            ready();
            dialog.showModal();
        }
    };
}
