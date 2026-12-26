// adaptiveResolution.js - Trades sharpness for smoothness when a device cannot keep up
const SAMPLE_FRAMES = 45;
const SLOW_MS = 23; // under about 43 frames a second
const FAST_MS = 17.5;
// The number of pixels is nearly all the cost, so a look meant to be fast draws fewer and gives them up sooner
const FAST_BEST = 1.25, LIGHT_BEST = 1, FAST_SLOW_MS = 18.5; // aims for 60 frames a second
const SAMPLE_MS = 1500, FEWEST_FRAMES = 8; // A crawling screen need not wait for all the frames
const FAR_TOO_SLOW = 1.8; // times the pace wanted; no need to be sure first
const BIGGEST_STEP = 0.6;
const RETRY_ROUNDS = 40; // about half a minute
const STEP = 0.85;
const FLOOR = 0.6;
const STRUGGLING_MS = 42; // under 24 frames a second even at the lowest sharpness
const STRUGGLING_ROUNDS = 3;
const PAUSE_MS = 250; // longer gaps are usually hidden tabs or loading, not slow drawing
const CRAWLING_FRAMES = 12; // unless this many come in a row

const HITCH = 2.2; // times the usual gap; anything longer is a hitch, not the pace
const TV_PACE = [19.2, 20.8]; // 50 Hz, which no 60 Hz screen shows steadily
const SLOWEST_PACE = 35; // 30 Hz

const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;

/** The usual frame time without the hitches, and whether nearly every frame took that long */
function paceOf(gaps) {
    const middle = [...gaps].sort((a, b) => a - b)[gaps.length >> 1];
    return {
        typical: mean(gaps.map(gap => Math.min(gap, middle * HITCH))),
        isSteady: gaps.filter(gap => Math.abs(gap - middle) < middle * 0.15).length >= gaps.length * 0.9
    };
}

export class AdaptiveResolution {
    /**
     * @param {Object} renderer - Three.js renderer
     * @param {number} best - Sharpest pixel ratio to use
     * @param {Function} [onStruggle] - Called when lowering sharpness was not enough
     * @param {Function} [isFast] - Whether the look on screen puts smoothness first, or 'light' for the lightest; asked every frame
     */
    constructor(renderer, best, onStruggle = null, isFast = () => false) {
        this.isFast = isFast;
        this.sharpest = best;
        this.onStruggle = onStruggle;
        this.struggling = 0;
        this.renderer = renderer;
        this.crawling = 0;
        this.last = null;
        this.begin();
    }

    /** Starts again at the sharpest the look allows */
    begin() {
        this.fast = this.isFast();
        this.ceiling = this.sharpestNow = this.fast ? Math.min(this.sharpest, this.fast === 'light' ? LIGHT_BEST : FAST_BEST) : this.sharpest;
        this.floor = this.ceiling * FLOOR;
        this.slow = FAST_SLOW_MS;
        this.before = null; // Frame time when the drops began
        this.gaps = [];
        this.struggling = this.slowRounds = this.calm = 0;
        this.patience = RETRY_ROUNDS;
        this.retried = false;
        this.apply(this.ceiling);
    }

    /** Call once per drawn frame */
    tick(now) {
        if (this.isFast() !== this.fast) this.begin();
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

        this.gaps.push(gap);
        const isEnough = this.gaps.length >= SAMPLE_FRAMES
            || this.fast && this.gaps.length >= FEWEST_FRAMES && this.gaps.reduce((sum, value) => sum + value, 0) >= SAMPLE_MS;
        if (!isEnough) return;
        const { typical, isSteady } = this.fast ? paceOf(this.gaps) : { typical: mean(this.gaps) };
        this.gaps = [];
        this.struggling = typical > STRUGGLING_MS && this.ratio <= this.floor ? this.struggling + 1 : 0;
        if (this.struggling >= STRUGGLING_ROUNDS) {
            this.struggling = 0;
            this.onStruggle?.();
        }
        if (this.fast) this.judgeFast(typical, isSteady);
        else if (typical > SLOW_MS && this.ratio > this.floor) this.drop();
        else if (typical < FAST_MS && this.ratio < this.ceiling) this.climb();
    }

    /** The fast look asks for more, so it takes care not to lose sharpness for nothing */
    judgeFast(typical, isSteady) {
        if (isSteady && typical > TV_PACE[0] && typical < TV_PACE[1]) this.slow = TV_PACE[1] + 1;
        else if (typical < FAST_SLOW_MS) this.slow = FAST_SLOW_MS;
        if (typical <= this.slow) {
            this.slowRounds = 0;
            if (typical < FAST_MS && this.ratio < this.ceiling) this.climb();
            else if (this.ratio < this.sharpestNow && ++this.calm >= this.patience) {
                this.calm = 0;
                this.retried = true;
                this.ceiling = Math.min(this.sharpestNow, this.ratio / STEP);
                this.climb();
            }
            return;
        }
        this.calm = 0;
        if (++this.slowRounds < 2 && typical < this.slow * FAR_TOO_SLOW) return;
        if (this.ratio > this.floor) {
            this.before ??= typical;
            if (this.retried) this.patience *= 2; // Each retry that fails is a longer wait for the next
            this.retried = false;
            this.drop(Math.max(BIGGEST_STEP, Math.min(STEP, Math.sqrt(this.slow / typical))));
        } else if (this.before !== null && isSteady && typical < SLOWEST_PACE && typical > this.before * 0.9) {
            // Fewer pixels changed nothing: the screen sets the pace, as a phone saving power does
            this.slow = typical * 1.1;
            this.ceiling = this.sharpestNow;
            this.before = null;
            this.apply(this.ceiling);
        }
    }

    drop(step = STEP) {
        this.ceiling = Math.max(this.floor, this.ratio * step); // Do not climb back to what was just too slow
        this.apply(this.ceiling);
    }

    climb() {
        this.apply(Math.min(this.ceiling, this.ratio / STEP));
    }

    apply(ratio) {
        this.ratio = ratio;
        this.renderer.setPixelRatio(ratio);
    }
}
