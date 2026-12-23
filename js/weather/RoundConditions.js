// RoundConditions.js - Carries the chosen conditions through a round and keeps live weather current
import { conditionsOnHole, describeReading } from './conditions.js';
import { loadWeather } from './liveWeather.js';

const REFRESH_MS = 10 * 60_000;

export class RoundConditions {
    /**
     * @param {Object} choice - From conditionsFrom
     * @param {Object} [course] - {id, at}; generated holes have none
     */
    constructor(choice, course = null, { load = loadWeather, now = Date.now } = {}) {
        Object.assign(this, { choice, course, load, now });
        this.reading = null;
        this.readAt = -Infinity;
    }

    get isLive() {
        return this.choice.mode === 'live';
    }

    /** Never throws: a round without its weather still starts */
    async refresh() {
        if (!this.isLive || !this.course || this.now() - this.readAt < REFRESH_MS) return;
        try {
            this.reading = await this.load(this.course.id);
            this.readAt = this.now();
        } catch (error) {
            console.warn('Live weather is unavailable', error);
        }
    }

    onHole(bearing = 0) {
        return conditionsOnHole(this.choice, { reading: this.reading, at: this.course?.at, bearing, now: this.now() });
    }

    /** Short line for the screen, empty unless live weather is in use */
    get note() {
        return this.isLive && this.reading ? describeReading(this.reading, this.now()) : '';
    }

    get failed() {
        return this.isLive && Boolean(this.course) && !this.reading; // Generated holes have no weather to wait for
    }
}
