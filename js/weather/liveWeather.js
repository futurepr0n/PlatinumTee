// liveWeather.js - Asks our own server for a course's weather; it keeps recent answers, so the weather service is spared
import { isCourseId } from '../courses/courseId.js';

const PATIENCE_MS = 9000;

/** @returns {Promise<Object>} A reading from conditions.js */
export async function loadWeather(courseId) {
    if (!isCourseId(courseId)) throw new Error('Unknown course');
    const response = await fetch(new URL(`../../weather/${courseId}.json`, import.meta.url), { signal: AbortSignal.timeout(PATIENCE_MS) });
    if (!response.ok) throw new Error(`No weather for ${courseId} (HTTP ${response.status})`);
    return response.json();
}
