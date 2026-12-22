import { clamp, clamp01, normalizeShotIntent } from './ShotIntent.js';
import { BACK_ZONES, FORWARD_ZONES, curveOf, leanOf, zoneOf } from './swingPaths.js';

const MIN_FLICK_DISTANCE = 24;
const MIN_FORWARD_RATIO = 0.25;
const MIN_STRIKE_DISTANCE = 28;
const MAX_POWER_DISTANCE = 170;
const MAX_POWER_VELOCITY = 1.3;
const MAX_ROLLBACK_DISTANCE = 95;
const MIN_PULL_DISTANCE = 20; // A shorter back swing has no readable direction
const MAX_START_DEGREES = 10;
const POWER_CALIBRATION_MULTIPLIER = 2.25;

function getForwardGestureVector(points) {
    const start = points[0];
    const end = points[points.length - 1];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const dt = Math.max(1, end.t - start.t);
    const distance = Math.hypot(dx, dy);
    const forward = Math.max(0, -dy);
    const velocity = distance / dt;

    return { dx, dy, dt, distance, forward, velocity };
}

function getRollbackApex(points) {
    const start = points[0];
    return points.reduce((apex, point, index) => {
        const rollback = point.y - start.y;
        return rollback > apex.rollback ? { point, index, rollback } : apex;
    }, { point: start, index: 0, rollback: 0 });
}

function getStrikeVector(points) {
    const { point: rollbackPoint, index: rollbackIndex, rollback } = getRollbackApex(points);
    const end = points[points.length - 1];
    const dx = end.x - rollbackPoint.x;
    const dy = end.y - rollbackPoint.y;
    const dt = Math.max(1, end.t - rollbackPoint.t);
    const distance = Math.hypot(dx, dy);
    const forward = Math.max(0, -dy);
    const velocity = distance / dt;
    const start = points[0];
    const pull = Math.hypot(rollbackPoint.x - start.x, rollback);

    return {
        dx,
        dy,
        dt,
        distance,
        forward,
        velocity,
        rollback: Math.max(0, rollback),
        rollbackIndex,
        pull,
        backLean: pull < MIN_PULL_DISTANCE ? 0 : leanOf(rollbackPoint.x - start.x, rollback),
        forwardLean: leanOf(dx, forward)
    };
}

function hasFiniteGesturePoints(points) {
    return points.every(({ x, y, t }) => (
        Number.isFinite(x) &&
        Number.isFinite(y) &&
        Number.isFinite(t)
    ));
}

function hasStruck(strike) {
    return strike.distance >= MIN_STRIKE_DISTANCE && strike.forward / Math.max(strike.distance, 1) >= MIN_FORWARD_RATIO;
}

/**
 * The zones a swing is in so far, for lighting up the dial
 * @returns {{back: string|null, forward: string|null}}
 */
function readSwingZones(points) {
    if (!Array.isArray(points) || points.length < 2 || !hasFiniteGesturePoints(points)) return { back: null, forward: null };
    const strike = getStrikeVector(points);
    const struck = hasStruck(strike);
    return {
        back: struck || strike.pull >= MIN_PULL_DISTANCE ? zoneOf(BACK_ZONES, strike.backLean) : null,
        forward: struck ? zoneOf(FORWARD_ZONES, strike.forwardLean) : null
    };
}

function interpretTrackballGesture(points) {
    if (!Array.isArray(points) || points.length < 2) {
        return { valid: false, reason: 'gesture-too-small' };
    }

    if (!hasFiniteGesturePoints(points)) {
        return { valid: false, reason: 'gesture-too-small' };
    }

    const strike = getStrikeVector(points);
    const fallback = getForwardGestureVector(points);

    if (fallback.distance < MIN_FLICK_DISTANCE && strike.pull < MIN_PULL_DISTANCE || !hasStruck(strike)) {
        return { valid: false, reason: 'gesture-too-small' };
    }

    const distancePower = strike.distance / MAX_POWER_DISTANCE;
    const velocityPower = strike.velocity / MAX_POWER_VELOCITY;
    const rollbackCharge = strike.rollback > 0 ? clamp01(strike.pull / MAX_ROLLBACK_DISTANCE) : 0;
    const directionOffset = strike.forwardLean * MAX_START_DEGREES;
    const curve = curveOf(strike.backLean, strike.forwardLean);
    const rawPower = distancePower * 0.5 + velocityPower * 0.25 + rollbackCharge * 0.25;
    const power = clamp01(rawPower * POWER_CALIBRATION_MULTIPLIER);
    const accuracy = 0.5;

    return {
        valid: true,
        intent: normalizeShotIntent({
            directionOffset,
            power,
            accuracy,
            curve,
            spin: clamp(rollbackCharge * 0.65 + distancePower * 0.35, -1, 1),
            launchModifier: 1,
            source: 'trackball'
        }),
        metrics: {
            distance: fallback.distance,
            forward: strike.forward,
            velocity: strike.velocity,
            rollback: strike.rollback,
            rollbackCharge,
            rawPower,
            calibratedPower: power,
            strikeDistance: strike.distance,
            rollbackIndex: strike.rollbackIndex,
            path: zoneOf(BACK_ZONES, strike.backLean) + zoneOf(FORWARD_ZONES, strike.forwardLean)
        }
    };
}

export {
    interpretTrackballGesture,
    readSwingZones
};
