// courseStore.js - Loads prebuilt course files; the game never calls a map service
import { HoleModel } from './HoleModel.js';
import { isCourseId } from './courseId.js';

const BASE = new URL('../../courses/', import.meta.url);
const holes = new Map();
let index = null;

async function loadJson(path) {
    const response = await fetch(new URL(path, BASE));
    if (!response.ok) throw new Error(`Could not load ${path} (HTTP ${response.status})`);
    return response.json();
}

function remember(load, forget) {
    const loading = load();
    loading.catch(forget); // A failed download may be tried again
    return loading;
}

export function loadCourses() {
    index ??= remember(async () => (await loadJson('index.json')).courses, () => { index = null; });
    return index;
}

export async function findCourse(id) {
    return isCourseId(id) ? (await loadCourses()).find(course => course.id === id) ?? null : null;
}

const credits = new Map();

/** Who surveyed the land, or an empty string until the course list has loaded */
export function creditOf(id) {
    if (!credits.size) loadCourses().then(courses => courses.forEach(course => credits.set(course.id, course.credit))).catch(() => {});
    return credits.get(id) ?? '';
}

export async function loadCourseMap(id) {
    if (!isCourseId(id)) throw new Error('Unknown course');
    return loadJson(`${id}/map.json`);
}

/**
 * Keeps trying a hole while it is still wanted, so one dropped connection does not leave a watcher on the old one
 * @returns {Promise<HoleModel|null>} null once it is no longer wanted
 */
export async function loadHoleWhile(isWanted, id, number, { load = loadHole, delay = 2000 } = {}) {
    while (isWanted()) {
        try {
            const hole = await load(id, number);
            return isWanted() ? hole : null;
        } catch (error) {
            console.warn('Could not load the hole, trying again', error);
            await new Promise(resolve => setTimeout(resolve, delay));
        }
    }
    return null;
}

export function loadHole(id, number) {
    if (!isCourseId(id) || !Number.isInteger(number) || number < 1) return Promise.reject(new Error('Unknown hole'));
    const key = `${id}/hole-${number}.json`;
    if (!holes.has(key)) holes.set(key, remember(async () => new HoleModel(await loadJson(key)), () => holes.delete(key)));
    return holes.get(key);
}
