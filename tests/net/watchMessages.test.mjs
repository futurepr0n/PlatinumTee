import test from 'node:test';
import assert from 'node:assert/strict';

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
