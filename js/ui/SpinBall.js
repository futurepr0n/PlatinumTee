// SpinBall.js - A golf ball with a red mark to drag: high on the ball makes the shot roll on, low makes it bite
const DEAD_ZONE = 0.1; // Near the middle is a normal shot
const EDGE = 0.8; // The mark stays on the face of the ball
const KEY_STEP = 0.25;

/** @returns {number} Bite from -1 (all roll) to 1 (all bite) for a mark at `y`, where -1 is the top of the ball */
export function biteAt(y) {
    const size = Math.max(0, Math.min(1, Math.abs(y)) - DEAD_ZONE) / (1 - DEAD_ZONE);
    return Math.round(size * 20) / 20 * Math.sign(y) || 0;
}

export function biteText(bite) {
    return bite ? `${bite < 0 ? 'Roll' : 'Bite'} ${Math.round(Math.abs(bite) * 100)}%` : 'Normal';
}

export class SpinBall {
    /**
     * @param {HTMLElement} root - Empty element to fill
     * @param {Object} options - onChange(bite)
     */
    constructor(root, { onChange = () => {}, doc = document } = {}) {
        Object.assign(this, { root, onChange, bite: 0 });
        const make = (tag, className, text = '') => Object.assign(doc.createElement(tag), { className, textContent: text });
        this.ball = make('div', 'spin-ball');
        this.mark = make('span', 'spin-mark');
        this.ball.append(make('span', 'spin-end', 'ROLL'), make('span', 'spin-end', 'BITE'), this.mark);
        this.ball.tabIndex = 0;
        for (const [name, value] of [['role', 'slider'], ['aria-label', 'Roll or bite'], ['aria-orientation', 'vertical'], ['aria-valuemin', '-100'], ['aria-valuemax', '100']]) this.ball.setAttribute(name, value);
        this.reading = make('output', 'spin-reading');
        this.centre = make('button', 'spin-centre', 'Centre');
        this.centre.type = 'button';
        const text = make('div', 'spin-text');
        text.append(this.reading, make('small', '', 'Drag the red mark up for roll, down for bite'), this.centre);
        root.append(this.ball, text);

        this.ball.addEventListener('pointerdown', (event) => {
            if (event.button) return;
            event.preventDefault();
            this.ball.setPointerCapture?.(event.pointerId);
            this.held = event.pointerId;
            this.drag(event);
        });
        this.ball.addEventListener('pointermove', event => this.held === event.pointerId && this.drag(event));
        for (const type of ['pointerup', 'pointercancel']) this.ball.addEventListener(type, () => { this.held = null; });
        this.ball.addEventListener('keydown', (event) => {
            const step = { ArrowUp: -KEY_STEP, ArrowDown: KEY_STEP }[event.key];
            if (!step) return;
            event.preventDefault();
            event.stopPropagation();
            this.place(0, this.y + step);
        });
        this.centre.addEventListener('click', () => {
            this.reset();
            this.centre.blur();
        });
        this.reset();
    }

    drag({ clientX, clientY }) {
        const { left, top, width, height } = this.ball.getBoundingClientRect();
        this.place(((clientX - left) / width * 2 - 1) / EDGE, ((clientY - top) / height * 2 - 1) / EDGE);
    }

    /** Puts the mark at x, y, where the edge of the ball is 1 away from the middle */
    place(x, y) {
        const reach = Math.max(1, Math.hypot(x, y));
        this.x = x / reach;
        this.y = y / reach;
        this.mark.style.left = `${50 + this.x * EDGE * 50}%`;
        this.mark.style.top = `${50 + this.y * EDGE * 50}%`;
        const bite = biteAt(this.y);
        this.reading.textContent = biteText(bite);
        this.ball.setAttribute('aria-valuenow', String(Math.round(bite * 100)));
        this.ball.setAttribute('aria-valuetext', biteText(bite));
        this.centre.disabled = !this.x && !this.y;
        if (bite === this.bite) return;
        this.bite = bite;
        this.onChange(bite);
    }

    reset() {
        this.held = null;
        this.place(0, 0);
    }
}
