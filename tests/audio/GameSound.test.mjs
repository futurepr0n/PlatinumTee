import test from 'node:test';
import assert from 'node:assert/strict';
import { GameSound, strikeKind } from '../../js/audio/GameSound.js';

const param = () => ({ value: 0, setValueAtTime() {}, setTargetAtTime() {}, exponentialRampToValueAtTime() {} });
function fakeAudio(state) {
    const made = { sounds: 0 };
    const node = () => ({ gain: param(), frequency: param(), Q: param(), connect() {}, start() { made.sounds++; }, stop() {} });
    return [made, class {
        constructor() { Object.assign(this, { state, sampleRate: 100, currentTime: 0, destination: {} }); }
        resume() { return Promise.resolve(); }
        createGain() { return node(); }
        createDynamicsCompressor() { return node(); }
        createWaveShaper() { return node(); }
        createBiquadFilter() { return node(); }
        createBufferSource() { return node(); }
        createOscillator() { return node(); }
        createBuffer(_, length) { return { getChannelData: () => new Float32Array(length) }; }
    }];
}
function setup(state = 'running', saved = null) {
    const listeners = {}, store = { muted: saved, getItem() { return this.muted; }, setItem(_, value) { this.muted = value; } };
    const [made, AudioContext] = fakeAudio(state);
    const sound = new GameSound({ bus: { on: (name, fn) => { listeners[name] = fn; } }, storage: store, AudioContext });
    sound.wake();
    made.sounds = 0;
    return { sound, made, listeners, store };
}

test('the club and the lie decide the strike', () => {
    assert.equal(strikeKind('driver', 'fairway'), 'driver');
    assert.equal(strikeKind('iron7', 'rough'), 'iron');
    assert.equal(strikeKind('sandWedge', 'bunker'), 'sand');
    assert.equal(strikeKind('putter', 'green'), 'putt');
});

test('shots, landings, water, trees and the cup are heard, and rolling is not', () => {
    const { made, listeners } = setup();
    const heard = (name, detail) => { made.sounds = 0; listeners[name](detail); return made.sounds; };
    assert.ok(heard('shotStruck', { club: 'driver', surface: 'fairway', power: 1 }) > 0);
    for (const surface of ['fairway', 'rough', 'bunker', 'green']) assert.ok(heard('ballLanded', { surface, speed: 0.6 }) > 0, surface);
    assert.equal(heard('ballLanded', { surface: 'fairway', speed: 0.01 }), 0);
    assert.ok(heard('ballSplashed') > 0);
    assert.ok(heard('treeHit', { part: 'trunk' }) > 0);
    const par = heard('holeComplete', { relativeToPar: 0 }), bogey = heard('holeComplete', { relativeToPar: 1 });
    const birdie = heard('holeComplete', { relativeToPar: -1 });
    assert.ok(birdie > par && par === bogey && bogey > 7, 'everyone gets a clap');
    assert.equal(heard('holeComplete', { relativeToPar: 5, pickedUp: true }), 0);
});

test('a blocked or muted page makes no sound, and mute is remembered', () => {
    const blocked = setup('suspended');
    blocked.listeners.shotStruck({ club: 'driver', power: 1 });
    assert.equal(blocked.made.sounds, 0);
    const { sound, made, listeners, store } = setup();
    sound.setMuted(true);
    listeners.shotStruck({ club: 'driver', power: 1 });
    assert.equal(made.sounds, 0);
    assert.equal(store.muted, '1');
    assert.equal(setup('running', '1').sound.muted, true);
});

test('a browser without Web Audio still plays the game', () => {
    const sound = new GameSound({ bus: { on() {} }, AudioContext: null });
    sound.wake();
    sound.strike('driver', 1);
});
