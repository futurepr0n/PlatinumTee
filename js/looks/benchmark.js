// benchmark.js - Times the hole on screen to choose a look. A browser does not say how fast its
// graphics are, and a frame rate only shows that they are too slow, never how much is to spare.
import { rememberAutomatic } from './preference.js';

const TIMED_FRAMES = 4;
const HOPELESS_MS = 120;
export const TOO_SLOW_MS = 24; // Sharpness alone cannot bring this to 60 frames a second
export const ENHANCED_LIMIT_MS = 28; // Timed at full sharpness, which play lowers when it has to

/** Best time in ms to draw a frame, waiting for the graphics card to finish it */
export function timeFrame(renderer, draw, clock = () => performance.now()) {
    const gl = renderer.getContext(), pixel = new Uint8Array(4);
    const frame = () => {
        const from = clock();
        draw();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); // Returns once everything before it is drawn
        return clock() - from;
    };
    frame(); // Builds the shaders
    let best = Infinity;
    for (let i = 0; i < TIMED_FRAMES; i++) {
        best = Math.min(best, frame());
        if (best > HOPELESS_MS && i) break;
    }
    return best;
}

/**
 * Settles an automatic look once the first hole is on screen, and remembers it for the next visit
 * @param {Object} options - {look, television, time, change}: time() gives ms a frame, change(name) shows another look
 * @returns {string|null} The look it settled on; null when nothing needed settling
 */
export function settleLook({ look, television, time, change }) {
    if (!look.isAutomatic || look.isRemembered) return null;
    let cost = time();
    if (look.name === 'enhanced' && cost > TOO_SLOW_MS * 2) {
        change('original');
        cost = time();
    }
    if (look.name === 'original') {
        if (cost > TOO_SLOW_MS) change('light');
        else if (television && look.supported) { // Timed too, as the original's cost says little about it
            change('enhanced');
            if (time() > ENHANCED_LIMIT_MS) change('original');
        }
    }
    rememberAutomatic(look.name, look.gpu);
    look.isRemembered = true;
    return look.name;
}
