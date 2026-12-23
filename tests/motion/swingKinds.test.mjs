import test from 'node:test';
import assert from 'node:assert/strict';
import Motion from '../../js/motion/Motion.js';
import Pro from '../../js/motion/Pro.js';
import { SWING_KINDS, swingKind, clubKind, faceAngle, faceToShot } from '../../js/motion/swingKinds.js';
import { getAllClubs } from '../../js/clubs.js';
import { arc, path, swing, shake } from './fixtures.mjs';

const STRENGTHS = {
    iron: [
        { amplitude: 40, backMs: 600, downMs: 600 },
        { amplitude: 60, backMs: 700, downMs: 500 },
        { amplitude: 80, backMs: 800, downMs: 420 }
    ],
    driver: [
        { amplitude: 50, backMs: 700, downMs: 500 },
        { amplitude: 80, backMs: 800, downMs: 400 },
        { amplitude: 110, backMs: 900, downMs: 320 }
    ]
};

// Feeds every sample to one reader and returns the distinct impacts plus the last state.
function run(samples, kind, profile = Motion.defaults) {
    const read = Motion.stroke(profile, 1, kind);
    const states = samples.map(read);
    return { impacts: [...new Set(states.filter(s => s.ok))], last: states[states.length - 1], states };
}

test('putt reproduces the putt game constants exactly and is the default', () => {
    const k = SWING_KINDS.putt;
    assert.equal(k.backswingDeg, 40);
    assert.equal(k.speedDegPerSec, 208);
    assert.equal(k.stillDegPerSec, 8);
    assert.equal(k.minBackswingDeg, 3);
    assert.equal(k.gapMs, 200);
    assert.equal(k.slewDegPerSec2, 4000);
    assert.equal(k.slewFloorDegPerSec, 40);
    assert.equal(k.clipDegPerSec, Infinity);
    assert.equal(k.rebackswing, null);
    assert.deepEqual(k.face, { gain: 0.8, arcade: { deadZone: 2, max: 5 }, pro: { deadZone: 0.5, max: 12 } });
    assert.equal(swingKind(), k);
    assert.throws(() => swingKind('wedge'), RangeError);
});

test('clubKind maps every club in js/clubs.js', () => {
    const expected = {
        driver: 'driver', wood3: 'driver', hybrid: 'driver',
        iron5: 'iron', iron7: 'iron', iron9: 'iron', pitchingWedge: 'iron', sandWedge: 'iron',
        putter: 'putt'
    };
    const clubs = getAllClubs();
    assert.deepEqual(Object.keys(clubs).sort(), Object.keys(expected).sort());
    for (const [key, club] of Object.entries(clubs)) {
        assert.equal(clubKind(key), expected[key]);
        assert.equal(clubKind(club), expected[key]);
    }
    assert.equal(clubKind('toString'), null);
    assert.equal(clubKind(undefined), null);
});

for (const kind of ['iron', 'driver']) {
    for (const hz of [30, 60, 120]) {
        test(`${kind}: gentle, medium and firm at ${hz} Hz give one impact each with rising power`, () => {
            const powers = STRENGTHS[kind].map(s => {
                const samples = swing({ ...s, hz });
                const { impacts } = run(samples, kind);
                assert.equal(impacts.length, 1);
                const [hit] = impacts;
                const crossing = 200 + s.backMs + s.downMs / 2;
                assert(Math.abs(hit.impactT - crossing) < 1000 / hz, `impact ${hit.impactT} vs ${crossing}`);
                assert(hit.impactT > 200 + s.backMs, 'no impact before reversal');
                assert(hit.power > 0 && hit.power <= 1);
                return hit.power;
            });
            assert(powers[0] < powers[1] && powers[1] < powers[2], powers.join(' < '));
        });
    }

    test(`${kind}: irregular cadence still strikes once`, () => {
        const samples = swing({ ...STRENGTHS[kind][1], hz: 120 }).filter((_, i) => i % 5 !== 2 && i % 7 !== 4);
        assert.equal(run(samples, kind).impacts.length, 1);
    });

    test(`${kind}: shake, pickup and aborted backswing never strike`, () => {
        const negatives = {
            'fast shake': shake({ amplitude: 25, frequency: 5 }),
            'slow shake': shake({ amplitude: 35, frequency: 2.5, ms: 1500 }),
            'pickup': path([{ ms: 200 }, { to: 70, ms: 400 }, { ms: 500 }]),
            'stop halfway': path([{ ms: 200 }, { to: 60, ms: 600 }, { to: 35, ms: 300 }, { ms: 500 }]),
            'slow return': path([{ ms: 200 }, { to: 60, ms: 600 }, { ms: 300 }, { to: -10, ms: 2500 }, { ms: 200 }])
        };
        for (const [name, samples] of Object.entries(negatives)) {
            assert.equal(run(samples, kind).impacts.length, 0, name);
        }
    });

    test(`${kind}: a double peak is rejected, not struck`, () => {
        const samples = path([
            { ms: 200 }, { to: 60, ms: 600 }, { to: 20, ms: 300 }, { to: 70, ms: 500 }, { to: -70, ms: 400 }, { ms: 200 }
        ]);
        const { impacts, last } = run(samples, kind);
        assert.equal(impacts.length, 0);
        assert.equal(last.rejected, true);
        assert.equal(last.reason, 'double-peak');
    });

    test(`${kind}: following through twice strikes only once`, () => {
        const one = swing(STRENGTHS[kind][1]);
        const end = one[one.length - 1].t;
        const twice = [...one, ...swing(STRENGTHS[kind][2]).slice(1).map(s => ({ ...s, t: s.t + end }))];
        const { impacts, last } = run(twice, kind);
        assert.equal(impacts.length, 1);
        assert.equal(last, impacts[0]);
    });

    test(`${kind}: a sensor gap beyond tolerance abandons the swing`, () => {
        const samples = swing({ ...STRENGTHS[kind][1], hz: 60 });
        const apex = samples.findIndex(s => s.t >= 200 + STRENGTHS[kind][1].backMs);
        const gapped = [...samples.slice(0, apex), ...samples.slice(apex + 8)];
        const read = Motion.stroke(Motion.defaults, 1, kind);
        const seen = [];
        assert.throws(() => gapped.forEach(s => seen.push(read(s))), /gap/);
        assert.equal(seen.filter(s => s.ok).length, 0);
        assert.doesNotThrow(() => gapped.forEach(Motion.stroke(Motion.defaults, 1, 'putt')));
    });

    test(`${kind}: a clipped peak is rejected as too hard instead of full power`, () => {
        const samples = swing({ amplitude: 150, backMs: 900, downMs: 200 });
        assert(samples.some(s => Math.abs(s.x) >= SWING_KINDS[kind].clipDegPerSec));
        const { impacts, last } = run(samples, kind);
        assert.equal(impacts.length, 0);
        assert.equal(last.rejected, true);
        assert.equal(last.reason, 'too-hard');
        assert.equal(last.power, 0);
    });

    test(`${kind}: calibration learns its own anchors from three strengths`, () => {
        const swings = STRENGTHS[kind].map(s => swing(s));
        const hits = swings.map(a => a.map(Motion.learnSwing([0, 0, 0], kind)).find(s => s.through));
        assert(hits.every(Boolean));
        const profile = Motion.fitGrip(hits, [0, 0, 0], undefined, kind);
        assert.equal(profile.kind, kind);
        assert(profile.tuned);
        swings.forEach((a, i) => {
            const { impacts } = run(a, undefined, profile);
            assert.equal(impacts.length, 1);
            assert(Math.abs(impacts[0].power - [0.5, 0.75, 1][i]) < 0.05, `${impacts[0].power}`);
        });
        const nearlyFull = { ...STRENGTHS[kind][2], amplitude: STRENGTHS[kind][2].amplitude * 0.95 };
        assert(run(swing(nearlyFull), undefined, profile).impacts[0].power > 0.95);
    });

    test(`${kind}: three alike calibration swings make that swing full power`, () => {
        const alike = swing({ ...STRENGTHS[kind][1], amplitude: 70 });
        const learn = () => alike.map(Motion.learnSwing([0, 0, 0], kind)).find(s => s.through);
        const profile = Motion.fitGrip([learn(), learn(), learn()], [0, 0, 0], undefined, kind);
        assert.equal(profile.tuned, false);
        assert(run(alike, undefined, profile).impacts[0].power > 0.97);
        const halfOnly = Motion.fitGrip([learn()], [0, 0, 0], undefined, kind);
        assert(Math.abs(run(alike, undefined, halfOnly).impacts[0].power - 0.5) < 0.05);
    });

    test(`${kind}: a profile saved without its own anchors plays like an uncalibrated one`, () => {
        const old = { ...Motion.defaults, points: [0.24, 0.54, 0.9], tuned: false };
        const samples = swing(STRENGTHS[kind][1]);
        assert.equal(run(samples, kind, old).impacts[0].power, run(samples, kind).impacts[0].power);
    });
}

test('a putt-sized stroke is too small to strike as an iron or driver', () => {
    assert.equal(run(arc(8), 'putt').impacts.length, 1);
    assert.equal(run(arc(8), 'iron').impacts.length, 0);
    assert.equal(run(arc(8), 'driver').impacts.length, 0);
});

test('non-finite samples are rejected', () => {
    for (const bad of [{ t: 0, x: NaN, y: 0, z: 0 }, { t: 0, x: 0, y: Infinity, z: 0 }, { x: 0, y: 0, z: 0 }, null]) {
        assert.throws(() => Motion.stroke()(bad), TypeError);
        assert.throws(() => Pro.stroke({ ...Motion.defaults, axis: [1, 0, 0], aim: [0, 0, 1], steering: [0, 0, 1] })(bad), TypeError);
    }
});

test('face maps to direction and curve within per-kind caps; putting stays direction-only', () => {
    assert.deepEqual(faceToShot(5, 'putt', 'arcade'), { directionOffset: 5, curve: 0 });
    assert.deepEqual(faceToShot(-12, 'putt', 'pro'), { directionOffset: -12, curve: 0 });
    assert.deepEqual(faceToShot(12, 'iron', 'pro'), { directionOffset: 8, curve: 0.8 });
    assert.deepEqual(faceToShot(-12, 'driver', 'arcade'), { directionOffset: -1, curve: -0.3 });
    const small = faceToShot(1.2, 'iron', 'pro');
    assert.equal(small.directionOffset, 1.2);
    assert(Math.abs(small.curve - 0.1) < 1e-12);
    assert.deepEqual(faceToShot(NaN, 'driver', 'pro'), { directionOffset: 0, curve: 0 });
    assert.equal(faceAngle(40, 'putt', 'arcade'), 5);
    assert.equal(faceAngle(0.4, 'iron', 'pro'), 0);
    for (const kind of ['iron', 'driver']) {
        for (const scheme of ['arcade', 'pro']) {
            for (const face of [-90, -12, -3, 0, 3, 12, 90]) {
                const shot = faceToShot(face, kind, scheme);
                assert(Math.abs(shot.directionOffset) <= SWING_KINDS[kind].caps[scheme].direction);
                assert(Math.abs(shot.curve) <= SWING_KINDS[kind].caps[scheme].curve);
            }
        }
    }
});

test('putting stroke reports direction-only face', () => {
    const hit = run(arc().map(s => ({ ...s, y: 40 })), 'putt').impacts[0];
    assert.equal(hit.face, 5);
    assert.equal(hit.directionOffset, 5);
    assert.equal(hit.curve, 0);
});

const proProfile = kind => ({
    bias: [0, 0, 0], axis: [1, 0, 0], twist: [0, 0, 1], aim: [0, 0, 1], steering: [0, 0, 1],
    points: [0.24, 0.54, 0.9], kind
});

function steer(read, degrees, ms = 1000, hz = 60) {
    const n = Math.round(hz * ms / 1000);
    for (let i = 0; i <= n; i++) read({ t: i * 1000 / hz, x: 0, y: 0, z: degrees * 1000 / ms });
    return ms + 1000 / hz;
}

for (const kind of ['iron', 'driver']) {
    test(`${kind} Pro: steering freezes at takeaway and twist after it becomes capped direction and curve`, () => {
        const read = Pro.stroke(proProfile(kind));
        const offset = steer(read, 15);
        // Twist the face at 25 deg/s only once the backswing has started.
        const samples = swing(STRENGTHS[kind][1]).map(s => ({ ...s, t: s.t + offset, z: s.t > 200 ? 25 : 0 }));
        const states = samples.map(read);
        const hit = states.find(s => s.ok);
        assert(hit);
        // Aim freezes at the start of the takeaway candidate; later twist never moves it.
        assert(Math.abs(hit.aimDeg - 15) < 1, `aim ${hit.aimDeg}`);
        assert(states.filter(s => s.phase !== 'aim').every(s => s.aimDeg === hit.aimDeg));
        const caps = SWING_KINDS[kind].caps.pro;
        assert(hit.face > caps.direction, `face ${hit.face}`);
        assert.equal(hit.directionOffset, caps.direction);
        assert.equal(hit.curve, caps.curve);
        assert.equal(states[states.length - 1], hit);
    });

    test(`${kind} Pro: a steering turn is never applied twice`, () => {
        const profile = { ...proProfile(kind), twist: [0, 0, 1] };
        const read = Pro.stroke(profile);
        const offset = steer(read, 30);
        const states = swing(STRENGTHS[kind][1]).map(s => read({ ...s, t: s.t + offset }));
        const hit = states.find(s => s.ok);
        assert(hit);
        // Final direction is aimDeg + directionOffset; the steering turn appears only in aimDeg.
        assert(Math.abs(hit.aimDeg - 30) < 0.5, `aim ${hit.aimDeg}`);
        assert.equal(hit.face, 0);
        assert.equal(hit.directionOffset, 0);
        assert.equal(hit.curve, 0);
    });

    test(`${kind} Pro: a clipped swing is latched as rejected`, () => {
        const read = Pro.stroke(proProfile(kind));
        const states = swing({ amplitude: 150, backMs: 900, downMs: 200 }).map(read);
        assert(!states.some(s => s.ok));
        assert.equal(states[states.length - 1].phase, 'rejected');
        assert.equal(states[states.length - 1].reason, 'too-hard');
    });
}

test('Pro prompts depend on the swing kind and keep putt wording', () => {
    assert.deepEqual(Pro.promptsFor('putt'), Pro.prompts);
    for (const kind of ['putt', 'iron', 'driver']) assert.equal(Pro.promptsFor(kind).length, 13);
    assert.equal(Pro.promptsFor('iron')[4][0], 'Half iron swing 1');
    assert.equal(Pro.promptsFor('driver')[12][0], 'Comfortable full drive 3');
    assert.equal(Pro.promptsFor('driver')[2][0], 'Turn the face left');
});

test('Pro.fit records the kind and defaults to putt', () => {
    const directions = [[0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]].map(axis => ({ axis }));
    const hits = [0.2, 0.21, 0.22, 0.5, 0.49, 0.51, 0.9, 0.85, 0.89].map(raw => ({ raw, axis: [1, 0, 0] }));
    assert.equal(Pro.fit([...directions, ...hits], [0, 0, 0]).kind, 'putt');
    assert.equal(Pro.fit([...directions, ...hits], [0, 0, 0], undefined, 'driver').kind, 'driver');
});

test('calibration swings along different axes still scale from the strongest one', () => {
    const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    const hits = [0.4, 0.6, 0.8].map((raw, i) => ({ raw, axis: axes[i] }));
    assert.deepEqual(Motion.fitGrip(hits, [0, 0, 0], undefined, 'driver').points, [0.5 * 0.8, 0.75 * 0.8, 0.8]);
});

test('an impact reports the anchors it was scored with', () => {
    const old = { ...Motion.defaults, points: [0.24, 0.54, 0.9], tuned: false };
    assert.deepEqual(run(swing(STRENGTHS.driver[1]), 'driver', old).impacts[0].points, [0.375, 0.5625, 0.75]);
});

test('a calibration with bunched-up strengths still leaves softer swings usable power', () => {
    // Anchors logged from a real phone: even the gentle putt was bigger than most putts in play
    const bunched = { putt: [0.86, 1.09, 1.34], iron: [0.96, 1.03, 1.14] };
    const at = (kind, points, samples) => run(samples, kind, { ...Motion.defaults, points, tuned: true }).impacts[0];
    const putt = at('putt', bunched.putt, arc(33));
    assert(putt.raw > 0.7 && putt.raw < 0.9, `raw ${putt.raw}`);
    assert(putt.power > 0.4 && putt.power < 0.6, `power ${putt.power}`);
    const iron = at('iron', bunched.iron, swing(STRENGTHS.iron[1]));
    // 55% of this player's strongest iron; it scored 33% before the cap
    assert(iron.power > 0.42 && iron.power < 0.55, `power ${iron.power}`);

    // Well-spread calibrations are left alone
    const spread = [0.4, 0.8, 1.3];
    assert.deepEqual(at('putt', spread, arc(33)).points, spread);
});
