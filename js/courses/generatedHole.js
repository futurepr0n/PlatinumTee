// generatedHole.js - Gives a seeded layout the same shape as a real hole, so both draw the same way
import { createRandom } from '../random.js';
import { HeightGrid, circleRing } from './HoleModel.js';

const HALF_WIDTH = 100;
const BEHIND_TEE = 45;
const BEYOND_GREEN = 75;
const SPACING = 1.5;
const FAIRWAY_HALF_WIDTH = 16;
const FAIRWAY_START = 45;
const FAR_SPACING = 40;
const FAR_CELLS = 48;

/** Fairway ribbon from short of the tee to the green, with gently wandering edges */
export function fairwayRing({ x: holeX, z: holeZ }, seed = 0) {
    const from = Math.min(FAIRWAY_START, -holeZ * 0.55);
    const left = [], right = [];
    const steps = 28;
    for (let i = 0; i <= steps; i++) {
        const z = -(from + (-holeZ - from) * i / steps);
        const middle = holeX * z / holeZ;
        const taper = Math.min(1, 0.45 + i / 5);
        const phase = seed % 1000;
        left.push(middle - (FAIRWAY_HALF_WIDTH + 3 * Math.sin(z * 0.045 + phase)) * taper, z);
        right.unshift(middle + (FAIRWAY_HALF_WIDTH + 3 * Math.sin(z * 0.052 + phase * 1.7)) * taper, z);
    }
    return [...left, ...right];
}

export function generatedHole({ holePosition, trees, bunkers, seed = 0 }, heightAt, greenRadius) {
    const bounds = { minX: -HALF_WIDTH, maxX: HALF_WIDTH, minZ: Math.floor(holePosition.z - BEYOND_GREEN), maxZ: 0 };
    bounds.maxZ = bounds.minZ + Math.ceil((BEHIND_TEE - bounds.minZ) / SPACING) * SPACING;
    bounds.maxX = bounds.minX + Math.ceil(2 * HALF_WIDTH / SPACING) * SPACING;
    const columns = Math.round((bounds.maxX - bounds.minX) / SPACING) + 1, rows = Math.round((bounds.maxZ - bounds.minZ) / SPACING) + 1;
    const heights = new Float32Array(columns * rows);
    for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) {
        heights[r * columns + c] = heightAt(bounds.minX + c * SPACING, bounds.minZ + r * SPACING);
    }

    // Rolling country beyond the hole
    const centreZ = (bounds.minZ + bounds.maxZ) / 2;
    const far = { minX: -FAR_SPACING * (FAR_CELLS - 1) / 2, minZ: centreZ - FAR_SPACING * (FAR_CELLS - 1) / 2, columns: FAR_CELLS, rows: FAR_CELLS, spacing: FAR_SPACING };
    far.heights = Float32Array.from({ length: FAR_CELLS * FAR_CELLS }, (_, i) => {
        const x = far.minX + (i % FAR_CELLS) * FAR_SPACING, z = far.minZ + Math.floor(i / FAR_CELLS) * FAR_SPACING;
        const away = Math.max(0, Math.hypot(x, Math.max(0, Math.abs(z - centreZ) - (bounds.maxZ - bounds.minZ) / 2)) - 130);
        const roll = 0.5 + 0.5 * Math.sin(x * 0.009 + seed % 97) * Math.cos(z * 0.008 + seed % 53);
        return Math.min(70, away * 0.09) * roll;
    });

    const random = createRandom((seed ^ 0x5f3759df) >>> 0);
    const farTrees = [];
    for (let i = 0; i < 420; i++) {
        const angle = random() * Math.PI * 2, out = 1.06 + random() * 0.9;
        const x = Math.cos(angle) * out * bounds.maxX * 1.45, z = centreZ + Math.sin(angle) * out * (bounds.maxZ - bounds.minZ) * 0.72;
        if (x > bounds.minX && x < bounds.maxX && z > bounds.minZ && z < bounds.maxZ) continue;
        farTrees.push(x, z, 7 + random() * 6);
    }

    return {
        farTrees,
        theme: 'parkland',
        bounds,
        grid: new HeightGrid({ minX: bounds.minX, minZ: bounds.minZ, columns, rows, spacing: SPACING, heights }),
        far: new HeightGrid(far),
        heightAt(x, z) { return this.grid.at(x, z); },
        pin: { x: holePosition.x, z: holePosition.z },
        paths: [],
        trees: trees.flatMap(({ x, z, height }) => [x, z, height]),
        areas: {
            fairway: [[fairwayRing(holePosition, seed)]],
            green: [[circleRing(holePosition.x, holePosition.z, greenRadius, 48)]],
            tee: [[[-3, -3, 3, -3, 3, 3, -3, 3]]],
            bunker: bunkers.map(({ x, z, size }) => [circleRing(x, z, size)]),
            water: []
        }
    };
}
