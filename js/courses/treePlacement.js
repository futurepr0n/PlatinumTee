// treePlacement.js - Which tree stands where, shared by the picture and the ball
export const TREE_KINDS = Object.freeze({
    cypress: ['cypress', 'cypress', 'cypress', 'pine'],
    pine: ['pine', 'pine'],
    mixed: ['broadleaf', 'pine', 'broadleaf', 'broadleaf']
});

export const kindsOf = theme => TREE_KINDS[theme] ?? TREE_KINDS.mixed;

/**
 * Reads one tree from a hole's flat x, z, height list
 * @param {number} variants - How many shapes the hole's kind of tree has
 * @returns {Object} {x, z, height, variant, spin, wideX, wideZ}
 */
export function treeAt(trees, i, variants) {
    const [x, z, height] = [trees[i], trees[i + 1], trees[i + 2]];
    const spin = Math.abs(x * 12.9898 + z * 78.233) % (Math.PI * 2);
    return {
        x, z, height, spin,
        variant: Math.floor(Math.abs(x * 7.3 + z * 3.1)) % variants,
        wideX: height * (0.9 + 0.25 * Math.abs(Math.sin(spin * 3))),
        wideZ: height * (0.9 + 0.25 * Math.abs(Math.cos(spin * 5)))
    };
}
