import test from 'node:test';
import assert from 'node:assert/strict';
import { neighbour, wantsTvLayout } from '../../js/ui/tvMenu.js';

test('flipping wraps round and skips what cannot be chosen', () => {
    const items = [{}, { disabled: true }, {}];
    assert.equal(neighbour(items, 0, 1), 2);
    assert.equal(neighbour(items, 2, 1), 0);
    assert.equal(neighbour(items, 0, -1), 2);
    assert.equal(neighbour([{}], 0, 1), 0);
});

test('TVs get the TV layout, and an address or saved choice overrides that', () => {
    assert.equal(wantsTvLayout('', null, true), true);
    assert.equal(wantsTvLayout('', null, false), false);
    assert.equal(wantsTvLayout('', '1', false), true);
    assert.equal(wantsTvLayout('', '0', true), false);
    assert.equal(wantsTvLayout('?tv', '0', false), true);
    assert.equal(wantsTvLayout('?tv=0', '1', true), false);
});
