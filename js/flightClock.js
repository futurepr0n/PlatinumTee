// flightClock.js - Keeps the ball's flight at one speed whatever the screen manages to draw
const STEP_MS = 1000 / 60; // The physics is written in sixtieths of a second
const CLOSE = 0.12; // An ordinary 60 Hz frame wobbles by this share and is still one step
const MOST_STEPS = 8; // Below about 8 frames a second the flight slows instead of leaping

export class FlightClock {
    constructor() {
        this.stop();
    }

    /** Call when nothing is flying, so the wait is not made up later */
    stop() {
        this.last = null;
        this.owed = 0;
    }

    /** @returns {number} How many physics steps this frame is worth */
    steps(now) {
        const passed = this.last === null ? 1 : (now - this.last) / STEP_MS;
        this.last = now;
        const nearest = Math.round(passed);
        this.owed += nearest >= 1 && Math.abs(passed - nearest) < CLOSE ? nearest : passed;
        const whole = Math.floor(this.owed + 1e-6);
        this.owed = whole > MOST_STEPS ? 0 : this.owed - whole;
        return Math.min(whole, MOST_STEPS);
    }
}
