// LookSwitch.js - Button that swaps the look while playing; shows frames a second on local test builds
import { saveLook } from './preference.js';

const STYLE = 'position:absolute;z-index:30;left:10px;min-height:44px;padding:8px 12px;border:0;border-radius:10px;background:rgba(16,28,20,.72);color:#fff;font:600 13px/1.25 system-ui,sans-serif;text-align:left;white-space:pre-line;cursor:pointer;touch-action:manipulation;';
const MIDDLE = 'top:50%;transform:translateY(-50%)', BOTTOM = 'bottom:14px';

export class LookSwitch {
    /**
     * @param {HTMLElement} container
     * @param {Object} options - {look, onChange, atBottom}; onChange redraws the hole, atBottom keeps clear of the menu
     */
    constructor(container, { look, onChange, atBottom = false }) {
        Object.assign(this, { look, onChange, frames: 0, since: null, rate: null });
        this.showsRate = globalThis.location?.protocol === 'http:';
        this.button = document.createElement('button');
        this.button.type = 'button';
        this.button.className = 'look-switch';
        this.button.style.cssText = STYLE + (atBottom ? BOTTOM : MIDDLE);
        this.button.disabled = !look.supported;
        this.button.addEventListener('click', () => {
            this.pick(look.rich ? 'original' : 'enhanced');
            this.button.blur(); // Space and Enter belong to the swing
        });
        container.appendChild(this.button);
        this.label();
    }

    pick(name, { remember = true } = {}) {
        if (remember) {
            saveLook(name);
            this.look.isAutomatic = false;
        }
        this.look.set(name);
        this.onChange();
        this.label();
    }

    /** An automatic choice gives way when the device turns out too slow for it */
    tooSlow() {
        if (this.look.isAutomatic && this.look.rich) this.pick('original', { remember: false });
    }

    label() {
        const name = this.look.supported ? (this.look.rich ? 'Enhanced' : 'Original') : 'Original only';
        this.button.textContent = `Graphics: ${name}${this.showsRate && this.rate !== null ? `\n${this.rate} fps` : ''}`;
    }

    /** Call once per drawn frame */
    tick(now) {
        if (!this.showsRate) return;
        this.since ??= now;
        this.frames++;
        if (now - this.since < 1000) return;
        this.rate = Math.round(this.frames * 1000 / (now - this.since));
        this.since = now;
        this.frames = 0;
        this.label();
    }

    remove() {
        this.button.remove();
    }
}
