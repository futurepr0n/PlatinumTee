// random.js - Seeded random numbers so another browser can rebuild the same hole

const UINT32_RANGE = 4294967296;

/**
 * Creates a seeded generator (mulberry32)
 * @param {number} seed - Unsigned 32-bit integer
 * @returns {Function} Returns numbers in [0, 1), the same sequence for the same seed
 */
function createRandom(seed) {
    if (!Number.isInteger(seed) || seed < 0 || seed >= UINT32_RANGE) {
        throw new RangeError(`Seed must be an unsigned 32-bit integer, got ${seed}`);
    }

    let state = seed;
    return () => {
        state = (state + 0x6D2B79F5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / UINT32_RANGE;
    };
}

/**
 * Draws a fresh unsigned 32-bit seed
 * @returns {number} Integer in [0, 2^32)
 */
function randomSeed() {
    if (globalThis.crypto?.getRandomValues) {
        return globalThis.crypto.getRandomValues(new Uint32Array(1))[0];
    }
    return Math.floor(Math.random() * UINT32_RANGE);
}

export { createRandom, randomSeed };
