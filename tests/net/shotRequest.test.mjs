import test from 'node:test';
import assert from 'node:assert/strict';

import { describeSwing, validateShotRequest, isValidId } from '../../js/net/shotRequest.js';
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

test('a motion swing is described in one line, and malformed readings are ignored', () => {
    const request = { mode: 'motion-arcade', intent: { power: 0.88 } };
    const swing = { kind: 'driver', back: 95.4, speed: 640.2, raw: 0.747, points: [0.38, 0.65, 0.95] };
    assert.equal(describeSwing(swing, request),
        'Swing motion-arcade driver: back 95 deg, speed 640 deg/s, raw 0.75, anchors 0.38/0.65/0.95, power 88%');
    assert.match(describeSwing({ ...swing, toGo: 12 }, request), /power 88%, 12 yds to go$/);
    assert.match(describeSwing({ ...swing, points: ['x\ny', 1, 2] }, request), /anchors default/);
    for (const bad of [undefined, null, 'text', { ...swing, kind: 'x\nforged' }, { ...swing, back: '95' }, { ...swing, raw: NaN }]) {
        assert.equal(describeSwing(bad, request), null);
    }
});

test('roll or bite travels with the shot, and only as a number', () => {
    const request = bite => validateShotRequest({ turnId: 't1', shotId: 's1', mode: 'classic', intent: { power: 0.5, bite } });
    assert.equal(request(-0.5).request.intent.bite, -0.5);
    assert.equal(request('lots').ok, false);
});
