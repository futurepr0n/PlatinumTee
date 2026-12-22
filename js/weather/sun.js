// sun.js - Where the real sun stands for a place and moment, and when a time of day comes round there
const RAD = Math.PI / 180;
const DAY_MS = 86400000;
const J2000 = Date.UTC(2000, 0, 1, 12);
const STEP_MS = 4 * 60000;
const LOW_SUN = 5; // degrees up at sunrise and sunset; lower than this the course is all shadow
const MID_SUN = 30;

/**
 * Low-precision solar position, good to about a tenth of a degree
 * @param {Date|number} when
 * @returns {Object} {azimuth, elevation} in degrees; azimuth is clockwise from true north
 */
export function sunPosition(when, latitude, longitude) {
    const days = (Number(when) - J2000) / DAY_MS;
    const meanLongitude = 280.46 + 0.9856474 * days;
    const anomaly = (357.528 + 0.9856003 * days) * RAD;
    const ecliptic = (meanLongitude + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * RAD;
    const tilt = (23.439 - 0.0000004 * days) * RAD;
    const rightAscension = Math.atan2(Math.cos(tilt) * Math.sin(ecliptic), Math.cos(ecliptic));
    const declination = Math.asin(Math.sin(tilt) * Math.sin(ecliptic));
    const siderealDegrees = 280.46062 + 360.98564737 * days + longitude;
    const hour = siderealDegrees * RAD - rightAscension;
    const lat = latitude * RAD;

    const elevation = Math.asin(Math.sin(lat) * Math.sin(declination) + Math.cos(lat) * Math.cos(declination) * Math.cos(hour));
    const azimuth = Math.atan2(-Math.sin(hour), Math.tan(declination) * Math.cos(lat) - Math.sin(lat) * Math.cos(hour));
    return { azimuth: (azimuth / RAD + 360) % 360, elevation: elevation / RAD };
}

export const TIMES = Object.freeze(['sunrise', 'morning', 'midday', 'afternoon', 'sunset', 'night']);

/**
 * The moment of today when the sun stands where a time of day has it
 * @param {string} time - One of TIMES
 * @returns {number} Epoch milliseconds
 */
export function momentOf(time, latitude, longitude, now = Date.now()) {
    const localMidnight = Math.floor((now + longitude / 360 * DAY_MS) / DAY_MS) * DAY_MS - longitude / 360 * DAY_MS;
    const day = Array.from({ length: DAY_MS / STEP_MS }, (_, i) => localMidnight + i * STEP_MS)
        .map(at => ({ at, up: sunPosition(at, latitude, longitude).elevation }));
    const noon = day.reduce((best, step) => (step.up > best.up ? step : best));
    if (time === 'midday') return noon.at;
    if (time === 'night') return localMidnight;

    const wanted = time === 'sunrise' || time === 'sunset' ? Math.min(LOW_SUN, noon.up * 0.5) : Math.min(MID_SUN, noon.up * 0.65);
    const isMorning = time === 'sunrise' || time === 'morning';
    const half = day.filter(({ at }) => (isMorning ? at <= noon.at : at >= noon.at));
    return half.reduce((best, step) => (Math.abs(step.up - wanted) < Math.abs(best.up - wanted) ? step : best)).at;
}
