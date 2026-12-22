// adaptiveResolution.js - Trades sharpness for smoothness when a device cannot keep up
const SAMPLE_FRAMES = 45;
const SLOW_MS = 23; // under about 43 frames a second
const FAST_MS = 17.5;
const STEP = 0.85;
const FLOOR = 0.6;
const STRUGGLING_MS = 42; // under 24 frames a second even at the lowest sharpness
const STRUGGLING_ROUNDS = 3;
const PAUSE_MS = 250; // longer gaps are usually hidden tabs or loading, not slow drawing
const CRAWLING_FRAMES = 12; // unless this many come in a row

export class AdaptiveResolution {
    /**
     * @param {Object} renderer - Three.js renderer
     * @param {number} best - Sharpest pixel ratio to use
     * @param {Function} [onStruggle] - Called when lowering sharpness was not enough
     */
    constructor(renderer, best, onStruggle = null) {
        this.onStruggle = onStruggle;
        this.struggling = 0;
        this.renderer = renderer;
        this.best = best;
        this.ratio = best;
        this.floor = best * FLOOR;
        this.ceiling = best;
        this.crawling = 0;
        this.last = null;
        this.total = 0;
        this.frames = 0;
        renderer.setPixelRatio(best);
    }

    /** Call once per drawn frame */
    tick(now) {
        const gap = this.last === null ? Infinity : now - this.last;
        this.last = now;
        if (gap > PAUSE_MS) {
            this.crawling = Number.isFinite(gap) && !globalThis.document?.hidden ? this.crawling + 1 : 0;
            if (this.crawling >= CRAWLING_FRAMES) {
                this.crawling = 0;
                this.onStruggle?.();
            }
            return;
        }
        this.crawling = 0;

        this.total += gap;
        if (++this.frames < SAMPLE_FRAMES) return;
        const average = this.total / this.frames;
        this.total = this.frames = 0;
        this.struggling = average > STRUGGLING_MS && this.ratio <= this.floor ? this.struggling + 1 : 0;
        if (this.struggling >= STRUGGLING_ROUNDS) {
            this.struggling = 0;
            this.onStruggle?.();
        }
        if (average > SLOW_MS && this.ratio > this.floor) {
            this.ceiling = this.ratio * STEP; // Do not climb back to what was just too slow
            this.apply(Math.max(this.floor, this.ratio * STEP));
        } else if (average < FAST_MS && this.ratio < this.ceiling) {
            this.apply(Math.min(this.ceiling, this.ratio / STEP));
        }
    }

    apply(ratio) {
        this.ratio = ratio;
        this.renderer.setPixelRatio(ratio);
    }
}
