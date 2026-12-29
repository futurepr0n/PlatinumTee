// treePlacement.js - Which tree stands where, shared by the picture and the ball
export const TREE_KINDS = Object.freeze({
    cypress: ['cypress', 'cypress', 'cypress', 'pine'],
    pine: ['pine', 'pine'],
    spruce: ['pine', 'pine', 'pine'],
    mixed: ['broadleaf', 'pine', 'broadleaf', 'broadleaf'],
    florida: ['palm', 'broadleaf', 'tallPine', 'palm', 'broadleaf'],
    tropical: ['palm', 'broadleaf', 'palm', 'broadleaf'],
    cape: ['broadleaf', 'cypress', 'tallPine', 'broadleaf', 'tallPine'], // Gums, wind-bent cypress and stone pines
    georgia: ['tallPine', 'tallPine', 'broadleaf', 'tallPine']
});
const SHRUB_BELOW = 1.75; // units; the surveys count anything lower as a bush

/**
 * @param {Object} theme - From themes.js
 * @returns {string[]} Shapes in use; a theme's shrub is always last
 */
export function kindsOf({ tree, shrub }) {
    const kinds = TREE_KINDS[tree] ?? TREE_KINDS.mixed;
    return shrub ? [...kinds, shrub] : kinds;
}

/**
 * Reads one tree from a hole's flat x, z, height list
 * @param {Object} theme - Theme of the hole
 * @returns {Object} {x, z, height, variant, spin, wideX, wideZ}
 */
export function treeAt(trees, i, theme) {
    const [x, z, height] = [trees[i], trees[i + 1], trees[i + 2]];
    const spin = Math.abs(x * 12.9898 + z * 78.233) % (Math.PI * 2);
    const kinds = kindsOf(theme);
    const isShrub = Boolean(theme.shrub) && height < SHRUB_BELOW;
    const wide = isShrub ? Math.max(height, 1) : height;
    return {
        x, z, height, spin,
        variant: isShrub ? kinds.length - 1 : Math.floor(Math.abs(x * 7.3 + z * 3.1)) % (kinds.length - (theme.shrub ? 1 : 0)),
        wideX: wide * (0.9 + 0.25 * Math.abs(Math.sin(spin * 3))),
        wideZ: wide * (0.9 + 0.25 * Math.abs(Math.cos(spin * 5)))
    };
}

const BESIDE_PLAY = 22; // units from the line of play; further trees are hidden in the light look
const STAND_LENGTH = 120; // Shorter stands hide more but cost more draw calls
const OUTER_STAND = 80;
const REVEAL_WITHIN = 45;

function distanceToLine(line, x, z) {
    let nearest = Infinity;
    for (let i = 1; i < line.length; i++) {
        const [ax, az] = line[i - 1], [dx, dz] = [line[i][0] - ax, line[i][1] - az];
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        nearest = Math.min(nearest, Math.hypot(ax + dx * t - x, az + dz * t - z));
    }
    return nearest;
}

/**
 * Splits trees into stands along the hole, so only those in view are drawn
 * @param {Array} trees - From treeAt
 * @param {Array} [lines] - Lines of play; when given, trees far from them all go in stands marked outer
 * @returns {Array} Stands of {members, outer}
 */
export function standsOf(trees, lines = null) {
    const stands = new Map();
    for (const tree of trees) {
        const outer = Boolean(lines) && lines.every(line => distanceToLine(line, tree.x, tree.z) > BESIDE_PLAY);
        const key = outer ? `${Math.floor(tree.x / OUTER_STAND)},${Math.floor(tree.z / OUTER_STAND)}` : Math.floor(tree.z / STAND_LENGTH);
        if (!stands.has(key)) stands.set(key, { members: [], outer });
        stands.get(key).members.push(tree);
    }
    return [...stands.values()];
}

/** The ball can hit outer trees, so they appear before play reaches them */
export function isRevealed({ members }, { x, z }) {
    return members.some(tree => Math.hypot(tree.x - x, tree.z - z) < REVEAL_WITHIN);
}
