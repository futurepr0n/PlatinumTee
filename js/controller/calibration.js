// calibration.js - Motion calibration matrix: profile storage, step lists and the
// guided routine. Ported from the putt game (futurepr0n/putt, public/calibration.js
// at 642993c) with the DOM split out (see calibrationDialog.js) so it can be tested.
// Every motion player can keep six profiles: Arcade and Pro for putt, iron and driver.
// Nothing here can send a gameplay message.

import Motion from '../motion/Motion.js';
import Pro from '../motion/Pro.js';
import { swingKind } from '../motion/swingKinds.js';

export const SCHEMES = Object.freeze(['arcade', 'pro']);
export const KINDS = Object.freeze(['putt', 'iron', 'driver']);
export const HANDS = Object.freeze(['right', 'left']);
export const KIND_LABELS = Object.freeze({ putt: 'Putting', iron: 'Iron', driver: 'Driver' });
export const SCHEME_LABELS = Object.freeze({ arcade: 'Arcade', pro: 'Pro' });
export const PROFILE_PREFIX = 'platinumtee.motion.v1';
export const SCHEME_KEY = 'platinumtee.motion.scheme';
export const HAND_KEY = 'platinumtee.motion.hand';
export const SOURCE_KEY = 'platinumtee.motion.source';
const DEFAULTS_PREFIX = 'platinumtee.motion.defaults.';
const MOTION_MODES = Object.freeze({ 'motion-arcade': 'arcade', 'motion-pro': 'pro' });

// Stillness gate: 85% of the last 450 ms within the kind's limit, from at least
// eight readings spanning 340 ms.
export const STILL_WINDOW_MS = 450;
const STILL_SHARE = 0.85;
const STILL_MIN_SAMPLES = 8;
const STILL_MIN_SPAN_MS = 340;
const SETTLE_MS = { arcade: 1200, pro: 2100 };
const SETTLE_TIMEOUT_MS = 9000;
const SWING_TIMEOUT_MS = 8000;
const MAX_PEAK_RATIO = 2.5;

const ARCADE_STEPS = Object.freeze({
    putt: ['Gentle putt', 'Normal putt', 'Firm putt'],
    iron: ['Half iron swing', 'Three-quarter iron swing', 'Comfortable full iron swing'],
    driver: ['Half drive', 'Three-quarter drive', 'Comfortable full drive']
});
const NOUNS = Object.freeze({ putt: 'putts', iron: 'iron swings', driver: 'drives' });
// Demo arc per strength; iron and driver swing wider than a putt.
const REACH = Object.freeze({ putt: [14, 24, 36], iron: [35, 55, 80], driver: [45, 70, 95] });
// Which rotation reading follows the phone's long side; sensors.js feeds DeviceMotion as [beta, gamma, alpha],
// and the DeviceOrientation spec makes beta the turn about that side. Orientation angles cannot tell.
const LONG_AXIS = Object.freeze({ devicemotion: 0, 'gyroscope-api': 1 });
const MIN_TWIST_DEG = 12; // Enough to measure the twist axis well
const SOURCE_PATTERN = /^[a-z0-9-]{1,32}$/i;

const isVector = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);

function checkScheme(scheme) {
    if (!SCHEMES.includes(scheme)) throw new RangeError('Unknown motion scheme: ' + scheme);
    return scheme;
}

function checkKind(kind) {
    if (!KINDS.includes(kind)) throw new RangeError('Unknown swing kind: ' + kind);
    return kind;
}

export function normalizeAngle(angle) {
    const value = Number(angle);
    return Number.isFinite(value) ? ((Math.round(value) % 360) + 360) % 360 : 0;
}

export function profileKey({ scheme, kind, source, hand, angle }) {
    checkScheme(scheme);
    checkKind(kind);
    if (typeof source !== 'string' || !SOURCE_PATTERN.test(source)) throw new RangeError('Invalid sensor source');
    if (!HANDS.includes(hand)) throw new RangeError('Invalid hand: ' + hand);
    return [PROFILE_PREFIX, scheme, kind, source, hand, normalizeAngle(angle)].join('.');
}

export function validProfile(profile, scheme) {
    if (!profile || typeof profile !== 'object') return false;
    const fields = ['axis', 'bias', 'twist', 'points'];
    if (scheme === 'pro') fields.push('aim', 'steering');
    return fields.every(field => isVector(profile[field])) &&
        profile.points.every((v, i) => v > (profile.points[i - 1] || 0));
}

// Stored profiles, with a tab-only copy for when storage is missing or fails.
export function createProfileStore({ storage = null } = {}) {
    const memory = new Map();

    function get(key) {
        if (memory.has(key)) return memory.get(key);
        try {
            return storage?.getItem(key) ?? null;
        } catch {
            return null;
        }
    }

    function set(key, value) {
        memory.set(key, value);
        try {
            if (!storage) return 'tab';
            storage.setItem(key, value);
            return storage.getItem(key) === value ? 'device' : 'tab';
        } catch {
            return 'tab';
        }
    }

    function remove(key) {
        memory.set(key, null);
        try {
            storage?.removeItem(key);
        } catch {
            // The tab copy is already cleared.
        }
    }

    function read(ctx) {
        try {
            const profile = JSON.parse(get(profileKey(ctx)) ?? 'null');
            if (ctx.scheme === 'pro' && profile && !(profile.byFace && profile.bySpeed)) return null; // Older ones learned the twist the other way round, or power from the backswing
            if (profile?.kind && profile.kind !== ctx.kind) return null;
            return validProfile(profile, ctx.scheme) ? profile : null;
        } catch {
            return null;
        }
    }

    function save(ctx, profile) {
        if (!validProfile(profile, ctx.scheme)) throw new TypeError('Refusing to save an invalid motion profile');
        return set(profileKey(ctx), JSON.stringify({ ...profile, kind: ctx.kind }));
    }

    function usesDefaults(kind) {
        return get(DEFAULTS_PREFIX + checkKind(kind)) === '1';
    }

    function status(ctx) {
        if (read(ctx)) return 'calibrated';
        return ctx.scheme === 'arcade' && usesDefaults(ctx.kind) ? 'defaults' : 'missing';
    }

    // Twist axis and rate bias describe the grip, not the club: reuse them from
    // another kind with the same scheme, hand, source and screen angle only.
    function shared(ctx) {
        for (const kind of KINDS) {
            if (kind === ctx.kind) continue;
            const profile = read({ ...ctx, kind });
            if (!profile || profile.assisted || profile.straight) continue;
            const found = { twist: profile.twist, bias: profile.bias, fromKind: kind };
            if (ctx.scheme === 'pro') found.steering = profile.steering;
            return found;
        }
        return null;
    }

    return {
        read,
        save,
        status,
        shared,
        usesDefaults,
        useDefaults: kind => set(DEFAULTS_PREFIX + checkKind(kind), '1'),
        reset(ctx) {
            remove(profileKey(ctx));
            if (ctx.scheme === 'arcade') remove(DEFAULTS_PREFIX + ctx.kind);
        },
        list: ctx => SCHEMES.flatMap(scheme => KINDS.map(kind => ({
            scheme, kind, label: `${KIND_LABELS[kind]} · ${SCHEME_LABELS[scheme]}`, status: status({ ...ctx, scheme, kind })
        }))),
        scheme: () => SCHEMES.includes(get(SCHEME_KEY)) ? get(SCHEME_KEY) : 'arcade',
        setScheme: scheme => set(SCHEME_KEY, checkScheme(scheme)),
        hand: () => HANDS.includes(get(HAND_KEY)) ? get(HAND_KEY) : 'right',
        setHand(hand) {
            if (!HANDS.includes(hand)) throw new RangeError('Invalid hand: ' + hand);
            return set(HAND_KEY, hand);
        },
        lastSource: () => SOURCE_PATTERN.test(get(SOURCE_KEY) ?? '') ? get(SOURCE_KEY) : null,
        setLastSource: source => SOURCE_PATTERN.test(source ?? '') ? set(SOURCE_KEY, source) : 'tab'
    };
}

/** Rolling the face left closes it for a right-hander and opens it for a left-hander */
function twistStep(turn, hand) {
    const opens = (turn === 'left') === (hand === 'left');
    const way = turn === 'left' ? 'counterclockwise' : 'clockwise';
    return {
        title: opens ? 'Open the face' : 'Close the face',
        guide: `Hold it like a club, top of the phone toward the ground. Looking down at it, roll it ${way} like a key, pause, then come back square. This ${opens ? 'opens' : 'closes'} the face and sends the ball ${turn}.`,
        turn
    };
}

export function stepsFor(scheme, kind, hand = 'right') {
    checkScheme(scheme);
    checkKind(kind);
    if (scheme === 'arcade') {
        return ARCADE_STEPS[kind].map((title, strength) => ({ title, guide: '', type: 'swing', strength, optional: false }));
    }
    return Pro.promptsFor(kind).map(([title, guide], i) => ({
        title,
        guide,
        type: i < 2 ? 'rehearsal' : i < 4 ? 'twist' : 'swing',
        strength: i < 4 ? null : Math.floor((i - 4) / 3),
        optional: i < 4,
        ...(i === 2 || i === 3 ? twistStep(i === 2 ? 'left' : 'right', hand) : {})
    }));
}

// Rate bias when the phone has been still for the gate window ending at `t`, else null.
export function stillBias(samples, t, kind) {
    const k = swingKind(kind);
    const recent = samples.filter(s => s.t <= t && t - s.t <= STILL_WINDOW_MS);
    if (recent.length < STILL_MIN_SAMPLES || t - recent[0].t < STILL_MIN_SPAN_MS) return null;
    const stable = recent.filter(s => Math.hypot(s.x, s.y, s.z) <= k.stillDegPerSec);
    return stable.length >= recent.length * STILL_SHARE ? Motion.baseline(stable, k) : null;
}

// When a turn hands a motion player a kind without a profile, offer a way on.
export function profilePrompt({ mode, kind, store, ctx }) {
    const scheme = MOTION_MODES[mode];
    if (!scheme || !KINDS.includes(kind)) return null;
    if (store.status({ ...ctx, scheme, kind }) !== 'missing') return null;
    return { scheme, kind, options: scheme === 'arcade' ? ['calibrate', 'defaults', 'swipe'] : ['calibrate', 'swipe'] };
}

const validSample = s => s && [s.t, s.x, s.y, s.z].every(Number.isFinite);

// One guided calibration. Feed it the samples of one pinned sensor source and
// call tick() about every 100 ms. It returns events for the dialog to render;
// the 'done' event carries the fitted profile, which the caller saves.
export function createRoutine({ scheme, kind, hand = 'right', shared = null, previous = null }) {
    checkScheme(scheme);
    const k = swingKind(checkKind(kind));
    if (!HANDS.includes(hand)) throw new RangeError('Invalid hand: ' + hand);
    const steps = stepsFor(scheme, kind, hand);
    const hits = [];
    let phase = 'ready', samples = [], bias = null, learn = null, result = null, startedAt = 0, settleT = null, longAxis = null;

    const current = () => steps[hits.length];
    const posing = () => current()?.type !== 'swing';

    function toReady() {
        phase = 'ready';
        samples = [];
        learn = result = null;
    }

    function failWith(message) {
        toReady();
        return { type: 'fail', message };
    }

    function finish() {
        const base = previous || (shared ? { twist: shared.twist, steering: shared.steering } : null);
        const fitBias = bias || shared?.bias || Motion.defaults.bias;
        const profile = scheme === 'pro' ? Pro.fit(hits, fitBias, base, k) : Motion.fitGrip(hits, fitBias, base, k);
        phase = 'done';
        return { type: 'done', profile: { ...profile, kind, ...(scheme === 'pro' ? { byFace: true, bySpeed: true } : {}) } };
    }

    function prepare(now) {
        phase = 'settling';
        startedAt = now;
        samples = [];
        settleT = null;
        result = null;
    }

    function live() {
        if (posing()) {
            if (result.peak >= (current().type === 'twist' ? MIN_TWIST_DEG : 5)) return 'Good. Pause or come back to center.';
            return current().type === 'twist' ? 'Roll it a little farther.' : 'Swing back a little farther.';
        }
        if (result.peak < k.minBackswingDeg) return 'Swing back a little farther.';
        return result.returning ? 'Keep going through the ball.' : 'Now swing forward.';
    }

    // Each club is held a little differently, so its twist is measured again and has to be a real roll of the phone.
    function twistProblem({ axis }) {
        const { turn } = current();
        if (longAxis !== null) {
            const roll = axis[longAxis];
            if (Math.abs(roll) < 0.5) return 'That was a swing. Keep the club still and roll the phone in your hands.';
            if ((roll < 0) !== (turn === 'left')) return `Other way: roll it ${turn === 'left' ? 'counterclockwise' : 'clockwise'}, looking down with the top of the phone toward the ground.`;
        }
        if (hits[2] && turn === 'right' && Motion.dot(hits[2].axis, axis) > -0.3) return 'Roll it the opposite way from last time.';
        return null;
    }

    return {
        /** How far the phone is rolled right now, in degrees, left positive; null outside a twist */
        turn() {
            if (phase !== 'swing' || current()?.type !== 'twist' || !result?.angle) return null;
            if (longAxis !== null) return -result.angle[longAxis];
            return Math.hypot(...result.angle) * (current().turn === 'left' ? 1 : -1);
        },
        steps: () => steps,
        step: current,
        hits: () => hits,
        phase: () => phase,
        progress: () => ({ done: hits.length, total: steps.length }),
        canSkip: () => phase !== 'done' && phase !== 'closed' &&
            (scheme === 'pro' ? hits.length < 4 : (phase === 'ready' || phase === 'settling') && hits.length > 0),

        begin(now = 0, source = null) {
            if (phase !== 'ready') return null;
            longAxis = LONG_AXIS[source] ?? null;
            prepare(now);
            return { type: 'settling', message: hits.length ? 'Return to center and hold still' : 'Hold still at the ball' };
        },

        feed(sample, now = sample?.t) {
            if (phase !== 'settling' && phase !== 'swing') return null;
            if (!validSample(sample)) return null;
            const last = samples[samples.length - 1];
            samples.push(sample);
            if (last && sample.t - last.t > k.gapMs) return failWith('Motion readings paused. Try again.');
            if (phase === 'settling') {
                settleT ??= sample.t;
                if (sample.t - settleT < SETTLE_MS[scheme]) return null;
                const still = stillBias(samples, sample.t, k);
                if (!still) return { type: 'hold', message: 'Hold still for half a second' };
                bias = still;
                learn = posing() ? Motion.learnPose(bias, k, current().type === 'twist' ? MIN_TWIST_DEG : 5) : Motion.learnSwing(bias, k, scheme);
                samples = [sample];
                phase = 'swing';
                startedAt = now;
                try {
                    result = learn(sample);
                } catch (error) {
                    return failWith(error.message);
                }
                const step = current();
                const message = step.type === 'twist' ? `${step.title} now` :
                    step.type === 'rehearsal' ? 'Swing back now' : 'Swing now';
                return { type: 'go', message };
            }
            try {
                result = learn(sample);
            } catch (error) {
                return failWith(error instanceof TypeError ? 'Motion readings paused. Try again.' : error.message);
            }
            if (result.peak > k.backswingDeg * MAX_PEAK_RATIO) return failWith('Try a smaller movement.');
            if (!result.through) return samples.length % 4 === 0 ? { type: 'progress', message: live() } : null;
            const problem = current().type === 'twist' ? twistProblem(result) : null;
            if (problem) {
                prepare(now);
                return { type: 'again', message: problem };
            }
            hits.push(result);
            if (hits.length === steps.length) return finish();
            prepare(now);
            return { type: 'hit', message: 'Got it. Return to center and hold still.' };
        },

        tick(now) {
            if (phase === 'settling' && now - startedAt > SETTLE_TIMEOUT_MS) {
                return failWith('Rest your hands briefly before swinging.');
            }
            if (phase === 'swing' && now - startedAt > SWING_TIMEOUT_MS) {
                if (posing()) return failWith('Try the movement shown, or skip to swings.');
                return failWith(result?.peak >= k.minBackswingDeg ? 'Swing past the starting point in one smooth motion.' :
                    'Swing back a little farther, then through.');
            }
            return null;
        },

        skip() {
            if (scheme === 'pro') {
                if (hits.length >= 4 || phase === 'done' || phase === 'closed') return null;
                while (hits.length < 2) hits.push(null);
                if (hits.length === 3) { // The first twist is already measured, and one is enough
                    hits.push(null);
                    toReady();
                    return { type: 'skipped', message: `Ready for ${NOUNS[kind]}.` };
                }
                // Another club's twist is better than none
                const twist = isVector(shared?.steering) ? shared.steering : null;
                hits.push(twist && { axis: twist }, twist && { axis: twist.map(v => -v) });
                toReady();
                return { type: 'skipped', message: `Warm-up skipped. Ready for ${NOUNS[kind]}.` };
            }
            if ((phase !== 'ready' && phase !== 'settling') || !hits.length) return null;
            return finish();
        },

        // Fails the current step (sensor stopped, focus lost) but keeps earlier steps.
        interrupt(message) {
            if (phase !== 'settling' && phase !== 'swing') return null;
            return failWith(message);
        },

        // Abandons the routine; the caller saves nothing, so any old profile stays.
        close() {
            phase = 'closed';
            samples = [];
            learn = result = null;
        },

        demo() {
            const step = current() || steps[steps.length - 1];
            const strength = step.strength ?? 1;
            return {
                kind,
                step: step.type === 'twist' ? 'turn' : step.type === 'rehearsal' ? 'back' : 'swing',
                side: hand,
                ...(step.turn ? { turn: step.turn } : {}),
                reach: REACH[kind][strength] + 'deg',
                phase
            };
        },

        guide() {
            const step = current();
            if (!step) return '';
            if (step.type === 'twist') return step.guide;
            const side = hand;
            const other = side === 'left' ? 'right' : 'left';
            if (step.type === 'rehearsal') return `Swing the phone back to your ${side}, pause, then bring it back to the ball.`;
            const verb = kind === 'putt' ? 'Rock back' : 'Swing back';
            return `${verb} to your ${side}, then through the ball toward your ${other}.` +
                (kind === 'putt' ? '' : ' Keep it compact; never swing at full force.');
        }
    };
}
