import test from 'node:test';
import assert from 'node:assert/strict';
import { MSG, MAX_MESSAGE_BYTES, encode } from '../../js/net/protocol.js';

import { validateUpdate } from '../../js/net/watchMessages.js';

const standing = { id: 'a1', name: 'Ann', connected: true, mode: 'classic', strokes: 2, total: 5, toPar: 1 };

test('validateUpdate keeps known fields, fills missing ones with null and drops the rest', () => {
    assert.deepEqual(validateUpdate({ phase: 'waiting', extra: 'x' }), {
        phase: 'waiting',
        hole: null,
        par: null,
        turnId: null,
        turnPlayerId: null,
        turnPlayerName: null,
        club: null,
        swingKind: null,
        yardsRemaining: null,
        standings: []
    });

    const update = validateUpdate({
        phase: 'aiming',
        hole: 3,
        par: 4,
        turnId: 't7',
        turnPlayerId: 'a1',
        turnPlayerName: 'Ann',
        club: 'iron7',
        swingKind: 'iron',
        yardsRemaining: 152,
        standings: [{ ...standing, captain: true, connected: 'yes' }]
    });
    assert.equal(update.yardsRemaining, 152);
    assert.deepEqual(update.standings, [{ ...standing, connected: false }]);
});

test('validateUpdate refuses unknown phases, wrong types and oversized standings, and caps strings', () => {
    for (const bad of [
        null,
        { phase: 'hacked' },
        { phase: 'aiming', par: '4' },
        { phase: 'aiming', yardsRemaining: Infinity },
        { phase: 'aiming', turnId: 'bad id!' },
        { phase: 'aiming', club: 5 },
        { phase: 'aiming', standings: {} },
        { phase: 'aiming', standings: Array.from({ length: 9 }, () => standing) },
        { phase: 'aiming', standings: [{ ...standing, id: 5 }] },
        { phase: 'aiming', standings: [{ ...standing, strokes: '2' }] },
        { phase: 'aiming', standings: [null] }
    ]) {
        assert.equal(validateUpdate(bad), null, JSON.stringify(bad));
    }

    const long = validateUpdate({ phase: 'aiming', club: 'c'.repeat(50), standings: [{ ...standing, name: 'n'.repeat(50) }] });
    assert.equal(long.club.length, 32);
    assert.equal(long.standings[0].name.length, 32);
});

test('validateUpdate passes on the scorecard and refuses a broken one', () => {
    const standing = { id: 'p1', name: 'Ann', connected: true, scores: [4, null, 6] };
    const update = validateUpdate({ phase: 'aiming', round: { first: 1, count: 18, pars: [4, 3], extra: 1 }, standings: [standing] });
    assert.deepEqual([update.round, update.standings[0].scores], [{ first: 1, count: 18, pars: [4, 3] }, [4, null, 6]]);
    for (const round of [{ first: 0, count: 9 }, { first: 1, count: 19 }, { first: 1, count: 9, pars: ['4'] }, 'x']) {
        assert.equal(validateUpdate({ phase: 'aiming', round }), null, JSON.stringify(round));
    }
    for (const scores of ['4', [4.5], [-1], Array(19).fill(4)]) assert.equal(validateUpdate({ phase: 'aiming', standings: [{ ...standing, scores }] }), null);
});

test('a full card for a full room fits in one message', () => {
    const standings = Array.from({ length: 4 }, (_, i) => ({ id: 'x'.repeat(36), name: '\u{1F3CC}'.repeat(8), connected: true, mode: 'motion-arcade', strokes: 10, total: 180, toPar: 108, scores: Array(18).fill(10) }));
    const update = { phase: 'round-complete', hole: 18, par: 4, turnId: 'x'.repeat(36), turnPlayerId: 'x'.repeat(36), turnPlayerName: '\u{1F3CC}'.repeat(8), club: 'pitchingWedge', swingKind: 'iron', yardsRemaining: 500, round: { first: 1, count: 18, pars: Array(18).fill(4) }, standings };
    assert.ok(encode(MSG.GAME_UPDATE, update).length < MAX_MESSAGE_BYTES / 1.5);
});
