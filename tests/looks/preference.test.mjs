import test from 'node:test';
import assert from 'node:assert/strict';
import { automaticLook, chosenLook, isTelevision, saveLook } from '../../js/looks/preference.js';

function memory() {
    const values = new Map();
    return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}

test('computers with a graphics card start enhanced, weaker devices start with the original', () => {
    assert.equal(automaticLook({ touch: false, television: false, gpu: 'Apple M2' }), 'enhanced');
    assert.equal(automaticLook({ touch: true, television: false, gpu: 'Apple GPU' }), 'original');
    assert.equal(automaticLook({ touch: false, television: true, gpu: 'Mali-G52' }), 'original');
    assert.equal(automaticLook({ touch: false, television: false, gpu: 'Google SwiftShader' }), 'original');
});

test('TV browsers are recognised and computers are not', () => {
    assert(isTelevision('Mozilla/5.0 (SMART-TV; LINUX; Tizen 7.0) AppleWebKit/537.36 TV Safari/537.36'));
    assert(isTelevision('Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 Chrome/94.0'));
    assert(isTelevision('Mozilla/5.0 (Linux; Android 11; AFTKA) AppleWebKit/537.36'));
    assert(!isTelevision('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0 Safari/537.36'));
    assert(!isTelevision('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile Safari/604.1'));
});

test('a choice from the address or the button is remembered until set back to automatic', () => {
    const store = memory();
    assert.equal(chosenLook({ search: '', store }), null);
    assert.equal(chosenLook({ search: '?graphics=enhanced', store }), 'enhanced');
    assert.equal(chosenLook({ search: '', store }), 'enhanced');
    saveLook('original', store);
    assert.equal(chosenLook({ search: '', store }), 'original');
    assert.equal(chosenLook({ search: '?graphics=nonsense', store }), 'original');
    assert.equal(chosenLook({ search: '?graphics=auto', store }), null);
    assert.equal(chosenLook({ search: '', store }), null);
});

test('blocked storage does not stop the game', () => {
    const store = { getItem: () => null, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
    assert.equal(chosenLook({ search: '?graphics=enhanced', store }), 'enhanced');
    assert.doesNotThrow(() => saveLook('original', store));
});
