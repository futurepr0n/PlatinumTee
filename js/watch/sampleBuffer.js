// sampleBuffer.js - Plays one player's streamed ball samples a little behind live

const DEFAULT_DELAY_MS = 100;
const DEFAULT_MAX_SAMPLES = 600;

const isFiniteNumber = value => typeof value === 'number' && Number.isFinite(value);

function isSample(sample) {
    return Boolean(sample)
        && Number.isInteger(sample.seq) && sample.seq >= 0
        && isFiniteNumber(sample.t)
        && isFiniteNumber(sample.x) && isFiniteNumber(sample.y) && isFiniteNumber(sample.z);
}

const restingAt = (point, holed = false) => ({ x: point.x, y: point.y, z: point.z, rest: true, holed });

export class SampleBuffer {
    constructor({ delayMs = DEFAULT_DELAY_MS, maxSamples = DEFAULT_MAX_SAMPLES } = {}) {
        this.delayMs = delayMs;
        this.maxSamples = maxSamples;
        this.samples = [];
        this.rest = null;
        this.floorSeq = -1;
        this.offset = null;
        this.resting = null;
    }

    get size() {
        return this.samples.length;
    }

    /**
     * Puts the ball at rest somewhere, dropping any flight in progress (new hole, teeing up)
     */
    place(point, holed = false) {
        this.samples = [];
        this.rest = null;
        this.offset = null;
        this.resting = restingAt(point, holed);
    }

    /**
     * @param {Object} sample - {seq, t, x, y, z, rest?, holed?}; t is the host's clock in ms
     * @param {number} arrivalMs - Local clock when the sample arrived
     * @returns {boolean} Whether the sample was kept
     */
    push(sample, arrivalMs) {
        if (!isSample(sample) || !isFiniteNumber(arrivalMs) || sample.seq <= this.floorSeq) return false;

        if (this.rest && sample.seq > this.rest.seq) {
            this.floorSeq = this.rest.seq;
            this.resting = restingAt(this.rest, this.rest.holed === true);
            this.samples = [];
            this.rest = null;
            this.offset = null;
        }

        const index = this.samples.findIndex(existing => existing.seq >= sample.seq);
        if (index >= 0 && this.samples[index].seq === sample.seq) return false;
        if (index < 0) this.samples.push(sample);
        else this.samples.splice(index, 0, sample);

        const offset = arrivalMs - sample.t;
        this.offset = this.offset === null ? offset : Math.min(this.offset, offset);
        if (sample.rest === true) this.rest = sample;
        if (this.samples.length > this.maxSamples) this.samples.splice(0, this.samples.length - this.maxSamples);
        return true;
    }

    /**
     * @param {number} nowMs - Local clock
     * @returns {Object|null} {x, y, z, rest, holed}, or null before anything is known
     */
    positionAt(nowMs) {
        const flight = this.samples.filter(sample => sample.rest !== true);
        const playhead = nowMs - this.offset - this.delayMs;

        if (this.rest && (flight.length === 0 || playhead >= this.rest.t)) {
            return restingAt(this.rest, this.rest.holed === true);
        }
        if (flight.length === 0) return this.resting ? { ...this.resting } : null;

        const timeline = this.rest ? [...flight, this.rest] : flight;
        const nextIndex = timeline.findIndex(sample => sample.t > playhead);
        if (nextIndex === 0) return this.flying(timeline[0]);
        if (nextIndex < 0) return this.flying(timeline.at(-1));

        const from = timeline[nextIndex - 1];
        const to = timeline[nextIndex];
        const span = to.t - from.t;
        const amount = span > 0 ? (playhead - from.t) / span : 1;
        return {
            x: from.x + (to.x - from.x) * amount,
            y: from.y + (to.y - from.y) * amount,
            z: from.z + (to.z - from.z) * amount,
            rest: false,
            holed: false
        };
    }

    flying(sample) {
        return { x: sample.x, y: sample.y, z: sample.z, rest: false, holed: false };
    }
}
