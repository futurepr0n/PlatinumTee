import { INPUT_MODE_IDS } from './protocol.js';

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const SWING_KINDS = ['putt', 'iron', 'driver'];
const OPTIONAL_INTENT_FIELDS = ['directionOffset', 'accuracy', 'curve', 'spin', 'bite', 'launchModifier'];

export function isValidId(value) {
    return typeof value === 'string' && ID_PATTERN.test(value);
}

function validateIntent(intent) {
    if (!intent || typeof intent !== 'object' || Array.isArray(intent)) return null;

    const { power } = intent;
    if (typeof power !== 'number' || !Number.isFinite(power) || power <= 0 || power > 1) return null;

    const clean = { power };
    for (const field of OPTIONAL_INTENT_FIELDS) {
        if (intent[field] === undefined) continue;
        if (typeof intent[field] !== 'number' || !Number.isFinite(intent[field])) return null;
        clean[field] = intent[field];
    }
    return clean;
}

/**
 * One log line for a motion swing's sensor readings; no player or room details
 * @returns {string|null} null when the readings are missing or malformed
 */
export function describeSwing(swing, { mode, intent }) {
    if (!swing || typeof swing !== 'object' || !SWING_KINDS.includes(swing.kind)) return null;
    const { back, speed, raw, points, toGo } = swing;
    if (![back, speed, raw].every(Number.isFinite)) return null;
    const usable = Array.isArray(points) && points.length === 3 && points.every(Number.isFinite);
    return `Swing ${mode} ${swing.kind}: back ${back.toFixed(0)} deg, speed ${speed.toFixed(0)} deg/s, raw ${raw.toFixed(2)}, `
        + `anchors ${usable ? points.map(v => v.toFixed(2)).join('/') : 'default'}, power ${Math.round(intent.power * 100)}%`
        + (Number.isFinite(toGo) ? `, ${toGo.toFixed(0)} yds to go` : '');
}

export function validateShotRequest(payload) {
    const turnId = isValidId(payload?.turnId) ? payload.turnId : null;
    const shotId = isValidId(payload?.shotId) ? payload.shotId : null;
    if (!turnId || !shotId) return { ok: false, reason: 'INVALID_SHOT', turnId, shotId };

    const mode = INPUT_MODE_IDS.includes(payload.mode) ? payload.mode : null;
    const intent = validateIntent(payload.intent);
    if (!mode || !intent) return { ok: false, reason: 'INVALID_SHOT', turnId, shotId };

    return { ok: true, request: { turnId, shotId, mode, intent } };
}
