import { INPUT_MODE_IDS } from './protocol.js';

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const OPTIONAL_INTENT_FIELDS = ['directionOffset', 'accuracy', 'curve', 'spin', 'launchModifier'];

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

export function validateShotRequest(payload) {
    const turnId = isValidId(payload?.turnId) ? payload.turnId : null;
    const shotId = isValidId(payload?.shotId) ? payload.shotId : null;
    if (!turnId || !shotId) return { ok: false, reason: 'INVALID_SHOT', turnId, shotId };

    const mode = INPUT_MODE_IDS.includes(payload.mode) ? payload.mode : null;
    const intent = validateIntent(payload.intent);
    if (!mode || !intent) return { ok: false, reason: 'INVALID_SHOT', turnId, shotId };

    return { ok: true, request: { turnId, shotId, mode, intent } };
}
