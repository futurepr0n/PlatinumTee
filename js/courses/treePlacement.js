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
