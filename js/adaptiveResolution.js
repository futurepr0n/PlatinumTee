// adaptiveResolution.js - Trades sharpness for smoothness when a device cannot keep up
const SAMPLE_FRAMES = 45;
const SLOW_MS = 23; // under about 43 frames a second
const FAST_MS = 17.5;
const STEP = 0.85;
const FLOOR = 0.6;
const PAUSE_MS = 250; // longer gaps are hidden tabs or loading, not slow drawing

export class AdaptiveResolution {
    /**
     * @param {Object} renderer - Three.js renderer
     * @param {number} best - Sharpest pixel ratio to use
     */
    constructor(renderer, best) {
        this.renderer = renderer;
        this.best = best;
        this.ratio = best;
        this.floor = best * FLOOR;
        this.ceiling = best;
        this.last = null;
        this.total = 0;
        this.frames = 0;
        renderer.setPixelRatio(best);
    }

    /** Call once per drawn frame */
    tick(now) {
        const gap = this.last === null ? Infinity : now - this.last;
        this.last = now;
        if (gap > PAUSE_MS) return;

        this.total += gap;
        if (++this.frames < SAMPLE_FRAMES) return;
        const average = this.total / this.frames;
        this.total = this.frames = 0;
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
