// roundLoader.js - Loads what a round needs: its holes and its weather
import { findCourse, loadHole } from './courses/courseStore.js';
import { RoundConditions } from './weather/RoundConditions.js';

/**
 * @param {Object} choice - {courseId, holes, firstHole, conditions}; courseId is null for generated holes
 * @returns {Promise<Object>} {course, realHoles, conditions, firstHole, totalHoles}; course and realHoles are null for generated holes
 */
export async function loadRound({ courseId, holes, firstHole = 1, conditions: choice }) {
    if (!courseId) return { course: null, realHoles: null, conditions: new RoundConditions(choice), firstHole: 1, totalHoles: holes };

    const course = await findCourse(courseId);
    if (!course) throw new Error(`Unknown course ${courseId}`);
    const start = Math.min(firstHole, course.holes.length);
    const conditions = new RoundConditions(choice, course);
    const [realHoles] = await Promise.all([loadHoles(course, start, holes), conditions.refresh()]);
    return { course, realHoles, conditions, firstHole: start, totalHoles: realHoles.size };
}

/** @returns {Promise<Map>} Hole number to HoleModel */
export async function loadHoles(course, first, count) {
    const numbers = course.holes.map(hole => hole.number).slice(first - 1, first - 1 + count);
    const models = await Promise.all(numbers.map(number => loadHole(course.id, number)));
    return new Map(models.map(model => [model.number, model]));
}
