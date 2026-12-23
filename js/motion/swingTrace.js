// swingTrace.js - A whole swing as the phone's sensors saw it, packed into messages for the server's log
// so that Motion Pro can be tuned from real swings. Holds no name, room or player.
import { isValidId } from '../net/shotRequest.js';

const KEPT_MS = 3500;
const MAX_ROWS = 420;
const ROWS_PER_PART = 60; // Keeps a message under the 4 KB limit
const MAX_PARTS = MAX_ROWS / ROWS_PER_PART;
const COLUMNS = 7; // 0.1 ms since the first row; deg/s * 10 for x, y, z; m/s² * 100 with gravity for x, y, z
const KINDS = ['putt', 'iron', 'driver'];
const OUTCOME = /^[a-z0-9-]{1,32}$/;
const PROFILE_FIELDS = ['bias', 'axis', 'aim', 'steering', 'points'];
const READ_FIELDS = ['aimDeg', 'face', 'speed', 'back', 'power', 'direction', 'curve'];

const round = (value, digits) => Number(value.toFixed(digits));
const isInt = value => Number.isInteger(value) && Math.abs(value) < 1e6;

/** Samples {t, x, y, z, accG?} in any order, with repeats, to whole-number rows */
export function toRows(samples) {
    const byTime = [...new Map(samples.map(sample => [sample.t, sample])).values()].sort((a, b) => a.t - b.t);
    const end = byTime.at(-1)?.t;
    const kept = byTime.filter(sample => end - sample.t <= KEPT_MS).slice(-MAX_ROWS);
    return kept.map(({ t, x, y, z, accG }) => [
        Math.round((t - kept[0].t) * 10),
        ...[x, y, z].map(value => Math.round(value * 10)),
        ...(accG ?? [0, 0, 0]).map(value => Math.round(value * 100))
    ]);
}

/**
 * @param {Object} swing - {id, kind, outcome, samples, profile?, read?}
 * @returns {Object[]} Payloads for swing:trace, in order; empty without samples
 */
export function tracePayloads({ id, kind, outcome, samples, profile = null, read = null }) {
    const rows = toRows(samples);
    const parts = Math.ceil(rows.length / ROWS_PER_PART);
    return Array.from({ length: parts }, (_, i) => ({
        id, part: i + 1, parts, kind, outcome,
        ...(i ? {} : cleanDetails({ profile, read })),
        rows: rows.slice(i * ROWS_PER_PART, (i + 1) * ROWS_PER_PART)
    }));
}

function cleanDetails({ profile, read }) {
    const details = {};
    if (profile && typeof profile === 'object') {
        const fields = PROFILE_FIELDS.filter(key => Array.isArray(profile[key]) && profile[key].length === 3 && profile[key].every(Number.isFinite));
        details.profile = {
            ...Object.fromEntries(fields.map(key => [key, profile[key].map(value => round(value, 4))])),
            tuned: profile.tuned === true, straight: profile.straight === true
        };
    }
    if (read && typeof read === 'object') {
        details.read = Object.fromEntries(READ_FIELDS.filter(key => Number.isFinite(read[key])).map(key => [key, round(read[key], 3)]));
    }
    return details;
}

/** @returns {string|null} One log line for a part, rebuilt from checked numbers only; null when malformed */
export function describeTrace(payload) {
    if (!payload || typeof payload !== 'object') return null;
    const { id, part, parts, kind, outcome, rows } = payload;
    if (!isValidId(id) || !KINDS.includes(kind) || typeof outcome !== 'string' || !OUTCOME.test(outcome)) return null;
    if (![part, parts].every(Number.isInteger) || part < 1 || parts > MAX_PARTS || part > parts) return null;
    if (!Array.isArray(rows) || !rows.length || rows.length > ROWS_PER_PART) return null;
    if (!rows.every(row => Array.isArray(row) && row.length === COLUMNS && row.every(isInt))) return null;
    return `Trace ${JSON.stringify({ id, part, parts, kind, outcome, ...cleanDetails(payload), rows })}`;
}
