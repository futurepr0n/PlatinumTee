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
// A putt goes by the length of the stroke; its pace only trims that
const MIN_PUTT_STROKE = 14, FULL_PUTT_STROKE = 270;
const PUTT_PACE = 0.7; // px a ms that neither adds nor takes away
const MAX_PUTT_DEGREES = 4;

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

function hasStruck(strike, shortest = MIN_STRIKE_DISTANCE) {
    return strike.distance >= shortest && strike.forward / Math.max(strike.distance, 1) >= MIN_FORWARD_RATIO;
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

/** @returns {number} Power from 0 to 1; a slow stroke of the same length runs a little shorter */
function puttPower({ distance, velocity }) {
    const length = Math.max(0, distance - MIN_PUTT_STROKE / 2) / FULL_PUTT_STROKE;
    return clamp01(length * clamp(0.8 + 0.2 * velocity / PUTT_PACE, 0.8, 1.3));
}

function interpretPutt(strike) {
    if (!hasStruck(strike, MIN_PUTT_STROKE)) return { valid: false, reason: 'gesture-too-small' };
    return {
        valid: true,
        intent: normalizeShotIntent({
            directionOffset: strike.forwardLean * MAX_PUTT_DEGREES,
            power: puttPower(strike),
            accuracy: 0.5,
            curve: 0,
            spin: 0,
            launchModifier: 1,
            source: 'trackball'
        })
    };
}

/** @param {Object} [options] - isPutt: the putter is in hand, so short soft strokes count */
function interpretTrackballGesture(points, { isPutt = false } = {}) {
    if (!Array.isArray(points) || points.length < 2) {
        return { valid: false, reason: 'gesture-too-small' };
    }

    if (!hasFiniteGesturePoints(points)) {
        return { valid: false, reason: 'gesture-too-small' };
    }

    const strike = getStrikeVector(points);
    if (isPutt) return interpretPutt(strike);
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
