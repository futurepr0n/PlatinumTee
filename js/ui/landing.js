// landing.js - What a page address means, and the links the menu builds
import { normalizeRoomCode } from '../net/protocol.js';
import { isCourseId } from '../courses/courseId.js';
import { ROUND_LENGTHS } from '../courses/roundOptions.js';
import { conditionsQuery } from '../weather/conditions.js';

export function landingMode(search) {
    const params = new URLSearchParams(search);
    if (params.has('host')) return 'host';
    if (params.has('solo')) return 'solo';
    return 'landing';
}

export function joinPathFor(rawCode) {
    const code = normalizeRoomCode(rawCode);
    return code ? `controller.html?room=${code}` : null;
}

/** For a screen that only shows the game, such as a second home's TV */
export function watchPathFor(rawCode) {
    const code = normalizeRoomCode(rawCode);
    return code ? `watch.html?room=${code}` : null;
}

export function prefersJoinFirst(matchMedia) {
    return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}

const USUAL_LENGTH = 9;

/**
 * @param {string} search - Page query string
 * @returns {Object} {courseId, holes, firstHole}; courseId is null for generated holes
 */
export function roundFrom(search) {
    const params = new URLSearchParams(search);
    const courseId = params.get('course');
    const holes = Number(params.get('holes'));
    const firstHole = Number(params.get('hole'));
    return {
        courseId: isCourseId(courseId) ? courseId : null,
        holes: ROUND_LENGTHS.includes(holes) ? holes : USUAL_LENGTH,
        firstHole: Number.isInteger(firstHole) && firstHole >= 1 && firstHole <= 18 ? firstHole : 1
    };
}

export function roundPath(mode, { courseId = null, holes = 9, conditions } = {}) {
    return `index.html?${mode === 'host' ? 'host' : 'solo'}${courseId ? `&course=${courseId}` : ''}&holes=${holes}${conditionsQuery(conditions)}`;
}
