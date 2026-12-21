// motionTest.js - Standalone swing recorder for motion-test.html.
// Captures labelled attempts into a 24-attempt ring held in this tab only and
// exports them as JSON on request. Nothing is sent over the network, and no
// room, name, token or absolute timestamp is recorded.

import { createSensors } from './sensors.js';

export const RING_SIZE = 24;
export const LABELS = ['putt', 'iron', 'driver', 'pickup', 'shake', 'abort'];
export const GAP_MS = 50;
// Phone gyroscopes commonly clip near 2000 deg/s; warn within 10% of that.
export const NEAR_CLIP_DEG_PER_S = 1800;

const round = (v, places = 3) => v === null ? null : Math.round(v * 10 ** places) / 10 ** places;
const roundAll = a => a ? a.map(v => round(v)) : null;

export function createRing(limit = RING_SIZE) {
    const items = [];
    return {
        push(item) {
            items.push(item);
            while (items.length > limit) items.shift();
            return items.length;
        },
        pop: () => items.pop(),
        clear() { items.length = 0; },
        list: () => [...items],
        get length() { return items.length; }
    };
}

// Builds one attempt from raw rows {t, rate, acc, accG} and derived rate samples.
export function createAttempt(label, screenAngle) {
    if (!LABELS.includes(label)) throw new RangeError('Unknown label: ' + label);
    let origin = null;
    const rows = [];
    const derived = {};
    const elapsed = t => {
        origin ??= t;
        return Math.round((t - origin) * 10) / 10;
    };
    return {
        addRaw({ t, rate = null, acc = null, accG = null }) {
            if (!Number.isFinite(t)) return;
            rows.push({ t: elapsed(t), rate: roundAll(rate), acc: roundAll(acc), accG: roundAll(accG) });
        },
        addDerived(source, s) {
            if (source === 'devicemotion' || ![s.t, s.x, s.y, s.z].every(Number.isFinite)) return;
            (derived[source] ||= []).push({ t: elapsed(s.t), rate: roundAll([s.x, s.y, s.z]) });
        },
        finish(screenAngleEnd = screenAngle) {
            return {
                version: 1, label,
                screenAngle: Number.isFinite(screenAngle) ? screenAngle : null,
                screenAngleEnd: Number.isFinite(screenAngleEnd) ? screenAngleEnd : null,
                units: { t: 'ms since first sample', rate: 'deg/s [beta, gamma, alpha]', acc: 'm/s^2', accG: 'm/s^2' },
                rows, derived, stats: summarize(rows.length ? rows : Object.values(derived)[0] || [])
            };
        }
    };
}

// Sample interval, gaps and near-clip readings for one attempt's rows.
export function summarize(rows) {
    const intervals = rows.slice(1).map((r, i) => r.t - rows[i].t).filter(Number.isFinite);
    const sorted = [...intervals].sort((a, b) => a - b);
    const peak = rows.reduce((max, r) => Math.max(max, ...(r.rate || []).map(Math.abs)), 0);
    return {
        samples: rows.length,
        durationMs: rows.length ? rows[rows.length - 1].t - rows[0].t : 0,
        medianIntervalMs: sorted.length ? sorted[Math.floor(sorted.length / 2)] : null,
        maxGapMs: sorted.length ? sorted[sorted.length - 1] : null,
        gaps: intervals.filter(dt => dt > GAP_MS).length,
        peakRate: round(peak, 1),
        nearClip: peak >= NEAR_CLIP_DEG_PER_S,
        missingRate: rows.filter(r => !r.rate).length
    };
}

function screenAngle(win) {
    const angle = win.screen?.orientation?.angle ?? win.orientation;
    return Number.isFinite(angle) ? angle : null;
}

export function mount(doc = document, win = window) {
    const $ = id => doc.getElementById(id);
    const sensors = createSensors({ env: win });
    const ring = createRing();
    let current = null, last = null;

    function render(message) {
        if (message) $('mt-status').textContent = message;
        $('mt-count').textContent = ring.length + ' / ' + RING_SIZE;
        $('mt-record').disabled = !sensors.active() || !!current;
        $('mt-stop').disabled = !current;
        $('mt-discard').disabled = !current && !ring.length;
        $('mt-export').disabled = !ring.length;
        const s = last?.stats;
        $('mt-stats').textContent = s
            ? `${last.label}: ${s.samples} samples · ${s.medianIntervalMs ?? '-'} ms interval · ` +
              `${s.gaps} gaps over ${GAP_MS} ms (max ${s.maxGapMs ?? '-'} ms) · peak ${s.peakRate}°/s`
            : '';
        $('mt-clip').hidden = !s?.nearClip;
    }

    $('mt-label').replaceChildren(...LABELS.map(label => Object.assign(doc.createElement('option'), { value: label, textContent: label })));

    $('mt-enable').onclick = () => {
        render('Requesting motion access…');
        sensors.start(
            (source, sample) => current?.addDerived(source, sample),
            {
                raw: row => current?.addRaw(row),
                onEnd: reason => { current = null; render('Sensors stopped: ' + reason + '. Tap Enable to retry.'); }
            }
        ).then(result => render(result.ok
            ? 'Ready · ' + (result.source || 'acceleration only')
            : 'Motion unavailable: ' + result.reason));
    };
    $('mt-record').onclick = () => {
        current = createAttempt($('mt-label').value, screenAngle(win));
        render('Recording ' + $('mt-label').value + '…');
    };
    $('mt-stop').onclick = () => {
        last = current.finish(screenAngle(win));
        current = null;
        ring.push(last);
        render('Saved ' + last.label);
    };
    $('mt-discard').onclick = () => {
        if (current) current = null;
        else ring.pop();
        last = ring.list().at(-1) || null;
        render('Discarded');
    };
    $('mt-export').onclick = () => {
        const blob = new Blob([JSON.stringify({ version: 1, attempts: ring.list() })], { type: 'application/json' });
        const link = Object.assign(doc.createElement('a'), { href: URL.createObjectURL(blob), download: 'platinumtee-motion.json' });
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    };
    render(win.isSecureContext ? 'Tap Enable motion to begin.' : 'Open this page over HTTPS to use motion.');
}
