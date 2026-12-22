import test from 'node:test';
import assert from 'node:assert/strict';
import { AimPicker } from '../../js/controller/AimPicker.js';
import { aimText } from '../../js/ui/aimButtons.js';

function setup({ kind = 'driver' } = {}) {
    const listeners = () => ({ on: {}, textContent: '', disabled: false, addEventListener(type, fn) { this.on[type] = fn; } });
    const root = { hidden: true, children: [listeners(), listeners(), listeners()] };
    const sent = [];
    const client = { mine: true, state: { update: { turnId: 't1', swingKind: kind }, shot: null }, isMyTurn() { return this.mine; }, sendAim: aim => sent.push(aim) > 0 };
    const lock = { on: false };
    const picker = new AimPicker({ root, client, locked: () => lock.on });
    picker.render(client.state, true);
    return { picker, client, sent, root, lock };
}

test('the arrows turn the line, preview it, and the shot carries it', () => {
    const { picker, sent, root } = setup();
    const [left, reading, right] = root.children;
    right.on.click({ detail: 0 });
    left.on.click({ detail: 0 });
    left.on.click({ detail: 0 });
    picker.render(picker.client.state, true);
    assert.deepEqual(sent, [1, 0, -1]);
    assert.equal(reading.textContent, 'Aim: 1° left');
    assert.deepEqual(picker.apply({ power: 0.5, directionOffset: 4, accuracy: 0.5 }), { power: 0.5, directionOffset: 3, accuracy: 0.5 });
    assert.equal(picker.apply({ power: 1, directionOffset: -90 }).directionOffset, -45);
    reading.on.click();
    assert.equal(picker.aim, 0);
});

test('holding an arrow keeps turning until it is let go', async () => {
    const { picker, root } = setup();
    root.children[2].on.pointerdown({ button: 0 });
    await new Promise(resolve => setTimeout(resolve, 560));
    root.children[2].on.pointerup();
    const held = picker.aim;
    assert.ok(held >= 3, `${held}`);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(picker.aim, held);
});

test('putts aim in half degrees, and each turn starts straight', () => {
    const { picker, client } = setup({ kind: 'putt' });
    picker.step(1);
    assert.equal(picker.aim, 0.5);
    client.state = { ...client.state, update: { turnId: 't2', swingKind: 'putt' } };
    picker.render(client.state, true);
    assert.equal(picker.aim, 0);
});

test('aim is fixed during a swing and hidden off turn, and a refused shot shows the line again', () => {
    const { picker, client, sent, root, lock } = setup();
    picker.step(1);
    lock.on = true;
    assert.equal(picker.step(1), false);
    lock.on = false;
    client.state = { ...client.state, shot: { status: 'rejected', shotId: 's1' } };
    picker.render(client.state, true);
    picker.render(client.state, true);
    assert.deepEqual(sent, [1, 1]);
    client.mine = false;
    picker.render(client.state, true);
    assert.equal(root.hidden, true);
});

test('the aim survives a dropped connection that resumes the same turn', () => {
    const { picker, client } = setup();
    picker.step(1);
    const state = client.state;
    picker.render({ update: null, shot: null }, false);
    picker.render(state, true);
    assert.equal(picker.aim, 1);
});

test('a held arrow stops turning once it is hidden', async () => {
    const { picker, root } = setup();
    root.children[2].on.pointerdown({ button: 0 });
    root.hidden = true;
    await new Promise(resolve => setTimeout(resolve, 480));
    assert.equal(picker.aim, 1);
});

test('aim reads plainly', () => {
    assert.equal(aimText(0), 'Aim: Straight');
    assert.equal(aimText(-2), 'Aim: 2° left');
    assert.equal(aimText(0.5), 'Aim: 0.5° right');
});
