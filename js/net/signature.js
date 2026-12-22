// signature.js - A name signed by hand, packed small enough to send with a player
export const SIGNATURE_WIDTH = 288; // The shape of the name box on the scorecard
export const SIGNATURE_HEIGHT = 64;
export const MAX_SIGNATURE_LENGTH = 1200;
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_';
const FORMAT = /^(?:[\w-]{3})+(?:\.(?:[\w-]{3})+)*$/; // Three characters a point, a dot between strokes
const LOOSEST_FIT = 6;

/** Drops the points a line can do without (Ramer-Douglas-Peucker) */
function simplify(points, tolerance) {
    if (points.length < 3) return points;
    const [ax, ay] = points[0], [bx, by] = points.at(-1);
    const length = Math.hypot(bx - ax, by - ay);
    let far = 0, at = 0;
    for (let i = 1; i < points.length - 1; i++) {
        const [x, y] = points[i];
        const off = length ? Math.abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / length : Math.hypot(x - ax, y - ay);
        if (off > far) [far, at] = [off, i];
    }
    if (far <= tolerance) return [points[0], points.at(-1)];
    return [...simplify(points.slice(0, at + 1), tolerance).slice(0, -1), ...simplify(points.slice(at), tolerance)];
}

const whole = (value, limit) => Math.max(0, Math.min(limit - 1, Math.round(value)));
const packPoint = ([x, y]) => {
    const column = whole(x, SIGNATURE_WIDTH);
    return DIGITS[column >> 6] + DIGITS[column & 63] + DIGITS[whole(y, SIGNATURE_HEIGHT)];
};

/**
 * @param {Array} strokes - Lists of [x, y] within the box
 * @returns {string|null} Null when there is nothing drawn or it holds too many separate strokes
 */
export function packSignature(strokes) {
    const drawn = strokes.filter(stroke => stroke.length);
    if (!drawn.length) return null;
    for (let tolerance = 0.5; tolerance <= LOOSEST_FIT; tolerance *= 1.5) {
        const packed = drawn.map(stroke => simplify(stroke, tolerance).map(packPoint).join('')).join('.');
        if (packed.length <= MAX_SIGNATURE_LENGTH) return packed;
    }
    return null;
}

/** @returns {Array|null} The strokes, or null for anything that is not a signature */
export function unpackSignature(packed) {
    if (typeof packed !== 'string' || packed.length > MAX_SIGNATURE_LENGTH || !FORMAT.test(packed)) return null;
    const strokes = packed.split('.').map(stroke => stroke.match(/.{3}/g).map(([a, b, c]) => [DIGITS.indexOf(a) * 64 + DIGITS.indexOf(b), DIGITS.indexOf(c)]));
    return strokes.flat().every(([x]) => x < SIGNATURE_WIDTH) ? strokes : null;
}

/** An SVG path through the points, rounded where they turn */
export function strokePath(points) {
    const [[x, y], ...rest] = points;
    if (!rest.length) return `M${x} ${y}h.1`;
    let d = `M${x} ${y}`;
    for (let i = 0; i < rest.length - 1; i++) {
        const [px, py] = rest[i], [nx, ny] = rest[i + 1];
        d += `Q${px} ${py} ${(px + nx) / 2} ${(py + ny) / 2}`;
    }
    const [ex, ey] = rest.at(-1);
    return `${d}L${ex} ${ey}`;
}
