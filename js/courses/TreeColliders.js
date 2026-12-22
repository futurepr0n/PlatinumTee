// TreeColliders.js - Trunks the ball bounces off and leaves that slow it down
import { kindsOf, treeAt } from './treePlacement.js';

const CELL = 12;
const TRUNK_BOUNCE = 0.45;
const TRUNK_GRIP = 0.8; // Speed kept along the bark on a glancing hit
const SINK = 0.1; // Trees are drawn slightly into the ground

// Sizes for a tree one unit tall, matching the shapes in trees.js. Leaf drag is per unit travelled.
const SHAPES = {
    cypress: { trunk: 0.034, trunkTop: 0.75, low: 0.4, high: 0.96, reach: 0.31, drag: 0.15 },
    broadleaf: { trunk: 0.032, trunkTop: 0.55, low: 0.33, high: 0.94, reach: 0.32, drag: 0.17 },
    tallPine: { trunk: 0.02, trunkTop: 0.92, low: 0.52, high: 1, reach: 0.17, drag: 0.14 },
    palm: { trunk: 0.016, trunkTop: 0.88, low: 0.74, high: 1, reach: 0.24, drag: 0.1 },
    gorse: { trunk: 0, trunkTop: 0, low: 0, high: 1, reach: 0.95, drag: 0.6 },
    pine: { trunk: 0.021, trunkTop: 0.9, low: 0.1, high: 0.98, reach: 0.25, drag: 0.2, cone: true }
};

export class TreeColliders {
    /**
     * @param {number[]} trees - Flat x, z, height list
     * @param {Object} theme - Theme of the hole
     * @param {Function} heightAt - Ground height at x, z
     */
    constructor(trees, theme, heightAt) {
        const kinds = kindsOf(theme);
        this.cells = new Map();
        for (let i = 0; i < trees.length; i += 3) {
            const tree = treeAt(trees, i, theme);
            const shape = SHAPES[kinds[tree.variant]];
            const wide = (tree.wideX + tree.wideZ) / 2;
            this.insert({ ...tree, shape, base: heightAt(tree.x, tree.z) - SINK, trunk: shape.trunk * wide, reach: shape.reach * wide });
        }
    }

    /** Files a tree under every cell its crown can touch */
    insert(tree) {
        const cell = value => Math.floor(value / CELL);
        for (let c = cell(tree.x - tree.reach); c <= cell(tree.x + tree.reach); c++) {
            for (let r = cell(tree.z - tree.reach); r <= cell(tree.z + tree.reach); r++) {
                const key = `${c},${r}`;
                if (!this.cells.has(key)) this.cells.set(key, []);
                this.cells.get(key).push(tree);
            }
        }
    }

    near({ x, z }) {
        return this.cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? [];
    }

    /**
     * Moves the ball back out of a trunk it crossed this frame and slows it in leaves
     * @param {Object} from - Position before the frame
     * @param {Object} position - Position after the frame; changed on a trunk hit
     * @param {Object} velocity - Changed in place
     * @returns {string|null} 'trunk', 'leaves' or null
     */
    collide(from, position, velocity, ballRadius) {
        const close = new Set([...this.near(from), ...this.near(position)]);
        let first = null;
        for (const tree of close) {
            const at = trunkCrossing(tree, from, position, ballRadius);
            if (at !== null && (first === null || at < first.at)) first = { tree, at };
        }
        if (first) {
            bounceOffTrunk(first, from, position, velocity);
            return 'trunk';
        }

        let drag = 0;
        for (const tree of close) if (isInCrown(tree, position)) drag = Math.max(drag, tree.shape.drag);
        if (!drag) return null;
        const keep = Math.exp(-drag * Math.hypot(position.x - from.x, position.y - from.y, position.z - from.z));
        velocity.x *= keep;
        velocity.y *= keep;
        velocity.z *= keep;
        return 'leaves';
    }
}

/** Fraction of the frame at which the ball meets the trunk, or null; fast balls cross it within one frame */
function trunkCrossing(tree, from, to, ballRadius) {
    const [dx, dz] = [to.x - from.x, to.z - from.z];
    const [ox, oz] = [from.x - tree.x, from.z - tree.z];
    const toward = ox * dx + oz * dz;
    if (toward >= 0) return null; // Moving away, so a ball resting on the bark can leave
    const length = dx * dx + dz * dz;
    const gap = ox * ox + oz * oz - (tree.trunk + ballRadius) ** 2;
    if (!tree.trunk) return null;
    const root = toward * toward - length * gap;
    if (root < 0) return null;
    const at = Math.max(0, (-toward - Math.sqrt(root)) / length);
    if (at > 1) return null;
    const y = from.y + (to.y - from.y) * at - tree.base;
    return y <= tree.height * tree.shape.trunkTop ? at : null;
}

function bounceOffTrunk({ tree, at }, from, position, velocity) {
    position.x = from.x + (position.x - from.x) * at;
    position.y = from.y + (position.y - from.y) * at;
    position.z = from.z + (position.z - from.z) * at;
    const [ox, oz] = [position.x - tree.x, position.z - tree.z];
    const out = Math.hypot(ox, oz) || 1;
    const [nx, nz] = [ox / out, oz / out];
    const into = Math.min(0, velocity.x * nx + velocity.z * nz);
    velocity.x = (velocity.x - into * nx) * TRUNK_GRIP - into * TRUNK_BOUNCE * nx;
    velocity.z = (velocity.z - into * nz) * TRUNK_GRIP - into * TRUNK_BOUNCE * nz;
}

function isInCrown({ x, z, base, height, reach, shape }, position) {
    const up = (position.y - base) / height;
    if (up < shape.low || up > shape.high) return false;
    const through = (up - shape.low) / (shape.high - shape.low);
    const width = shape.cone ? 1 - through : Math.sqrt(1 - (2 * through - 1) ** 2);
    return Math.hypot(position.x - x, position.z - z) < reach * width;
}
