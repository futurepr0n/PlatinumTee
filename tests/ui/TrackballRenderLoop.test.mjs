import test from 'node:test';
import assert from 'node:assert/strict';

const frames = new Map();
let nextId = 1;
globalThis.requestAnimationFrame = (fn) => { const id = nextId++; frames.set(id, fn); return id; };

const { TrackballPad, rollPoints } = await import('../../js/ui/TrackballPad.js');

function fakeElement() {
    const classes = new Set();
    return {
        listeners: {}, dataset: {}, clientWidth: 100, textContent: '',
        classList: { add: name => classes.add(name), toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)), contains: name => classes.has(name) },
        addEventListener(type, fn) { this.listeners[type] = fn; },
        setAttribute() {}, setPointerCapture() {},
        getBoundingClientRect: () => ({ left: 0, top: 0, right: 300, bottom: 300 })
    };
}

function createPad(options = {}) {
    frames.clear();
    const parts = { '.tb-dial': fakeElement(), '.tb-readout': fakeElement(), '.tb-charge': fakeElement(), '.tb-ball': fakeElement() };
    const zones = ['1', '2', '3', 'A', 'B', 'C'].map(zone => Object.assign(fakeElement(), { dataset: { zone } }));
    const root = Object.assign(fakeElement(), {
        querySelector: selector => parts[selector],
        querySelectorAll: selector => (selector === '.tb-zone' ? zones : [])
    });
    const shots = [];
    const pad = new TrackballPad(root, { onShot: intent => shots.push(intent), ...options });
    const send = (type, x, y, timeStamp, pointerId = 1) => root.listeners[type]({ pointerId, clientX: x, clientY: y, timeStamp, preventDefault() {} });
    const lit = () => zones.filter(zone => zone.classList.contains('lit')).map(zone => zone.dataset.zone).join('');
    return { pad, send, shots, lit, readout: parts['.tb-readout'] };
}

test('a swing lights its zones, names the path and sends one shot', () => {
    const { send, shots, lit, readout } = createPad();
    send('pointerdown', 150, 150, 0);
    send('pointermove', 100, 200, 80);
    assert.equal(lit(), 'A');
    send('pointerdown', 10, 10, 90, 2); // A second finger is ignored
    send('pointermove', 200, 100, 160);
    assert.equal(lit(), '3A');
    assert.match(readout.textContent, /^A3 · Straight right · Power \d+%$/);
    send('pointerup', 200, 100, 170);
    assert.equal(shots.length, 1);
    assert.equal(shots[0].curve, 0);
    assert.ok(shots[0].directionOffset > 5);
});

test('no swing starts out of turn, and a tap sends nothing', () => {
    const locked = createPad({ canStart: () => false });
    locked.send('pointerdown', 150, 150, 0);
    locked.send('pointermove', 150, 20, 80);
    locked.send('pointerup', 150, 20, 90);
    assert.equal(locked.shots.length, 0);

    const tapped = createPad();
    tapped.send('pointerdown', 150, 150, 0);
    tapped.send('pointerup', 151, 150, 60);
    assert.equal(tapped.shots.length, 0);
    assert.equal(tapped.lit(), '');
});

test('the ball animates only while it is rolling', () => {
    const { send } = createPad();
    assert.equal(frames.size, 0);
    send('pointerdown', 150, 150, 0);
    send('pointermove', 150, 190, 20);
    send('pointermove', 150, 200, 30);
    assert.equal(frames.size, 1);
    let count = 0;
    while (frames.size && count++ < 500) {
        const [id, fn] = frames.entries().next().value;
        frames.delete(id);
        fn();
    }
    assert.ok(count > 5 && count < 500);
});

test('the near side of the ball rolls with the finger', () => {
    const [[x, y, z]] = rollPoints([[0, 0, 1]], 0.2, 0.1);
    assert.ok(x > 0.19 && y > 0.09 && z < 1);
    assert.ok(Math.abs(Math.hypot(x, y, z) - 1) < 1e-9);
});

test('a forward nudge before the pull back does not cut the swing short', async () => {
    const { send, shots } = createPad({ autoFinish: true });
    send('pointerdown', 150, 150, 0);
    send('pointermove', 150, 115, 30); // Reads as a tiny forward swing
    send('pointermove', 150, 260, 120);
    await new Promise(resolve => setTimeout(resolve, 230)); // Slow at the top of the back swing
    send('pointermove', 150, 150, 400);
    send('pointerup', 150, 100, 430);
    assert.equal(shots.length, 1);
});
