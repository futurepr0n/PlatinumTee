import test from 'node:test';
import assert from 'node:assert/strict';
import { SpinBall, biteAt, biteText } from '../../js/ui/SpinBall.js';
import { SpinPicker } from '../../js/controller/SpinPicker.js';

function fakeElement() {
    return { style: {}, on: {}, attributes: {}, append() {}, blur() {}, setAttribute(name, value) { this.attributes[name] = value; },
        addEventListener(type, fn) { this.on[type] = fn; }, getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }) };
}
const makeBall = (changes = []) => new SpinBall(fakeElement(), { onChange: bite => changes.push(bite), doc: { createElement: fakeElement } });

test('the middle is a normal shot, the top rolls and the bottom bites', () => {
    assert.equal(biteAt(0), 0);
    assert.equal(biteAt(0.09), 0);
    assert.equal(biteAt(-1), -1);
    assert.equal(biteAt(1), 1);
    assert.deepEqual([0, -0.5, 1].map(biteText), ['Normal', 'Roll 50%', 'Bite 100%']);
});

test('the mark is dragged around the ball, stays on it, and goes back to the middle', () => {
    const changes = [], ball = makeBall(changes);
    ball.ball.on.pointerdown({ button: 0, pointerId: 1, clientX: 50, clientY: 95, preventDefault() {} });
    assert.equal(ball.bite, 1);
    ball.ball.on.pointermove({ pointerId: 1, clientX: 50, clientY: -400 });
    assert.equal(ball.bite, -1);
    assert.equal(ball.mark.style.top, '10%');
    ball.ball.on.pointermove({ pointerId: 1, clientX: 90, clientY: 50 });
    assert.equal(ball.bite, 0, 'only the height counts');
    ball.ball.on.pointerup();
    ball.ball.on.pointermove({ pointerId: 1, clientX: 50, clientY: 95 });
    assert.equal(ball.bite, 0, 'let go');
    ball.place(0, 1);
    ball.centre.on.click();
    assert.equal(ball.mark.style.top, '50%');
    assert.deepEqual(changes, [1, -1, 0, 1, 0]);
});

test('a phone shot carries the choice, and the next turn starts centred', () => {
    const client = { isMyTurn: () => true }, ball = makeBall(), root = {};
    const picker = new SpinPicker({ root, client, ball });
    picker.render({ update: { turnId: 't1' } });
    ball.place(0, 1);
    assert.deepEqual(picker.apply({ power: 0.5 }), { power: 0.5, bite: 1 });
    picker.render({ update: null });
    picker.render({ update: { turnId: 't1' } });
    assert.equal(picker.apply({}).bite, 1, 'kept when the same turn resumes');
    picker.render({ update: { turnId: 't2' } });
    assert.equal(picker.apply({}).bite, 0);
});
