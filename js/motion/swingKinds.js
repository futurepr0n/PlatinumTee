// swingKinds.js - Per-kind constants for motion swing recognition.
//
// `putt` reproduces the putt game's constants exactly (futurepr0n/putt at 642993c),
// so every ported test behaves as before.
//
// TO BE MEASURED: `iron` and `driver` are starting hypotheses. No real phone
// captures exist yet. Replace them with values measured from motion-test.html
// recordings (plan Task 1) before live play. Phone gyroscopes commonly clip
// near 2000 deg/s, so a reading at `clipDegPerSec` rejects the swing as too hard
// rather than awarding full power.
//
// Fields
//   backswingDeg        backswing angle that maps to raw power 0.7 in Arcade
//   speedDegPerSec      impact speed that maps to raw power 0.3, or to 1 in Pro, which scores speed alone
//   stillDegPerSec      stillness limit for the rate bias baseline
//   minBackswingDeg     smallest backswing that can strike
//   minTakeawayMs       shortest time from takeaway (1 deg) to apex; rejects shakes
//   minDownswingMs      shortest time from apex to impact
//   minImpactDegPerSec  slowest median speed through the ball that strikes
//   learnMinDegPerSec   same threshold for calibration swings
//   gapMs               largest sample gap before the attempt is abandoned
//   slewDegPerSec2      spike limiter: largest believable change in rate
//   slewFloorDegPerSec  spike limiter floor per sample
//   clipDegPerSec       any axis at or above this rejects the swing as `too-hard`
//   rebackswing         fraction of the backswing that, retreated then re-gained
//                       before impact, rejects the swing as `double-peak`
//   face                dead zone (deg), gain and largest delivered face per scheme
//   caps                largest start-direction offset (deg) and curve (-1..1) per scheme
//   levels              power for the three calibrated strengths
//   spread              largest share of the strongest calibrated swing that the two
//                       softer ones may sit at, so bunched-up calibrations keep a usable range
//   fullAt              share of the strongest calibrated swing that already gives its
//                       level, so a slightly shorter full swing is still full
//   typicalFull         raw power assumed for a full swing before calibration;
//                       null keeps putt's raw scale
//   curveDeg            delivered face that maps to curve 1 before the cap;
//                       null keeps putting direction-only

const FACE_GAIN = 0.8;
const FULL_SWING_SPREAD = Object.freeze([0.6, 0.8]);
const FULL_SWING_LEVELS = Object.freeze([0.5, 0.75, 1]); // Half, three-quarter, full

export const SWING_KINDS = Object.freeze({
    putt: Object.freeze({
        name: 'putt',
        backswingDeg: 40,
        speedDegPerSec: 208,
        stillDegPerSec: 8,
        minBackswingDeg: 3,
        minTakeawayMs: 0,
        minDownswingMs: 45,
        minImpactDegPerSec: 4,
        learnMinDegPerSec: 3,
        gapMs: 200,
        slewDegPerSec2: 4000,
        slewFloorDegPerSec: 40,
        clipDegPerSec: Infinity,
        rebackswing: null,
        face: { gain: FACE_GAIN, arcade: { deadZone: 2, max: 5 }, pro: { deadZone: 0.5, max: 12 } },
        caps: { arcade: { direction: 5, curve: 0 }, pro: { direction: 12, curve: 0 } },
        curveDeg: null,
        levels: [0.24, 0.54, 0.9],
        spread: [0.35, 0.65],
        fullAt: 1,
        typicalFull: null
    }),
    // TO BE MEASURED: hypotheses for a compact two-handed iron swing.
    iron: Object.freeze({
        name: 'iron',
        backswingDeg: 90,
        speedDegPerSec: 700,
        stillDegPerSec: 10,
        minBackswingDeg: 15,
        minTakeawayMs: 150,
        minDownswingMs: 100,
        minImpactDegPerSec: 60,
        learnMinDegPerSec: 60,
        gapMs: 120,
        slewDegPerSec2: 14000,
        slewFloorDegPerSec: 135,
        clipDegPerSec: 1900,
        rebackswing: 0.35,
        face: { gain: FACE_GAIN, arcade: { deadZone: 3, max: 12 }, pro: { deadZone: 0.5, max: 15 } },
        caps: { arcade: { direction: 1.5, curve: 0.25 }, pro: { direction: 8, curve: 0.8 } },
        curveDeg: 12,
        levels: FULL_SWING_LEVELS,
        spread: FULL_SWING_SPREAD,
        fullAt: 0.92,
        typicalFull: 0.75
    }),
    // TO BE MEASURED: hypotheses for a compact three-quarter drive.
    driver: Object.freeze({
        name: 'driver',
        backswingDeg: 120,
        speedDegPerSec: 1000,
        stillDegPerSec: 10,
        minBackswingDeg: 20,
        minTakeawayMs: 180,
        minDownswingMs: 100,
        minImpactDegPerSec: 80,
        learnMinDegPerSec: 80,
        gapMs: 100,
        slewDegPerSec2: 20000,
        slewFloorDegPerSec: 190,
        clipDegPerSec: 1900,
        rebackswing: 0.35,
        face: { gain: FACE_GAIN, arcade: { deadZone: 3, max: 12 }, pro: { deadZone: 0.5, max: 15 } },
        caps: { arcade: { direction: 1, curve: 0.3 }, pro: { direction: 6, curve: 0.9 } },
        curveDeg: 12,
        levels: FULL_SWING_LEVELS,
        spread: FULL_SWING_SPREAD,
        fullAt: 0.92,
        typicalFull: 0.75
    })
});

export const DEFAULT_KIND = 'putt';

const CLUB_KINDS = Object.freeze({
    driver: 'driver', wood3: 'driver', hybrid: 'driver',
    iron5: 'iron', iron7: 'iron', iron9: 'iron', pitchingWedge: 'iron', sandWedge: 'iron',
    putter: 'putt'
});

// Accepts a kind name or a kind object; unknown names are a programming error.
export function swingKind(kind = DEFAULT_KIND) {
    if (kind && typeof kind === 'object' && SWING_KINDS[kind.name] === kind) return kind;
    const found = Object.hasOwn(SWING_KINDS, kind) ? SWING_KINDS[kind] : null;
    if (!found) throw new RangeError('Unknown swing kind: ' + kind);
    return found;
}

// Maps a club key from js/clubs.js (or a club object) to its swing kind, or null.
export function clubKind(club) {
    const key = typeof club === 'string' ? club : club?.name;
    return Object.hasOwn(CLUB_KINDS, key) ? CLUB_KINDS[key] : null;
}

// Raw delivered face (deg) for a signed twist, using the kind's scheme settings.
export function faceAngle(twistDeg, kind = DEFAULT_KIND, scheme = 'arcade') {
    const { face } = swingKind(kind);
    const { deadZone, max } = face[scheme === 'pro' ? 'pro' : 'arcade'];
    return Math.sign(twistDeg) * Math.min(max, Math.max(0, Math.abs(twistDeg) - deadZone) * face.gain);
}

// Splits a delivered face angle into a start-direction offset and a curve value
// for js/shotShape.js. Both keep the face's sign, so an open face starts the
// ball that way and bends it further that way; verify the sign on a device.
// Putting is direction-only.
export function faceToShot(face, kind = DEFAULT_KIND, scheme = 'arcade') {
    const k = swingKind(kind);
    const caps = k.caps[scheme === 'pro' ? 'pro' : 'arcade'];
    const value = Number.isFinite(face) ? face : 0;
    const limit = (v, cap) => Math.max(-cap, Math.min(cap, v));
    return {
        directionOffset: limit(value, caps.direction),
        curve: k.curveDeg ? limit(value / k.curveDeg, caps.curve) : 0
    };
}
