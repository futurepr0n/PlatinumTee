// weather.js - Live weather for the listed courses only, from Open-Meteo (CC BY 4.0, free for non-commercial use)
import { readingFrom } from '../js/weather/conditions.js';

const FRESH_MS = 10 * 60_000;
const USABLE_MS = 60 * 60_000; // An hour-old reading beats none while the service is down
const RETRY_MS = 2 * 60_000;
const PATIENCE_MS = 7000;
const FIELDS = 'temperature_2m,precipitation,weather_code,cloud_cover,visibility,wind_speed_10m,wind_direction_10m,wind_gusts_10m';

export function weatherUrl([latitude, longitude]) {
    return `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=${FIELDS}&wind_speed_unit=mph&timezone=auto`;
}

export class WeatherDesk {
    /**
     * @param {Function} loadPlaces - Resolves to a Map of course id to [latitude, longitude]
     */
    constructor(loadPlaces, { fetch = globalThis.fetch, now = Date.now } = {}) {
        Object.assign(this, { loadPlaces, fetch, now });
        this.readings = new Map();
        this.asking = new Map();
        this.failedAt = new Map();
    }

    /** @returns {Promise<Object|null>} null for an unknown course or when nothing usable is known */
    async read(courseId) {
        this.places ??= await this.loadPlaces();
        const place = this.places.get(courseId);
        if (!place) return null;

        const kept = this.readings.get(courseId);
        const age = kept ? this.now() - kept.at : Infinity;
        if (age < FRESH_MS) return kept.reading;

        const justFailed = this.now() - (this.failedAt.get(courseId) ?? -Infinity) < RETRY_MS;
        const latest = justFailed ? null : await this.ask(courseId, place);
        return latest ?? (age < USABLE_MS ? kept.reading : null);
    }

    ask(courseId, place) {
        if (!this.asking.has(courseId)) {
            this.asking.set(courseId, this.download(courseId, place).finally(() => this.asking.delete(courseId)));
        }
        return this.asking.get(courseId);
    }

    async download(courseId, place) {
        try {
            const response = await this.fetch(weatherUrl(place), { signal: AbortSignal.timeout(PATIENCE_MS) });
            const reading = response.ok ? readingFrom(await response.json()) : null;
            if (!reading) throw new Error(`unusable answer (HTTP ${response.status})`);
            this.readings.set(courseId, { reading, at: this.now() });
            this.failedAt.delete(courseId);
            return reading;
        } catch (error) {
            console.warn(`Weather for ${courseId} is unavailable: ${error.message}`);
            this.failedAt.set(courseId, this.now());
            return null;
        }
    }
}
