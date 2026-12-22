import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretTrackballGesture, readSwingZones } from '../../js/shotControls/TrackballGesture.js';
import { SWING_PATHS } from '../../js/shotControls/swingPaths.js';

test('interpretTrackballGesture rejects tiny gestures', () => {
    const result = interpretTrackballGesture([
        { x: 100, y: 100, t: 0 },
        { x: 106, y: 96, t: 80 }
    ]);

    assert.equal(result.valid, false);
    assert.equal(result.reason, 'gesture-too-small');
});

test('interpretTrackballGesture rejects malformed gesture points', () => {
    const result = interpretTrackballGesture([
        { x: 150, y: 260, t: 0 },
        { x: Number.NaN, y: 120, t: 90 }
    ]);

    assert.equal(result.valid, false);
    assert.equal(result.reason, 'gesture-too-small');
});

test('interpretTrackballGesture converts a forward flick into a trackball shot intent', () => {
    const result = interpretTrackballGesture([
        { x: 150, y: 260, t: 0 },
        { x: 154, y: 190, t: 60 },
        { x: 160, y: 110, t: 130 }
    ]);

    assert.equal(result.valid, true);
    assert.equal(result.intent.source, 'trackball');
    assert.equal(result.intent.power, 1);
    assert.ok(result.intent.power <= 1);
    assert.equal(result.intent.accuracy, 0.5);
    assert.equal(result.intent.directionOffset, 0);
    assert.equal(result.intent.curve, 0);
});

test('interpretTrackballGesture calibrates modest cabinet motion above raw power', () => {
    const result = interpretTrackballGesture([
        { x: 150, y: 260, t: 0 },
        { x: 150, y: 285, t: 90 },
        { x: 150, y: 250, t: 160 },
        { x: 150, y: 230, t: 250 }
    ]);

    assert.equal(result.valid, true);
    assert.ok(result.metrics.rawPower < 0.33);
    assert.ok(result.intent.power > 0.6);
    assert.ok(result.metrics.calibratedPower > result.metrics.rawPower * 2);
});

test('interpretTrackballGesture keeps small side drift neutral for straight shots', () => {
    const result = interpretTrackballGesture([
        { x: 150, y: 260, t: 0 },
        { x: 156, y: 330, t: 80 },
        { x: 159, y: 210, t: 145 },
        { x: 161, y: 115, t: 210 }
    ]);

    assert.equal(result.valid, true);
    assert.equal(result.intent.accuracy, 0.5);
    assert.equal(result.intent.directionOffset, 0);
    assert.equal(result.intent.curve, 0);
});

test('interpretTrackballGesture rewards rollback charge before the forward strike', () => {
    const noRollback = interpretTrackballGesture([
        { x: 150, y: 260, t: 0 },
        { x: 150, y: 215, t: 70 },
        { x: 150, y: 170, t: 145 }
    ]);

    const withRollback = interpretTrackballGesture([
        { x: 150, y: 260, t: 0 },
        { x: 148, y: 310, t: 110 },
        { x: 150, y: 235, t: 170 },
        { x: 150, y: 170, t: 235 }
    ]);

    assert.equal(noRollback.valid, true);
    assert.equal(withRollback.valid, true);
    assert.ok(withRollback.intent.power > noRollback.intent.power);
    assert.ok(withRollback.metrics.rollback >= 50);
    assert.ok(withRollback.metrics.rollbackCharge > 0.5);
});

test('a natural sideways arc in an upward flick does not pull the shot off line', () => {
    const points = [];
    for (let i = 0; i <= 10; i++) {
        points.push({ x: 200 - 30 * (i / 10) ** 2, y: 300 + (i < 3 ? i * 10 : 30 - (i - 2) * 25), t: i * 12 });
    }

    const result = interpretTrackballGesture(points);

    assert.equal(result.valid, true);
    assert.ok(Math.abs(result.intent.directionOffset) < 2, `offset ${result.intent.directionOffset}`);
    assert.ok(Math.abs(result.intent.curve) < 0.1, `curve ${result.intent.curve}`);
});

test('side steering depends on swipe angle, not screen size', () => {
    const small = interpretTrackballGesture([
        { x: 100, y: 200, t: 0 },
        { x: 100, y: 240, t: 60 },
        { x: 130, y: 140, t: 120 },
        { x: 160, y: 40, t: 180 }
    ]);
    const large = interpretTrackballGesture([
        { x: 100, y: 200, t: 0 },
        { x: 100, y: 280, t: 60 },
        { x: 160, y: 80, t: 120 },
        { x: 220, y: -120, t: 180 }
    ]);

    assert.ok(Math.abs(small.intent.directionOffset - large.intent.directionOffset) < 0.5);
});

function swing(backDegrees, forwardDegrees) {
    const along = (from, degrees, length, down) => ({
        x: from.x + Math.sin(degrees * Math.PI / 180) * length,
        y: from.y + (down ? 1 : -1) * Math.cos(degrees * Math.PI / 180) * length
    });
    const start = { x: 150, y: 260 };
    const apex = along(start, backDegrees, 70, true);
    const end = along(apex, forwardDegrees, 180, false);
    return [{ ...start, t: 0 }, { ...apex, t: 90 }, { ...along(apex, forwardDegrees, 90, false), t: 140 }, { ...end, t: 190 }];
}

test('each of the nine swings gives the ball path printed on the chart', () => {
    // Start direction and curve, right positive
    const chart = { A1: [-1, 1], A2: [0, 1], A3: [1, 0], B1: [-1, 1], B2: [0, 0], B3: [1, -1], C1: [-1, 0], C2: [0, -1], C3: [1, -1] };
    const degrees = { A: -45, B: 0, C: 45, 1: -45, 2: 0, 3: 45 };
    for (const [id, [start, curve]] of Object.entries(chart)) {
        const points = swing(degrees[id[0]], degrees[id[1]]);
        const { intent, metrics } = interpretTrackballGesture(points);
        assert.equal(metrics.path, id);
        assert.deepEqual([Math.sign(intent.directionOffset), Math.sign(intent.curve)], [start, curve], id);
        assert.deepEqual(readSwingZones(points), { back: id[0], forward: id[1] });
        const drawn = SWING_PATHS.find(path => path.id === id);
        assert.deepEqual([drawn.start, Math.sign(drawn.curve) || 0], [start, curve], `${id} on the dial`);
    }
    const curveFor = id => Math.abs(interpretTrackballGesture(swing(degrees[id[0]], degrees[id[1]])).intent.curve);
    assert.ok(curveFor('A1') > curveFor('A2'));
    assert.ok(curveFor('C3') > curveFor('B3'));
});

test('a swing a little off straight stays straight, and leaning further does more', () => {
    const offset = degrees => interpretTrackballGesture(swing(0, degrees)).intent.directionOffset;
    assert.equal(offset(14), 0);
    assert.ok(offset(25) > 4 && offset(25) < offset(38));
    assert.equal(offset(60), 10);
});

test('the back swing shows before the forward swing begins', () => {
    assert.deepEqual(readSwingZones(swing(-45, 0).slice(0, 2)), { back: 'A', forward: null });
    assert.deepEqual(readSwingZones([{ x: 0, y: 0, t: 0 }, { x: 2, y: 5, t: 10 }]), { back: null, forward: null });
});

const stroke = (length, ms) => Array.from({ length: 21 }, (_, i) => ({ x: 100, y: 300 - length * i / 20, t: ms * i / 20 }));
const putt = (length, ms) => interpretTrackballGesture(stroke(length, ms), { isPutt: true });

test('putts run from a tap of about a yard to full power by the length of the stroke', () => {
    const powers = [20, 60, 120, 200, 300].map(length => putt(length, length / 0.7).intent.power);
    assert.ok(powers[0] < 0.07 && powers[1] > 0.15 && powers[1] < 0.25 && powers[4] === 1, powers.join());
    for (let i = 1; i < powers.length; i++) assert.ok(powers[i] > powers[i - 1]);
    assert.equal(putt(8, 50).valid, false);
});

test('the pace of a putting stroke only trims its power', () => {
    const slow = putt(100, 600).intent.power, fast = putt(100, 60).intent.power;
    assert.ok(fast > slow && fast < slow * 1.65, `${slow} ${fast}`);
});
