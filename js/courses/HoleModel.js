// HoleModel.js - Ground height, surfaces, bounds and aim line of one hole; no rendering
const AIM_AHEAD_UNITS = 30;
const PIN_IN_REACH_UNITS = 105;
const TEE_RADIUS = 2.5;

function decodeHeights({ data, step }) {
    const bytes = Uint8Array.from(atob(data), character => character.charCodeAt(0));
    const view = new DataView(bytes.buffer);
    return Float32Array.from({ length: bytes.length / 2 }, (_, i) => view.getInt16(i * 2, true) * step);
}

/** Even-odd test over flat [x, z, x, z, ...] rings, so inner rings cut holes */
export function insideRings(rings, x, z) {
    let inside = false;
    for (const ring of rings) {
        for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
            const zi = ring[i + 1], zj = ring[j + 1];
            if ((zi > z) !== (zj > z) && x < (ring[j] - ring[i]) * (z - zi) / (zj - zi) + ring[i]) inside = !inside;
        }
    }
    return inside;
}

export function circleRing(x, z, radius, segments = 28) {
    return Array.from({ length: segments }, (_, i) => i / segments * Math.PI * 2)
        .flatMap(angle => [x + Math.cos(angle) * radius, z + Math.sin(angle) * radius]);
}

function withBox(rings) {
    const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    for (let i = 0; i < rings[0].length; i += 2) {
        box.minX = Math.min(box.minX, rings[0][i]);
        box.maxX = Math.max(box.maxX, rings[0][i]);
        box.minZ = Math.min(box.minZ, rings[0][i + 1]);
        box.maxZ = Math.max(box.maxZ, rings[0][i + 1]);
    }
    return { rings, ...box };
}

/** Height grid whose triangles match the rendered mesh, so the ball sits on what you see */
export class HeightGrid {
    constructor({ minX, minZ, columns, rows, spacing, heights }) {
        Object.assign(this, { minX, minZ, columns, rows, spacing, heights });
    }

    static decode(packed, origin = packed) {
        return new HeightGrid({ ...packed, minX: origin.minX, minZ: origin.minZ, heights: decodeHeights(packed) });
    }

    at(x, z) {
        const { columns, rows, heights } = this;
        const gx = Math.min(columns - 1.0001, Math.max(0, (x - this.minX) / this.spacing));
        const gz = Math.min(rows - 1.0001, Math.max(0, (z - this.minZ) / this.spacing));
        const c = Math.floor(gx), r = Math.floor(gz);
        const u = gx - c, v = gz - r;
        const i = r * columns + c;
        const topRight = heights[i + 1], bottomLeft = heights[i + columns];
        if (u + v <= 1) return heights[i] + (topRight - heights[i]) * u + (bottomLeft - heights[i]) * v;
        const corner = heights[i + columns + 1];
        return corner + (bottomLeft - corner) * (1 - u) + (topRight - corner) * (1 - v);
    }
}

const NORMAL_REACH = 0.75;

/** Unit normal of any height function */
export function normalFrom(heightAt, x, z) {
    const slopeX = (heightAt(x + NORMAL_REACH, z) - heightAt(x - NORMAL_REACH, z)) / (2 * NORMAL_REACH);
    const slopeZ = (heightAt(x, z + NORMAL_REACH) - heightAt(x, z - NORMAL_REACH)) / (2 * NORMAL_REACH);
    const length = Math.hypot(slopeX, 1, slopeZ);
    return { x: -slopeX / length, y: 1 / length, z: -slopeZ / length };
}

export class HoleModel {
    /**
     * @param {Object} data - One hole-N.json file from tools/course-builder
     */
    constructor(data) {
        this.course = data.course;
        this.theme = data.theme;
        this.number = data.number;
        this.par = data.par;
        this.yards = data.yards;
        this.bearing = data.bearing; // Compass degrees from tee to green
        this.line = data.line;
        this.bounds = data.bounds;
        this.pin = { x: data.pin[0], z: data.pin[1] };
        this.areas = data.areas;
        this.paths = data.paths;
        this.trees = data.trees;
        this.farTrees = data.farTrees;
        this.seaLevel = data.seaLevel;
        this.waterLevels = data.waterLevels;
        this.horizon = data.horizon;
        this.buildings = data.buildings;
        this.bridges = data.bridges;
        this.grid = HeightGrid.decode(data.heights, data.bounds);
        this.far = HeightGrid.decode(data.far);
        this.boxed = Object.fromEntries(Object.entries(data.areas).map(([kind, list]) => [kind, list.map(withBox)]));
    }

    heightAt(x, z) {
        return this.grid.at(x, z);
    }

    normalAt(x, z) {
        return normalFrom((px, pz) => this.grid.at(px, pz), x, z);
    }

    isIn(kind, x, z) {
        return this.boxed[kind].some(area => x >= area.minX && x <= area.maxX && z >= area.minZ && z <= area.maxZ
            && insideRings(area.rings, x, z));
    }

    surfaceAt(x, z) {
        if (this.isIn('green', x, z)) return 'green';
        if (this.isIn('bunker', x, z)) return 'bunker';
        if (this.isIn('water', x, z)) return 'water';
        if (this.isIn('fairway', x, z) || this.isIn('tee', x, z) || Math.hypot(x, z) < TEE_RADIUS) return 'fairway';
        if (Number.isFinite(this.seaLevel) && this.grid.at(x, z) < this.seaLevel) return 'water';
        return 'rough';
    }

    /** @returns {number|null} Height of the water here, or null on land */
    waterLevelAt(x, z) {
        if (this.surfaceAt(x, z) !== 'water') return null;
        const pond = this.boxed.water.findIndex(area => insideRings(area.rings, x, z));
        return Math.max(this.waterLevels?.[pond] ?? this.seaLevel ?? -Infinity, this.grid.at(x, z));
    }

    isOutOfBounds({ x, z }) {
        const { minX, maxX, minZ, maxZ } = this.bounds;
        return x < minX || x > maxX || z < minZ || z > maxZ;
    }

    /**
     * Where a sensible shot points: the pin when it is in reach, otherwise the next corner of the hole
     */
    aimPointFrom({ x, z }) {
        const { line, pin } = this;
        if (line.length < 3 || Math.hypot(pin.x - x, pin.z - z) <= PIN_IN_REACH_UNITS) return pin;

        let best = { off: Infinity, along: 0 };
        let start = 0;
        const reached = [0];
        for (let i = 1; i < line.length; i++) {
            const [ax, az] = line[i - 1], [bx, bz] = line[i];
            const length = Math.hypot(bx - ax, bz - az);
            const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / (length * length || 1)));
            const off = Math.hypot(ax + (bx - ax) * t - x, az + (bz - az) * t - z);
            if (off < best.off) best = { off, along: start + t * length };
            start += length;
            reached.push(start);
        }
        for (let i = 1; i < line.length - 1; i++) {
            if (reached[i] > best.along + AIM_AHEAD_UNITS) return { x: line[i][0], z: line[i][1] };
        }
        return pin;
    }
}
