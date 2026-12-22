// surfaceMask.js - Paints surface polygons into a small texture the ground shader sharpens
const PIXEL_UNITS = 0.25;
const SUB_ROWS = 3;
const MAX_SIZE = 2048;
export const CHANNEL = Object.freeze({ fairway: 0, green: 1, bunker: 2, path: 3 });

function fillRings(data, width, height, toPixel, rings, channel, clears = []) {
    const edges = [];
    let top = Infinity, bottom = -Infinity;
    for (const ring of rings) {
        for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
            const [ax, ay] = toPixel(ring[j], ring[j + 1]);
            const [bx, by] = toPixel(ring[i], ring[i + 1]);
            top = Math.min(top, ay);
            bottom = Math.max(bottom, ay);
            if (ay !== by) edges.push(ay < by ? [ax, ay, bx, by] : [bx, by, ax, ay]);
        }
    }
    const cover = new Float32Array(width);
    for (let y = Math.max(0, Math.floor(top)); y < Math.min(height, Math.ceil(bottom)); y++) {
        let first = width, last = -1;
        for (let sub = 0; sub < SUB_ROWS; sub++) {
            const middle = y + (sub + 0.5) / SUB_ROWS;
            const crossings = [];
            for (const [ax, ay, bx, by] of edges) if (ay <= middle && by > middle) crossings.push(ax + (bx - ax) * (middle - ay) / (by - ay));
            crossings.sort((a, b) => a - b);
            for (let k = 0; k + 1 < crossings.length; k += 2) {
                const from = Math.max(0, crossings[k]), to = Math.min(width, crossings[k + 1]);
                if (to <= from) continue;
                first = Math.min(first, Math.floor(from));
                last = Math.max(last, Math.ceil(to) - 1);
                for (let x = Math.floor(from); x < to; x++) cover[x] += (Math.min(to, x + 1) - Math.max(from, x)) / SUB_ROWS;
            }
        }
        for (let x = first; x <= last; x++) {
            const share = Math.min(1, cover[x]);
            const at = (y * width + x) * 4;
            for (const clear of clears) data[at + clear] *= 1 - share;
            data[at + channel] += (255 - data[at + channel]) * share;
            cover[x] = 0;
        }
    }
}

function strokePath(points, halfWidth) {
    const quads = [];
    for (let i = 2; i < points.length; i += 2) {
        const [ax, az, bx, bz] = [points[i - 2], points[i - 1], points[i], points[i + 1]];
        const length = Math.hypot(bx - ax, bz - az) || 1;
        const nx = -(bz - az) / length * halfWidth, nz = (bx - ax) / length * halfWidth;
        quads.push([ax + nx, az + nz, bx + nx, bz + nz, bx - nx, bz - nz, ax - nx, az - nz]);
    }
    return quads;
}

/** Soft edges let the shader place a clean boundary between pixels */
function blur(data, width, height) {
    const pass = (count, length, step, stride) => {
        const line = new Uint8Array(length);
        for (let n = 0; n < count; n++) {
            for (let channel = 0; channel < 4; channel++) {
                const start = n * stride + channel;
                for (let i = 0; i < length; i++) line[i] = data[start + i * step];
                for (let i = 0; i < length; i++) {
                    data[start + i * step] = (line[Math.max(0, i - 1)] + line[i] * 2 + line[Math.min(length - 1, i + 1)]) >> 2;
                }
            }
        }
    };
    for (let i = 0; i < 2; i++) {
        pass(height, width, 4, width * 4);
        pass(width, height, width * 4, 4);
    }
}

/**
 * @param {Object} hole - HoleModel or a generated hole with bounds, areas and paths
 * @returns {Object} {data, width, height}: RGBA = fairway, green, bunker, path
 */
export function paintSurfaces({ bounds, areas, paths }) {
    const spanX = bounds.maxX - bounds.minX, spanZ = bounds.maxZ - bounds.minZ;
    const width = Math.min(MAX_SIZE, Math.ceil(spanX / PIXEL_UNITS)), height = Math.min(MAX_SIZE, Math.ceil(spanZ / PIXEL_UNITS));
    const data = new Uint8Array(width * height * 4);
    const toPixel = (x, z) => [(x - bounds.minX) / spanX * width, (z - bounds.minZ) / spanZ * height];
    const paint = (rings, channel, clears) => fillRings(data, width, height, toPixel, rings, channel, clears);

    for (const path of paths) for (const quad of strokePath(path, 0.8)) paint([quad], CHANNEL.path);
    for (const rings of [...areas.fairway, ...areas.tee]) paint(rings, CHANNEL.fairway, [CHANNEL.path]);
    for (const rings of areas.bunker) paint(rings, CHANNEL.bunker, [CHANNEL.fairway, CHANNEL.path]);
    for (const rings of areas.green) paint(rings, CHANNEL.green, [CHANNEL.fairway, CHANNEL.bunker, CHANNEL.path]);
    blur(data, width, height);
    return { data, width, height };
}
