// motionPlay.js - Live motion shots on the controller. One arm (a tap or a hold)
// reads one swing and sends at most one shot, for the turn it was armed on.
// Arcade: hold AIM and turn the phone, then swing for power. Pro: one hold steers, swings and
// squares the face. Follows putt's startPutt/finishStroke flow
// (futurepr0n/putt, public/controller.js at 642993c).
//
// Sign convention: the motion core reports face and aim with positive = left, as
// putt does; PlatinumTee's directionOffset and curve use positive = right (see
// js/controls.js and js/shotShape.js), so both are negated here. Verify the sign
// on a real device.

import Motion from '../motion/Motion.js';
import Pro from '../motion/Pro.js';
import { swingKind } from '../motion/swingKinds.js';
import { tracePayloads } from '../motion/swingTrace.js';
import { stillBias, KIND_LABELS } from './calibration.js';

const MAX_DIRECTION_DEG = 45;
const AIM_STEP_DEG = 0.5;
const AIM_SEND_MS = 80;
const ATTEMPT_TIMEOUT_MS = 8000;
const TAP_SETTLE_MS = 400;
const FOLLOW_THROUGH_MS = 420; // recorded after a swing; the sensors keep half a second
const SCHEMES = { 'motion-arcade': 'arcade', 'motion-pro': 'pro' };
const REJECT_CUES = { 'too-hard': 'Smaller swing — sensor maxed', 'double-peak': 'Swing once, smoothly' };
export const CUES = Object.freeze({
    still: 'Hold still before starting',
    through: 'Finish through the ball',
    gap: 'Motion readings paused. Try again.',
    back: 'Swing farther back',
    held: 'Keep holding until you have swung'
});

const clamp = (v, limit) => Math.max(-limit, Math.min(limit, v));
const toGame = deg => (deg === 0 ? 0 : -deg);
const wrapDegrees = deg => ((deg % 360) + 540) % 360 - 180;
const toAimStep = deg => clamp(Math.round(deg / AIM_STEP_DEG) * AIM_STEP_DEG, MAX_DIRECTION_DEG) || 0;

export function directionText(deg) {
    return Math.abs(deg) < 0.5 ? 'Straight' : `${Math.round(Math.abs(deg))}° ${deg < 0 ? 'left' : 'right'}`;
}

export function shotSummary(intent, kind) {
    return `${Math.round(intent.power * 100)}% · ${directionText(intent.directionOffset)} · ${KIND_LABELS[kind] ?? kind}`;
}

// What the sensors measured, logged by the server so power can be tuned from real swings.
function swingReading(result, { kind }, toGo) {
    return { kind, back: result.backswing, speed: result.impactSpeed, raw: result.raw, points: result.points ?? null, toGo };
}

export class MotionPlay {
    constructor({
        client,
        sensors,
        mode,
        resolveProfile,
        blocked = () => false,
        angle = () => 0,
        now = () => globalThis.performance.now(),
        finish = intent => intent,
        watch = () => null,
        vibrate = pattern => globalThis.navigator?.vibrate?.(pattern),
        onChange = () => {},
        onGrown = () => {},
        later = (fn, ms) => globalThis.setTimeout(fn, ms)
    }) {
        this.later = later;
        this.onGrown = onGrown; // A Pro swing beat the calibrated full one
        this.client = client;
        this.sensors = sensors;
        this.mode = mode;
        this.resolveProfile = resolveProfile;
        this.blocked = blocked;
        this.angle = angle;
        this.now = now;
        this.finish = finish; // Adds what the player chose apart from the swing
        this.watch = watch;
        this.vibrate = vibrate;
        this.onChange = onChange;
        this.aim = 0;
        this.aiming = null;
        this.aimTurnId = null;
        this.shownAim = 0;
        this.lastAimSent = -Infinity;
        this.tap = false;
        this.practice = false;
        this.attempt = null;
        this.power = 0;
        this.phase = 'idle';
        this.message = '';
        this.paused = false;
        this.awaitingResult = false;
        this.lastLive = -Infinity;
    }

    scheme() {
        return SCHEMES[this.mode()] ?? null;
    }

    kind() {
        const kind = this.client.state.update?.swingKind;
        return kind ?? (this.practice ? 'putt' : null);
    }

    armed() {
        return Boolean(this.attempt);
    }

    // Arcade aim, as in putt: while AIM is held, turning the phone turns the line from
    // where it was. Release locks it for the swing.
    startAim() {
        if (this.attempt || this.aiming || this.scheme() !== 'arcade' || this.blocked()) return false;
        if (!this.practice && !this.client.isMyTurn()) return this.refuse('Wait for your turn.');
        const base = this.sensors.heading();
        if (base === null) return this.refuse('No heading. Tap Enable motion and allow orientation access.');
        this.aiming = { base, anchor: this.aim, angle: this.angle() };
        this.message = 'Turn the phone to aim, then let go';
        this.onChange();
        return true;
    }

    moveAim() {
        if (!this.aiming) return;
        const { base, anchor, angle } = this.aiming;
        const heading = this.sensors.heading();
        if (heading === null) return this.endAim('Heading lost. Hold AIM again.');
        if (this.angle() !== angle) return this.endAim('Screen rotated. Hold AIM again.');
        const aim = toAimStep(anchor + toGame(wrapDegrees(heading - base)));
        const moved = aim !== this.aim;
        this.aim = aim;
        this.showAim(aim);
        if (moved) this.onChange();
    }

    endAim(message = `Aim set: ${directionText(this.aim).toLowerCase()}. Now swing.`) {
        if (!this.aiming) return false;
        this.aiming = null;
        this.showAim(this.aim, true);
        this.message = message;
        this.onChange();
        return true;
    }

    resetAim() {
        if (this.attempt || this.aiming) return;
        this.aim = 0;
        this.message = '';
        this.showAim(0, true);
        this.onChange();
    }

    // Previews the line on the host and to watchers, at most every AIM_SEND_MS unless final.
    showAim(aim, final = false) {
        if (this.practice || aim === this.shownAim) return;
        const now = this.now();
        if (!final && now - this.lastAimSent < AIM_SEND_MS) return;
        if (!this.client.sendAim(aim)) return;
        this.lastAimSent = now;
        this.shownAim = aim;
    }

    refuse(message) {
        this.message = message;
        this.onChange();
        return false;
    }

    // Starts one attempt: the press of a hold, or a tap in tap-to-arm mode.
    // Returns false when nothing was armed, so a hold is not taken.
    press() {
        if (this.attempt) {
            if (this.tap && this.attempt.scheme === 'arcade') this.cancel('Cancelled');
            return false;
        }
        const scheme = this.scheme();
        if (!scheme || this.aiming || this.blocked()) return false;
        const live = !this.practice;
        if (live && !this.client.isMyTurn()) return this.refuse('Wait for your turn.');
        const kind = this.kind();
        if (!kind) return this.refuse('Wait for your turn.');
        if (live && this.client.state.club) return this.refuse('Changing club. Try again.');
        const source = this.sensors.source();
        if (!source) return this.refuse('No motion readings. Tap Enable motion.');
        const saved = this.resolveProfile({ scheme, kind, source });
        if (!saved) {
            return this.refuse(scheme === 'pro' ? `Calibrate Pro for ${KIND_LABELS[kind]} first.` :
                `Calibrate ${KIND_LABELS[kind]} or use defaults first.`);
        }
        const k = swingKind(kind);
        const bias = Motion.baseline(this.sensors.samples(source), k) || saved.bias || Motion.defaults.bias;
        const profile = { ...saved, bias };
        const attempt = {
            scheme, kind, k, profile, saved, practice: !live,
            turnId: live ? this.client.state.update.turnId : null,
            waiting: this.tap && scheme === 'arcade',
            read: null, result: null, lastT: null, samples: [], source, tape: [...this.sensors.samples(source)],
            start: this.now(), angle: this.angle()
        };
        attempt.read = this.reader(attempt, profile);
        attempt.pin = this.sensors.attempt((key, sample) => this.feed(sample));
        if (!attempt.pin) return this.refuse('No motion readings. Tap Enable motion.');
        this.attempt = attempt;
        this.power = 0;
        this.phase = attempt.waiting ? 'waiting' : scheme === 'pro' ? 'aim' : 'swing';
        this.message = attempt.waiting ? 'Hold still to arm one swing' :
            scheme === 'pro' ? 'Turn to aim. Keep holding and swing.' : 'Swing back and through the ball';
        this.pauseWatch();
        this.onChange();
        return true;
    }

    reader(attempt, profile) {
        return attempt.scheme === 'pro' ? Pro.stroke(profile, 1, attempt.k) : Motion.stroke(profile, 1, attempt.k);
    }

    // End of a hold. Tap mode ignores it; otherwise a swing without contact is a miss.
    release() {
        const a = this.attempt;
        if (!a || (this.tap && a.scheme === 'arcade')) return;
        this.miss(this.missedCue(a));
    }

    missedCue({ waiting, scheme, result }) {
        if (waiting) return CUES.still;
        return scheme === 'pro' && !(result?.backswing > 0) ? CUES.held : CUES.through;
    }

    tick(now = this.now()) {
        const a = this.attempt;
        if (a && now - a.start > ATTEMPT_TIMEOUT_MS) this.miss(this.missedCue(a));
    }

    // The turn changed, the player disconnected, or the shot was answered.
    sync() {
        const turnId = this.client.isMyTurn() ? this.client.state.update.turnId : null;
        if (turnId && turnId !== this.aimTurnId) {
            this.aimTurnId = turnId;
            this.aiming = null;
            this.aim = 0;
            this.shownAim = 0;
        } else if (this.aiming && !this.practice && !turnId) {
            this.aiming = null;
        }
        const a = this.attempt;
        if (a && !a.practice && (!this.client.isMyTurn() || this.client.state.update?.turnId !== a.turnId)) {
            this.cancel('Turn changed');
        } else if (a && !a.practice && a.kind !== this.kind()) {
            this.cancel('Club changed');
        }
        if (this.awaitingResult && this.client.state.shot?.status !== 'pending') {
            this.awaitingResult = false;
            this.resumeWatch();
        }
    }

    feed(sample) {
        const a = this.attempt;
        if (!a) return;
        if (!a.practice && (!this.client.isMyTurn() || this.client.state.update?.turnId !== a.turnId)) {
            this.cancel('Turn changed');
            return;
        }
        if (this.angle() !== a.angle) {
            this.cancel('Screen rotated');
            return;
        }
        if (a.lastT !== null && sample.t - a.lastT > a.k.gapMs) {
            this.miss(CUES.gap);
            return;
        }
        a.lastT = sample.t;
        a.tape.push(sample);
        if (a.waiting) {
            a.samples.push(sample);
            const bias = this.now() - a.start >= TAP_SETTLE_MS || sample.t - a.samples[0].t >= TAP_SETTLE_MS
                ? stillBias(a.samples, sample.t, a.k) : null;
            if (!bias) return;
            a.waiting = false;
            a.read = this.reader(a, { ...a.profile, bias });
            this.phase = 'swing';
            this.message = 'Ready · swing once or tap Cancel';
            this.onChange();
            return;
        }
        let result;
        try {
            result = a.read(sample);
        } catch {
            this.miss(CUES.gap);
            return;
        }
        a.result = result;
        if (result.rejected) {
            this.miss(REJECT_CUES[result.reason] ?? CUES.through);
            return;
        }
        if (result.ok) {
            this.strike(result);
            return;
        }
        if (a.scheme === 'pro' && !a.practice) this.showAim(toAimStep(toGame(result.aimDeg)), result.phase !== this.phase);
        if (a.scheme === 'pro' && result.phase !== this.phase) {
            this.phase = result.phase;
            if (this.phase === 'swing') this.message = 'Swing through the ball';
            this.onChange();
        } else if (sample.t - this.lastLive >= 50) {
            this.lastLive = sample.t;
            this.power = result.power;
            this.onChange();
        }
    }

    intentFor(result, a) {
        if (a.scheme === 'pro') {
            return {
                power: result.power,
                accuracy: 0.5,
                directionOffset: clamp(toGame(result.aimDeg + result.directionOffset), MAX_DIRECTION_DEG),
                curve: a.kind === 'putt' ? 0 : toGame(result.curve)
            };
        }
        return {
            power: result.power,
            accuracy: 0.5,
            directionOffset: clamp(this.aim + toGame(result.directionOffset), MAX_DIRECTION_DEG),
            curve: 0
        };
    }

    strike(result) {
        const a = this.attempt;
        const intent = this.intentFor(result, a);
        if (!(intent.power > 0) || !Number.isFinite(intent.directionOffset)) {
            this.miss(CUES.back);
            return;
        }
        this.end();
        this.power = intent.power;
        this.phase = 'idle';
        const summary = shotSummary(intent, a.kind);
        if (a.practice) {
            this.message = `Practice · ${summary}`;
            this.resumeWatch();
        } else if (this.client.state.update?.turnId === a.turnId && this.client.sendShot(this.finish(intent), this.mode(), swingReading(result, a, this.client.state.update.yardsRemaining))) {
            this.message = summary;
            this.awaitingResult = true;
        } else {
            this.message = 'Not sent: your turn ended.';
            this.resumeWatch();
        }
        const grown = Motion.grownPoints(a.saved, result, a.k);
        if (grown) this.onGrown({ scheme: a.scheme, kind: a.kind, source: a.source }, { ...a.saved, points: grown });
        this.record(a, a.practice ? 'practice' : 'hit', { ...result, power: intent.power });
        this.vibrate(30);
        this.onChange();
    }

    miss(cue) {
        if (!this.attempt) return;
        const { result } = this.attempt;
        this.record(this.attempt, `miss-${result?.rejected ? result.reason : Object.keys(CUES).find(key => CUES[key] === cue) ?? 'other'}`, result);
        if (this.attempt.scheme === 'pro') this.showAim(0, true);
        this.end();
        this.power = 0;
        this.phase = 'idle';
        this.message = cue;
        this.resumeWatch();
        this.onChange();
    }

    /** Sends the whole Pro swing, follow-through included, to the server's log */
    record({ scheme, kind, source, tape, profile }, outcome, result) {
        if (scheme !== 'pro') return;
        const read = result && {
            aimDeg: result.aimDeg, face: result.face, speed: result.impactSpeed, back: result.backswing,
            power: result.power, direction: result.directionOffset, curve: result.curve
        };
        this.later(() => this.client.sendTrace(tracePayloads({
            id: this.client.createId(), kind, outcome, profile, read, samples: [...tape, ...this.sensors.samples(source)]
        })), FOLLOW_THROUGH_MS);
    }

    // Stops without sending and without a cue; returns whether anything was armed.
    cancel(reason = 'Cancelled') {
        if (this.aiming) return this.endAim(`Aim kept: ${directionText(this.aim).toLowerCase()}.`);
        if (!this.attempt) return false;
        if (this.attempt.scheme === 'pro') this.showAim(0, true);
        this.end();
        this.power = 0;
        this.phase = 'idle';
        this.message = reason === 'Cancelled' ? 'Swing cancelled.' : `Swing cancelled: ${reason.toLowerCase()}.`;
        this.resumeWatch();
        this.onChange();
        return true;
    }

    end() {
        this.attempt?.pin?.end();
        this.attempt = null;
    }

    pauseWatch() {
        if (this.paused) return;
        this.paused = true;
        try {
            this.watch()?.pause?.();
        } catch {
            // The watch view is optional.
        }
    }

    resumeWatch() {
        if (!this.paused) return;
        this.paused = false;
        try {
            this.watch()?.resume?.();
        } catch {
            // The watch view is optional.
        }
    }
}
