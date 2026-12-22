import test from 'node:test';
import assert from 'node:assert/strict';
import { LayoutSwitch } from '../../js/ui/LayoutSwitch.js';

function element() {
    const listeners = {}, names = new Set(), attributes = {};
    return {
        children: [], attributes, names,
        classList: { toggle: (name, on) => (on ? names.add(name) : names.delete(name)) },
        setAttribute: (name, value) => { attributes[name] = value; },
        addEventListener: (type, run) => { listeners[type] = run; },
        append(...parts) { this.children.push(...parts); },
        focus() { element.focused = this; },
        fire: (type, event = {}) => listeners[type]({ preventDefault() {}, ...event })
    };
}

test('each icon picks its own side, and the arrows or OK flip between them', (t) => {
    globalThis.document = { createElement: element };
    t.after(() => { delete globalThis.document; });
    const chosen = [], root = element();
    const layout = new LayoutSwitch(root, { onChoose: isTv => chosen.push(isTv) });
    const [monitor, tv] = root.children;
    assert.equal(monitor.attributes['aria-checked'], 'true');

    monitor.fire('click');
    assert.deepEqual(chosen, [], 'the side in use does nothing');
    tv.fire('click');
    assert.equal(tv.attributes['aria-checked'], 'true');
    assert.equal(element.focused, tv);
    root.fire('keydown', { key: 'ArrowLeft' });
    root.fire('keydown', { key: 'Enter' });
    root.fire('keydown', { key: 'Enter', repeat: true });
    root.fire('keydown', { key: 'ArrowDown' });
    assert.deepEqual(chosen, [true, false, true]);

    layout.set(false);
    assert.equal(chosen.length, 3, 'setting it from a saved choice is not a choice');
});
