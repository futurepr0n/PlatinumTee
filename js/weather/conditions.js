// conditions.js - The weather and time of day of a round: the player's choice, and what it means on one hole
import { sunPosition, momentOf, TIMES } from './sun.js';
import { rollHoleWind, WIND_LIMITS } from '../wind.js';

export const MODES = Object.freeze(['course', 'live', 'custom']);
/** cloud, rain and snow run 0 to 1; visibility is in metres */
export const SKIES = Object.freeze({
    clear: { cloud: 0.08, rain: 0, snow: 0, visibility: 40000 },
    cloudy: { cloud: 0.5, rain: 0, snow: 0, visibility: 30000 },
    overcast: { cloud: 1, rain: 0, snow: 0, visibility: 16000 },
    drizzle: { cloud: 1, rain: 0.35, snow: 0, visibility: 8000 },
    rain: { cloud: 1, rain: 0.9, snow: 0, visibility: 3500 },
    fog: { cloud: 0.9, rain: 0, snow: 0, visibility: 450 },
    snow: { cloud: 1, rain: 0, snow: 0.6, visibility: 3000 }
});
export const COMPASS = Object.freeze(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']);
export const WIND_SPEEDS = Object.freeze([0, 5, 10, 15, 20, 30]);
const CHANGES = 'varies';
const THICKEST_FOG = 250; // metres; a player must still see where to aim
const FAR_VIEW = 60000;
const TEMPERATE = Object.freeze([43, 0]); // Generated holes lie nowhere in particular

const DEFAULTS = Object.freeze({ mode: 'course', sky: 'clear', time: 'afternoon', wind: CHANGES, from: CHANGES });
const oneOf = (list, value, fallback) => (list.includes(value) ? value : fallback);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const turn = degrees => ((degrees % 360) + 360) % 360;

/** @returns {Object} {mode, sky, time, wind, from}; wind is a speed in mph or 'varies' */
export function conditionsFrom(search) {
    const params = new URLSearchParams(search);
    const speed = params.has('wind') ? Number(params.get('wind')) : NaN;
    return {
        mode: oneOf(MODES, params.get('weather'), DEFAULTS.mode),
        sky: oneOf(Object.keys(SKIES), params.get('sky'), DEFAULTS.sky),
        time: oneOf(TIMES, params.get('time'), DEFAULTS.time),
        wind: oneOf(WIND_SPEEDS, speed, DEFAULTS.wind),
        from: oneOf(COMPASS, params.get('from'), DEFAULTS.from)
    };
}

/** The part of a round's address that carries the choice; empty for the course's own look */
export function conditionsQuery({ mode, sky, time, wind, from } = DEFAULTS) {
    if (mode === 'live') return '&weather=live';
    if (mode !== 'custom') return '';
    return `&weather=custom&sky=${sky}&time=${time}${wind === CHANGES ? '' : `&wind=${wind}`}${from === CHANGES ? '' : `&from=${from}`}`;
}

const isDrizzle = code => code >= 51 && code <= 57;
const isRain = code => (code >= 61 && code <= 67) || (code >= 80 && code <= 82) || code >= 95;
const isSnow = code => (code >= 71 && code <= 77) || code === 85 || code === 86;
const isFog = code => code === 45 || code === 48;

/**
 * Turns the weather service's answer into a reading
 * @param {Object} body - Open-Meteo forecast with a `current` block; speeds in mph
 * @returns {Object|null} null when anything needed is missing
 */
export function readingFrom(body) {
    const now = body?.current;
    const numbers = [now?.temperature_2m, now?.precipitation, now?.weather_code, now?.cloud_cover, now?.wind_speed_10m, now?.wind_direction_10m];
    if (!numbers.every(Number.isFinite) || !Number.isFinite(body.utc_offset_seconds)) return null;

    const code = now.weather_code;
    const hourly = now.precipitation * 3600 / (now.interval > 0 ? now.interval : 900); // mm an hour
    const falling = hourly > 0 || isDrizzle(code) || isRain(code) || isSnow(code) ? clamp(0.25 + hourly / 8, isRain(code) || isSnow(code) ? 0.4 : 0.25, 1) : 0;
    const snows = isSnow(code) || (falling > 0 && now.temperature_2m < 0 && !isRain(code));
    const seen = Number.isFinite(now.visibility) ? now.visibility : 20000;
    return {
        code,
        cloud: clamp(now.cloud_cover / 100, 0, 1),
        rain: snows ? 0 : falling,
        snow: snows ? falling : 0,
        visibility: clamp(isFog(code) ? Math.min(seen, 900) : seen, THICKEST_FOG, FAR_VIEW),
        temperature: now.temperature_2m,
        speed: clamp(now.wind_speed_10m, 0, WIND_LIMITS.strongest),
        gust: clamp(Number.isFinite(now.wind_gusts_10m) ? now.wind_gusts_10m : now.wind_speed_10m, 0, WIND_LIMITS.strongest * 1.5),
        from: turn(now.wind_direction_10m),
        utcOffset: body.utc_offset_seconds
    };
}

export function skyName({ code, cloud, rain, snow }) {
    if (code >= 95) return 'Thunderstorm';
    if (snow > 0) return 'Snow';
    if (rain > 0) return rain > 0.45 ? 'Rain' : 'Light rain';
    if (isFog(code)) return 'Fog';
    if (cloud > 0.85) return 'Overcast';
    if (cloud > 0.25) return 'Partly cloudy';
    return 'Clear';
}

/** For example "Partly cloudy, 5 °C, 1:15 PM there" */
export function describeReading(reading, now = Date.now()) {
    const time = new Date(now + reading.utcOffset * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
    return `${skyName(reading)}, ${Math.round(reading.temperature)} °C, ${time} there`;
}

/**
 * @param {number} from - Compass degrees the wind comes from
 * @param {number} bearing - Compass degrees from tee to green
 * @returns {Object} Wind as the game uses it: direction it blows toward, 0 being straight down the hole
 */
export function windOnHole({ from, speed, gust }, bearing) {
    return { direction: Math.round(turn(from + 180 - bearing)) % 360, speed: Math.round(speed), ...(gust > speed ? { gust: Math.min(WIND_LIMITS.strongest, Math.round(gust)) } : {}) };
}

/**
 * What the choice means on one hole
 * @param {Object} choice - From conditionsFrom
 * @param {Object} options
 * @param {Object|null} options.reading - Live weather; without it a live round uses the course's own look
 * @param {Array} [options.at] - [latitude, longitude]
 * @param {number} [options.bearing] - Compass degrees from tee to green
 * @returns {Object} {sky, wind}; sky is null for the course's own look, wind is null when it should be rolled as usual
 */
export function conditionsOnHole(choice, { reading = null, at = TEMPERATE, bearing = 0, now = Date.now(), random = Math.random } = {}) {
    const isLive = choice.mode === 'live' && reading !== null;
    if (!isLive && choice.mode !== 'custom') return { sky: null, wind: null };

    const { azimuth, elevation } = sunPosition(isLive ? now : momentOf(choice.time, ...at, now), ...at);
    const { cloud, rain, snow, visibility } = isLive ? reading : SKIES[choice.sky];
    const sky = { azimuth: turn(azimuth - bearing), elevation, cloud, rain, snow, visibility };
    if (isLive) return { sky, wind: windOnHole(reading, bearing) };

    if (choice.wind === CHANGES && choice.from === CHANGES) return { sky, wind: null };
    const rolled = rollHoleWind(null, random);
    const speed = choice.wind === CHANGES ? Math.max(4, rolled.speed) : choice.wind;
    const gust = Math.round(speed * (1 + WIND_LIMITS.gustSpeedFraction));
    return { sky, wind: choice.from === CHANGES ? { direction: rolled.direction, speed, gust } : windOnHole({ from: COMPASS.indexOf(choice.from) * 45, speed, gust }, bearing) };
}
