import test from 'node:test';
import assert from 'node:assert/strict';

import { ControllerClient } from '../../js/controller/ControllerClient.js';
import { MSG, encode } from '../../js/net/protocol.js';
import { ClubPicker, nextClub } from '../../js/controller/ClubPicker.js';

const element = () => ({ textContent: '', disabled: false, addEventListener(type, fn) { this.click = fn; } });

test('steps from driver to putter and stops at both ends', () => {
    assert.equal(nextClub('driver', -1), null);
    assert.equal(nextClub('driver', 1), 'wood3');
    assert.equal(nextClub('putter', 1), null);
    assert.equal(nextClub('unknown', 1), null);
});

test('shows on my turn only and locks during a swing', () => {
    let mine = true, locked = false;
    const chosen = [];
    const client = { state: { update: { club: 'iron7' } }, isMyTurn: () => mine, chooseClub: club => chosen.push(club) > 0 };
    const root = { hidden: true, children: [element(), element(), element()] };
    const picker = new ClubPicker({ root, client, locked: () => locked });
    picker.render(client.state);
    assert.equal(root.hidden, false);
    assert.equal(picker.name.textContent, '7 Iron · up to 111 yds');
    picker.longer.click();
    picker.shorter.click();
    locked = true;
    picker.render(client.state);
    assert.equal(picker.shorter.disabled, true);
    picker.shorter.click();
    assert.deepEqual(chosen, ['iron5', 'iron9']);
    mine = false;
    picker.render(client.state);
    assert.equal(root.hidden, true);
});

test('quick taps send only the final club, and a shot sends a waiting club first', () => {
    const sent = [];
    let timer = null;
    const client = new ControllerClient({ storage: null, setTimer: (fn) => { timer = fn; return 1; }, clearTimer: () => { timer = null; } });
    client.attach({ send: raw => sent.push(JSON.parse(raw)) });
    const update = (club, turnId = 't1') => client.handleMessage(encode(MSG.GAME_UPDATE, { phase: 'aiming', turnId, turnPlayerId: 'p1', club }));
    const types = () => sent.map(message => message.type).filter(type => type !== MSG.PLAYER_MODE);
    client.handleMessage(encode(MSG.PLAYER_WELCOME, { playerId: 'p1', token: 't', code: 'ABCD', name: 'Ann' }));
    update('driver');

    client.chooseClub('wood3');
    client.chooseClub('hybrid');
    assert.deepEqual(types(), []);
    timer();
    assert.deepEqual(sent.at(-1).payload, { turnId: 't1', club: 'hybrid' });
    assert.equal(client.state.club, 'hybrid');
    update('hybrid');
    assert.equal(client.state.club, null);

    client.chooseClub('iron5');
    client.sendShot({ power: 0.5 }, 'classic');
    assert.deepEqual(types(), [MSG.PLAYER_CLUB, MSG.PLAYER_CLUB, MSG.PLAYER_SHOT]);
    update('driver', 't2');
    assert.equal(client.state.club, null, 'a new turn drops the old choice');

    client.chooseClub('wood3');
    timer();
    timer();
    assert.equal(client.state.club, null, 'an unanswered choice gives way to the host club');

    client.chooseClub('wood3');
    timer();
    client.chooseClub('driver');
    timer();
    assert.equal(sent.at(-1).payload.club, 'driver', 'stepping back before the host replies is still sent');
    update('wood3', 't2');
    assert.equal(client.state.club, 'driver');
    update('driver', 't2');
    assert.equal(client.state.club, null);
});
