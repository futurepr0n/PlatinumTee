import test from 'node:test';
import assert from 'node:assert/strict';
import { createRing, createAttempt, summarize, mount, LABELS, RING_SIZE } from '../../js/motion/motionTest.js';

test('ring keeps the newest 24 attempts', () => {
    const ring = createRing();
    for (let i = 0; i < 30; i++) ring.push(i);
    assert.equal(ring.length, RING_SIZE);
    assert.equal(ring.list()[0], 6);
    assert.equal(ring.pop(), 29);
});

test('labels cover the three swing kinds and the negative actions', () => {
    assert.deepEqual(LABELS, ['putt', 'iron', 'driver', 'pickup', 'shake', 'abort']);
    assert.throws(() => createAttempt('wave', 0), RangeError);
});

test('attempts store elapsed time, keep missing fields as null and hold no identifiers', () => {
    const a = createAttempt('iron', 90);
    a.addRaw({ t: 5000, rate: [1, 2, 3], acc: [0.1, 0, 0], accG: [0.1, 0, 9.8] });
    a.addRaw({ t: 5016, rate: null, acc: [0.2, 0, 0], accG: null });
    a.addRaw({ t: NaN, rate: [1, 1, 1] });
    a.addDerived('gyroscope-api', { t: 5008, x: 4, y: 5, z: 6 });
    a.addDerived('devicemotion', { t: 5008, x: 4, y: 5, z: 6 });
    const out = a.finish(90);
    assert.equal(out.rows.length, 2);
    assert.deepEqual(out.rows[0], { t: 0, rate: [1, 2, 3], acc: [0.1, 0, 0], accG: [0.1, 0, 9.8] });
    assert.deepEqual(out.rows[1], { t: 16, rate: null, acc: [0.2, 0, 0], accG: null });
    assert.deepEqual(out.derived, { 'gyroscope-api': [{ t: 8, rate: [4, 5, 6] }] });
    assert.equal(out.screenAngle, 90);
    assert.equal(out.stats.missingRate, 1);
    assert(!/room|token|name|player/i.test(JSON.stringify(out)));
});

test('summary reports interval, gaps and near-clip rates', () => {
    const rows = [0, 16, 33, 120, 136].map((t, i) => ({ t, rate: [i === 4 ? -1850 : 10, 0, 0] }));
    const s = summarize(rows);
    assert.equal(s.samples, 5);
    assert.equal(s.gaps, 1);
    assert.equal(s.maxGapMs, 87);
    assert.equal(s.medianIntervalMs, 17);
    assert.equal(s.nearClip, true);
    assert.equal(summarize(rows.slice(0, 4)).nearClip, false);
});

test('page records, discards and exports without any network access', async () => {
    const elements = {};
    const el = () => ({ disabled: false, hidden: false, textContent: '', value: '', replaceChildren(...c) { this.children = c; } });
    const doc = {
        getElementById: id => (elements[id] ||= el()),
        createElement: tag => ({ tag, click() { doc.clicked = this; } })
    };
    const listeners = new Map();
    let network = 0, clock = 0;
    const win = {
        isSecureContext: true, DeviceMotionEvent: function () {},
        performance: { now: () => clock },
        screen: { orientation: { angle: 0 } },
        fetch: () => { network++; }, WebSocket: function () { network++; },
        addEventListener: (type, fn) => listeners.set(type, fn),
        removeEventListener: type => listeners.delete(type),
        setTimeout: () => 1, clearTimeout() {}
    };
    mount(doc, win);
    assert.equal(elements['mt-label'].children.length, LABELS.length);
    elements['mt-enable'].onclick();
    await new Promise(resolve => setImmediate(resolve));
    const motion = i => {
        clock += 16;
        listeners.get('devicemotion')({ timeStamp: clock, rotationRate: { beta: i, gamma: 0, alpha: 0 }, acceleration: { x: 0, y: 0, z: i / 10 } });
    };
    for (let i = 0; i < 3; i++) motion(i);
    await new Promise(resolve => setImmediate(resolve));
    assert.match(elements['mt-status'].textContent, /Ready/);
    elements['mt-label'].value = 'driver';
    elements['mt-record'].onclick();
    for (let i = 0; i < 10; i++) motion(i);
    elements['mt-stop'].onclick();
    assert.equal(elements['mt-count'].textContent, '1 / 24');
    assert.match(elements['mt-stats'].textContent, /^driver: 10 samples/);
    elements['mt-discard'].onclick();
    assert.equal(elements['mt-count'].textContent, '0 / 24');
    assert.equal(elements['mt-export'].disabled, true);
    assert.equal(network, 0);
});
