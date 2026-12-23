// roundOptions.js - The round lengths on offer, and what can follow a finished round
import { isCourseId } from './courseId.js';

export const ROUND_LENGTHS = Object.freeze([3, 6, 9, 18]);
export const FULL_ROUND = 18;

/** The course without a map; its holes are made up as they are played */
export const GENERATED = Object.freeze({
    id: null,
    name: 'Open Country',
    location: 'New holes every round',
    blurb: 'Freshly generated parkland. No two rounds are the same.',
    holes: []
});

/**
 * @param {Object|null} round - {first, count} just finished
 * @param {number} [courseHoles] - Holes on the course
 * @returns {number[]} How many more holes can be added to the same card; empty after the last hole
 */
export function moreHoles(round, courseHoles = FULL_ROUND) {
    if (!round) return [];
    const left = Math.min(courseHoles || FULL_ROUND, FULL_ROUND) - (round.first + round.count - 1);
    if (left <= 0) return [];
    return [...new Set([...ROUND_LENGTHS.filter(count => count < left), left])];
}

/**
 * What the captain or the host chose after a round, checked
 * @returns {Object|null} {action: 'more', holes} or {action: 'course', courseId, holes}
 */
export function validateNext(payload) {
    if (!payload || typeof payload !== 'object') return null;
    const { action, holes, courseId } = payload;
    if (action === 'more') return Number.isInteger(holes) && holes >= 1 && holes < FULL_ROUND ? { action, holes } : null;
    if (action !== 'course' || !ROUND_LENGTHS.includes(holes) || !(courseId === null || isCourseId(courseId))) return null;
    return { action, courseId, holes };
}
