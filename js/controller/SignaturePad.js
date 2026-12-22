// SignaturePad.js - How the player's name will look on the card: written for them, or signed by hand before joining
import { pencil, pencilStrokes } from '../ui/pencil.js';
import { SIGNATURE_HEIGHT, SIGNATURE_WIDTH, packSignature, unpackSignature } from '../net/signature.js';

const STORE_KEY = 'platinumtee.signature';
const MIN_STEP = 1.5; // Finer movement than the card could show

export class SignaturePad {
    /**
     * @param {HTMLElement} root - Empty element to fill
     * @param {Object} options - nameInput: the typed name; storage remembers both for next time
     */
    constructor(root, { nameInput, storage = null }) {
        Object.assign(this, { nameInput, storage, strokes: [], signing: false, pointer: null });
        const make = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });
        this.paper = make('div', 'sign-paper');
        this.hint = make('small', 'sign-hint');
        this.hint.setAttribute('role', 'status');
        this.sign = make('button', 'secondary');
        this.typed = make('button', 'secondary', 'Use my typed name');
        this.sign.type = this.typed.type = 'button';
        const row = make('div', 'sign-buttons');
        row.append(this.sign, this.typed);
        root.append(make('span', 'sign-title', 'On the scorecard'), this.paper, this.hint, row);

        this.restore();
        nameInput.addEventListener('input', () => {
            if (this.remembered) Object.assign(this, { strokes: [], signing: false, remembered: false }); // Someone else has the phone
            if (!this.signing) this.draw();
        });
        this.sign.addEventListener('click', () => {
            nameInput.blur(); // Puts the keyboard away
            this.signing = true;
            this.strokes = [];
            this.pointer = null;
            this.remembered = false;
            this.draw();
        });
        this.typed.addEventListener('click', () => {
            this.signing = false;
            this.strokes = [];
            this.pointer = null;
            this.remembered = false;
            this.draw();
        });
        this.paper.addEventListener('pointerdown', (event) => {
            if (!this.signing || event.button || this.pointer !== null) return;
            event.preventDefault();
            this.paper.setPointerCapture?.(event.pointerId);
            this.pointer = event.pointerId;
            this.remembered = false;
            this.strokes.push([this.at(event)]);
            this.draw();
        });
        this.paper.addEventListener('pointermove', (event) => {
            if (event.pointerId !== this.pointer) return;
            const stroke = this.strokes.at(-1);
            const between = event.getCoalescedEvents?.() ?? []; // Empty in some browsers
            for (const part of between.length ? between : [event]) {
                const point = this.at(part), last = stroke.at(-1);
                if (Math.hypot(point[0] - last[0], point[1] - last[1]) >= MIN_STEP) stroke.push(point);
            }
            this.draw();
        });
        for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
            this.paper.addEventListener(type, (event) => {
                if (event.pointerId !== this.pointer) return;
                this.pointer = null;
                this.isFull = !packSignature(this.strokes);
                if (this.isFull) this.strokes.pop();
                this.draw();
            });
        }
        this.draw();
    }

    at({ clientX, clientY }) {
        const { left, top, width, height } = this.paper.getBoundingClientRect();
        const within = (value, limit) => Math.max(2, Math.min(limit - 3, value * limit));
        return [within((clientX - left) / width, SIGNATURE_WIDTH), within((clientY - top) / height, SIGNATURE_HEIGHT)];
    }

    /** @returns {string|null} What to send, or null to have the typed name written out */
    value() {
        return this.signing ? packSignature(this.strokes) : null;
    }

    draw() {
        const name = this.nameInput.value.trim();
        this.paper.classList.toggle('signing', this.signing);
        this.paper.replaceChildren(...(this.signing ? [pencilStrokes(this.strokes)] : name ? [pencil(name)] : []));
        this.sign.textContent = this.signing ? 'Erase' : 'Erase and sign it myself';
        this.typed.hidden = !this.signing;
        this.hint.textContent = !this.signing ? '' : this.isFull ? 'That is all the card has room for.' : this.strokes.length ? '' : 'Sign with your finger in the box';
        this.isFull = false;
    }

    restore() {
        try {
            const saved = JSON.parse(this.storage?.getItem(STORE_KEY) ?? 'null');
            if (typeof saved?.name === 'string') this.nameInput.value ||= saved.name.slice(0, this.nameInput.maxLength);
            const strokes = unpackSignature(saved?.signature);
            if (strokes) Object.assign(this, { strokes, signing: true, remembered: true });
        } catch { /* Start with a clean card */ }
    }

    save() {
        try {
            this.storage?.setItem(STORE_KEY, JSON.stringify({ name: this.nameInput.value.trim(), signature: this.value() }));
        } catch { /* Only a convenience */ }
    }
}
