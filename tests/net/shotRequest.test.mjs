import test from 'node:test';
import assert from 'node:assert/strict';

import { validateShotRequest, isValidId } from '../../js/net/shotRequest.js';
import { clubKind } from '../../js/net/clubKind.js';

const base = { turnId: 't1', shotId: 's1', mode: 'trackball' };

test('a well-formed request keeps only known intent fields', () => {
    const result = validateShotRequest({ ...base, intent: { power: 0.6, curve: -0.2, source: 'classic-meter', extra: 1 } });
    assert.deepEqual(result, { ok: true, request: { ...base, intent: { power: 0.6, curve: -0.2 } } });
});

test('missing, zero, out-of-range or non-numeric power is rejected before normalization', () => {
    for (const intent of [null, undefined, 'x', [], {}, { power: 0 }, { power: -0.1 }, { power: 1.01 }, { power: '0.5' }, { power: null }]) {
        const result = validateShotRequest({ ...base, intent });
        assert.equal(result.ok, false, JSON.stringify(intent));
        assert.equal(result.reason, 'INVALID_SHOT');
        assert.equal(result.shotId, 's1');
    }
    assert.equal(validateShotRequest({ ...base, intent: { power: 1 } }).ok, true);
});

test('optional fields must be finite numbers when present', () => {
    assert.equal(validateShotRequest({ ...base, intent: { power: 0.5, directionOffset: null } }).ok, false);
    assert.equal(validateShotRequest({ ...base, intent: { power: 0.5, accuracy: '0.5' } }).ok, false);
});

test('ids and mode are validated', () => {
    assert.equal(validateShotRequest({ ...base, turnId: 7, intent: { power: 0.5 } }).turnId, null);
    assert.equal(validateShotRequest({ ...base, shotId: 'x'.repeat(65), intent: { power: 0.5 } }).ok, false);
    assert.equal(validateShotRequest({ ...base, mode: 'cheat', intent: { power: 0.5 } }).ok, false);
    assert.equal(isValidId('a b'), false);
    assert.equal(isValidId('abc-123_X'), true);
});

test('clubKind maps clubs to swing kinds', () => {
    assert.equal(clubKind('putter'), 'putt');
    for (const club of ['driver', 'wood3', 'hybrid']) assert.equal(clubKind(club), 'driver');
    for (const club of ['iron5', 'iron7', 'iron9', 'pitchingWedge', 'sandWedge']) assert.equal(clubKind(club), 'iron');
    assert.equal(clubKind(null), null);
});
