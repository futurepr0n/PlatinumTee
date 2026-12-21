import test from 'node:test';
import assert from 'node:assert/strict';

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
