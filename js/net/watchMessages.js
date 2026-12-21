// watchMessages.js - Validates the host's game:hole, game:ball and game:camera payloads
import { isValidId } from './shotRequest.js';

const UINT32_RANGE = 4294967296;
const MAX_COORDINATE = 10000;
const MAX_HOST_TIME_MS = 1e12;
const MAX_HOLE = 99;
const MAX_YARDS = 2000;
const MAX_BALLS = 8;
const CAMERA_MODES = new Set(['tee', 'flight', 'putting']);

const isCoordinate = value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE;
const isIntegerIn = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

function cleanPoint(point) {
    if (!point || typeof point !== 'object') return null;
    const { x, y, z } = point;
    return isCoordinate(x) && isCoordinate(y) && isCoordinate(z) ? { x, y, z } : null;
}

function cleanBall(ball) {
    const point = cleanPoint(ball);
    if (!point || !isValidId(ball.playerId)) return null;
    return { playerId: ball.playerId, ...point, ...(ball.holed === true ? { holed: true } : {}) };
}

/**
 * @returns {Object|null} {seed, hole, par, yards, tee, holePosition, balls} or null when invalid
 */
function validateHole(payload) {
    if (!payload || typeof payload !== 'object') return null;
    const { seed, hole, par, yards } = payload;
    if (!isIntegerIn(seed, 0, UINT32_RANGE - 1) || !isIntegerIn(hole, 1, MAX_HOLE)) return null;
    if (!isIntegerIn(par, 3, 5) || !isIntegerIn(yards, 0, MAX_YARDS)) return null;

    const tee = cleanPoint(payload.tee);
    const holePosition = cleanPoint(payload.holePosition);
    if (!tee || !holePosition) return null;
    if (!Array.isArray(payload.balls) || payload.balls.length > MAX_BALLS) return null;

    const balls = payload.balls.map(cleanBall);
    if (balls.some(ball => !ball)) return null;
    return { seed, hole, par, yards, tee, holePosition, balls };
}

/**
 * @returns {Object|null} {seq, t, playerId, x, y, z, rest?, holed?} or null when invalid
 */
function validateBall(payload) {
    const ball = cleanBall(payload);
    if (!ball) return null;
    const { seq, t } = payload;
    if (!isIntegerIn(seq, 0, Number.MAX_SAFE_INTEGER)) return null;
    if (typeof t !== 'number' || !Number.isFinite(t) || t < 0 || t > MAX_HOST_TIME_MS) return null;
    return { seq, t, ...ball, ...(payload.rest === true ? { rest: true } : {}) };
}

/**
 * @returns {Object|null} {mode, playerId?} or null when invalid
 */
function validateCamera(payload) {
    if (!payload || !CAMERA_MODES.has(payload.mode)) return null;
    return { mode: payload.mode, ...(isValidId(payload.playerId) ? { playerId: payload.playerId } : {}) };
}

export { validateHole, validateBall, validateCamera, CAMERA_MODES };
