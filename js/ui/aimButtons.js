// aimButtons.js - The left and right arrows that turn the shot; holding one keeps turning
const REPEAT_AFTER_MS = 350;
const REPEAT_EVERY_MS = 90;

/** For example "Aim: 3° left" */
export function aimText(degrees) {
    const size = Math.abs(Math.round(degrees * 10) / 10);
    return size ? `Aim: ${size}° ${degrees < 0 ? 'left' : 'right'}` : 'Aim: Straight';
}

/**
 * @param {HTMLElement} root - Holds the left button, the reading and the right button, in that order
 * @param {Object} options - onStep(-1 or 1), and onReset() for a tap on the reading
 */
export function bindAimButtons(root, { onStep, onReset }) {
    const [left, reading, right] = root.children;
    let timer = null;
    const stop = () => {
        clearTimeout(timer);
        timer = null;
    };
    const turn = (button, step, wait) => {
        if (button.disabled || root.hidden) return stop();
        onStep(step);
        timer = setTimeout(() => turn(button, step, REPEAT_EVERY_MS), wait);
    };
    for (const [button, step] of [[left, -1], [right, 1]]) {
        button.addEventListener('pointerdown', (event) => {
            if (event.button) return;
            stop();
            turn(button, step, REPEAT_AFTER_MS);
        });
        for (const type of ['pointerup', 'pointercancel', 'pointerleave']) button.addEventListener(type, stop);
        // A click without a pointer comes from a keyboard or screen reader
        button.addEventListener('click', event => event.detail === 0 && onStep(step));
        button.addEventListener('contextmenu', event => event.preventDefault());
    }
    reading.addEventListener('click', () => !left.disabled && onReset());
    return {
        show(degrees, isLocked = false) {
            reading.textContent = aimText(degrees);
            left.disabled = right.disabled = isLocked;
        }
    };
}
