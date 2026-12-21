// Hold-ownership behaviour from putt's controller tests (futurepr0n/putt at 642993c),
// exercised directly against hold.js with fake DOM targets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHold } from '../../js/motion/hold.js';

function target() {
    const listeners = {};
    return {
        captured: null,
        addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
        fire(type, e) { (listeners[type] || []).forEach(fn => fn(e)); },
        setPointerCapture(id) { this.captured = id; },
        releasePointerCapture() { this.captured = null; },
        hasPointerCapture(id) { return this.captured === id; }
    };
}

function setup(pointer = true) {
    const window = pointer ? { PointerEvent() {} } : {};
    const document = target();
    const button = target();
    const other = target();
    const log = { starts: 0, ends: 0, cancels: [], reports: [] };
    const hold = createHold(reason => log.cancels.push(reason), r => log.reports.push(r), { window, document });
    hold.bind(button, () => { log.starts++; }, () => { log.ends++; });
    hold.bind(other, () => { log.starts++; }, () => { log.ends++; });
    function touch(type, id = 1, el = button) {
        const name = pointer ? 'pointer' + type : 'touch' + ({ down: 'start', up: 'end', cancel: 'cancel' })[type];
        const e = { button: 0, pointerId: id, changedTouches: [{ identifier: id }], cancelable: true,
            preventDefault() {}, stopImmediatePropagation() { this.stopped = true; } };
        document.fire(name, e);
        if (!e.stopped) el.fire(name, e);
        return e;
    }
    return { hold, button, other, log, touch, document };
}

for (const pointer of [true, false]) {
    for (const type of ['up', 'cancel']) {
        test((pointer ? 'pointer' : 'touch') + ' ignores secondary ' + type, () => {
            const { hold, button, other, log, touch } = setup(pointer);
            touch('down');
            assert.equal(hold.active(), button);
            touch('down', 2);
            touch(type, 2);
            touch('down', 3, other);
            touch('up', 3, other);
            assert.equal(hold.active(), button);
            assert.equal(log.starts, 1);
            touch('up');
            assert.equal(log.ends, 1);
            assert.deepEqual(log.cancels, []);
            assert.equal(hold.active(), undefined);
        });
    }
}

test('owner cancellation aborts instead of ending', () => {
    const { log, touch } = setup();
    touch('down');
    touch('cancel');
    assert.equal(log.ends, 0);
    assert.deepEqual(log.cancels, ['Touch interrupted']);
});

test('lost pointer capture aborts the owner', () => {
    const { button, log, touch } = setup();
    touch('down');
    button.fire('lostpointercapture', { pointerId: 1 });
    assert.deepEqual(log.cancels, ['Touch capture lost']);
});

test('released owner cannot trigger another hold from a secondary contact', () => {
    const { log, touch } = setup();
    touch('down');
    touch('down', 2);
    touch('up');
    touch('up', 2);
    assert.equal(log.starts, 1);
    assert.equal(log.ends, 1);
});

test('start returning false leaves no owner', () => {
    const window = { PointerEvent() {} };
    const document = target();
    const button = target();
    const hold = createHold(() => {}, () => {}, { window, document });
    hold.bind(button, () => false, () => assert.fail('end must not run'));
    button.fire('pointerdown', { button: 0, pointerId: 1, cancelable: false });
    assert.equal(hold.active(), undefined);
    assert.equal(button.captured, null);
});

test('non-primary mouse buttons are ignored', () => {
    const { hold, button } = setup();
    button.fire('pointerdown', { button: 2, pointerId: 1, cancelable: false });
    assert.equal(hold.active(), undefined);
});

test('clicks are swallowed while a hold is active', () => {
    const { document, touch } = setup();
    touch('down');
    const click = { detail: 1, prevented: false, preventDefault() { this.prevented = true; }, stopImmediatePropagation() {} };
    document.fire('click', click);
    assert.equal(click.prevented, true);
});
