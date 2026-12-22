// watchMessages.js - Validates game:hole, game:ball, game:camera, game:aim and game:update payloads
import { isValidId } from './shotRequest.js';
import { isCourseId } from '../courses/courseId.js';

const UINT32_RANGE = 4294967296;
const MAX_COORDINATE = 10000;
const MAX_HOST_TIME_MS = 1e12;
const MAX_HOLE = 99;
const MAX_YARDS = 2000;
const MAX_BALLS = 8;
const CAMERA_MODES = new Set(['tee', 'flight', 'putting']);
const UPDATE_PHASES = new Set(['lobby', 'waiting', 'aiming', 'in-flight', 'settling', 'hole-complete', 'round-complete']);
const MAX_AIM_DEG = 45;
const MAX_STANDINGS = 8;
const MAX_ROUND_HOLES = 18;
const MAX_TEXT_LENGTH = 32;
const SKY_RANGES = { azimuth: [0, 360], elevation: [-90, 90], cloud: [0, 1], rain: [0, 1], snow: [0, 1], visibility: [100, 100000] };
const WIND_RANGES = { direction: [0, 360], speed: [0, 60] };
const INVALID = Symbol('invalid');

const isCoordinate = value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE;
const isIntegerIn = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const optionalNumber = value => value == null ? null : typeof value === 'number' && Number.isFinite(value) ? value : INVALID;
const optionalText = value => value == null ? null : typeof value === 'string' ? value.slice(0, MAX_TEXT_LENGTH) : INVALID;
const optionalId = value => value == null ? null : isValidId(value) ? value : INVALID;
const hasInvalid = object => Object.values(object).includes(INVALID);

/** Copies the named numbers; absent is null, anything out of range is INVALID */
function cleanRanges(value, ranges) {
    if (value == null) return null;
    const isValid = Object.entries(ranges).every(([key, [low, high]]) => Number.isFinite(value[key]) && value[key] >= low && value[key] <= high);
    return isValid ? Object.fromEntries(Object.keys(ranges).map(key => [key, value[key]])) : INVALID;
}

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
 * @returns {Object|null} {seed, course, hole, par, yards, tee, holePosition, balls, sky, wind}; sky and wind may be null. Or null when invalid
 */
function validateHole(payload) {
    if (!payload || typeof payload !== 'object') return null;
    const { seed, hole, par, yards } = payload;
    if (!isIntegerIn(seed, 0, UINT32_RANGE - 1) || !isIntegerIn(hole, 1, MAX_HOLE)) return null;
    if (payload.course != null && !isCourseId(payload.course)) return null;
    if (!isIntegerIn(par, 3, 5) || !isIntegerIn(yards, 0, MAX_YARDS)) return null;

    const tee = cleanPoint(payload.tee);
    const holePosition = cleanPoint(payload.holePosition);
    if (!tee || !holePosition) return null;
    if (!Array.isArray(payload.balls) || payload.balls.length > MAX_BALLS) return null;

    const balls = payload.balls.map(cleanBall);
    if (balls.some(ball => !ball)) return null;
    const weather = { sky: cleanRanges(payload.sky, SKY_RANGES), wind: cleanRanges(payload.wind, WIND_RANGES) };
    if (hasInvalid(weather)) return null;
    return { seed, course: payload.course ?? null, hole, par, yards, tee, holePosition, balls, ...weather };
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

/**
 * @returns {Object|null} {turnId, playerId, aim} with aim in degrees right of the hole, or null when invalid
 */
function validateAim(payload) {
    if (!payload || !isValidId(payload.turnId) || !isValidId(payload.playerId)) return null;
    const { turnId, playerId, aim } = payload;
    if (typeof aim !== 'number' || !Number.isFinite(aim) || Math.abs(aim) > MAX_AIM_DEG) return null;
    return { turnId, playerId, aim };
}

/** Copies a short list of whole numbers; absent is null */
function cleanNumbers(list, min, max, { gaps = false } = {}) {
    if (list == null) return null;
    const isValid = Array.isArray(list) && list.length <= MAX_ROUND_HOLES && list.every(value => isIntegerIn(value, min, max) || (gaps && value === null));
    return isValid ? [...list] : INVALID;
}

function cleanRound(round) {
    if (round == null) return null;
    const { first, count } = round;
    const pars = cleanNumbers(round.pars ?? [], 3, 5);
    return isIntegerIn(first, 1, MAX_HOLE) && isIntegerIn(count, 1, MAX_ROUND_HOLES) && pars !== INVALID ? { first, count, pars } : INVALID;
}

function cleanStanding(entry) {
    if (!entry || typeof entry !== 'object' || !isValidId(entry.id) || typeof entry.name !== 'string') return null;
    const standing = {
        id: entry.id,
        name: entry.name.slice(0, MAX_TEXT_LENGTH),
        connected: entry.connected === true,
        mode: optionalText(entry.mode),
        strokes: optionalNumber(entry.strokes),
        total: optionalNumber(entry.total),
        toPar: optionalNumber(entry.toPar),
        ...(entry.scores == null ? {} : { scores: cleanNumbers(entry.scores, 1, 99, { gaps: true }) })
    };
    return hasInvalid(standing) ? null : standing;
}

/**
 * @returns {Object|null} A copy holding only the known game:update fields, or null when invalid
 */
function validateUpdate(payload) {
    if (!payload || typeof payload !== 'object' || !UPDATE_PHASES.has(payload.phase)) return null;
    const rawStandings = payload.standings ?? [];
    if (!Array.isArray(rawStandings) || rawStandings.length > MAX_STANDINGS) return null;
    const standings = rawStandings.map(cleanStanding);
    if (standings.some(standing => !standing)) return null;

    const update = {
        phase: payload.phase,
        hole: optionalNumber(payload.hole),
        par: optionalNumber(payload.par),
        turnId: optionalId(payload.turnId),
        turnPlayerId: optionalId(payload.turnPlayerId),
        turnPlayerName: optionalText(payload.turnPlayerName),
        club: optionalText(payload.club),
        swingKind: optionalText(payload.swingKind),
        yardsRemaining: optionalNumber(payload.yardsRemaining),
        ...(typeof payload.flag?.isIn === 'boolean' ? { flag: { isIn: payload.flag.isIn, canChoose: payload.flag.canChoose === true } } : {}),
        ...(payload.round == null ? {} : { round: cleanRound(payload.round) }),
        standings
    };
    return hasInvalid(update) ? null : update;
}

export { validateHole, validateBall, validateCamera, validateAim, validateUpdate, CAMERA_MODES, MAX_AIM_DEG };
