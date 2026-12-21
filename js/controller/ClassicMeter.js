export const METER_TICK_MS = 25;
const POWER_STEP = 0.015;
const ACCURACY_STEP = 0.02;
const POWER_START = 0;
const ACCURACY_START = 0.5;

function stepMeter(meter, step) {
    if (meter.increasing) {
        meter.value += step;
        if (meter.value >= 1) {
            meter.value = 1;
            meter.increasing = false;
        }
    } else {
        meter.value -= step;
        if (meter.value <= 0) {
            meter.value = 0;
            meter.increasing = true;
        }
    }
}

function ticksToFloor(start, step) {
    const meter = { value: start, increasing: true };
    let ticks = 0;
    do {
        stepMeter(meter, step);
        ticks++;
    } while (!(meter.value === 0 && meter.increasing));
    return ticks;
}

function bounce(start, step, ticks) {
    const firstFloor = ticksToFloor(start, step);
    const period = ticksToFloor(0, step);
    const meter = ticks < firstFloor ? { value: start, increasing: true } : { value: 0, increasing: true };
    const remaining = ticks < firstFloor ? ticks : (ticks - firstFloor) % period;
    for (let i = 0; i < remaining; i++) stepMeter(meter, step);
    return meter.value;
}

function ticksFor(elapsedMs) {
    return Math.max(0, Math.floor(elapsedMs / METER_TICK_MS));
}

export function powerAt(elapsedMs) {
    return bounce(POWER_START, POWER_STEP, ticksFor(elapsedMs));
}

export function accuracyAt(elapsedMs) {
    return bounce(ACCURACY_START, ACCURACY_STEP, ticksFor(elapsedMs));
}

export class ClassicMeter {
    constructor({ now = () => performance.now(), onShot = () => {} } = {}) {
        this.now = now;
        this.onShot = onShot;
        this.phase = 'idle';
        this.startedAt = 0;
        this.power = 0;
        this.lastMiss = null;
    }

    start() {
        if (this.phase !== 'idle') return false;
        this.phase = 'power';
        this.startedAt = this.now();
        this.lastMiss = null;
        return true;
    }

    tap() {
        const elapsed = this.now() - this.startedAt;
        if (this.phase === 'power') {
            this.power = powerAt(elapsed);
            this.phase = 'accuracy';
            this.startedAt = this.now();
            return null;
        }
        if (this.phase !== 'accuracy') return null;

        const intent = { directionOffset: 0, power: this.power, accuracy: accuracyAt(elapsed) };
        this.phase = 'idle';
        if (!(intent.power > 0)) {
            this.lastMiss = 'NO_POWER';
            return null;
        }
        this.onShot(intent);
        return intent;
    }

    cancel() {
        this.phase = 'idle';
        this.power = 0;
    }

    read() {
        const elapsed = this.now() - this.startedAt;
        return {
            phase: this.phase,
            power: this.phase === 'power' ? powerAt(elapsed) : this.power,
            accuracy: this.phase === 'accuracy' ? accuracyAt(elapsed) : ACCURACY_START
        };
    }
}
