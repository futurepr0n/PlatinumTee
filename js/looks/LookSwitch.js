// LookSwitch.js - Button that swaps the look while playing; shows frames a second on local test builds
import { LOOKS, isTelevision, rememberAutomatic, saveLook } from './preference.js';
import { settleLook, timeFrame } from './benchmark.js';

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
        this.button.addEventListener('click', () => {
            this.next();
            this.button.blur(); // Space and Enter belong to the swing
        });
        container.appendChild(this.button);
        this.label();
    }

    /** Automatic, then each look the device can draw, lightest first */
    next() {
        const { look } = this;
        const stops = ['auto', ...LOOKS.filter(name => look.allowed(name) === name)];
        const name = stops[(stops.indexOf(look.isAutomatic ? 'auto' : look.name) + 1) % stops.length];
        if (name !== 'auto') return this.pick(name);
        saveLook(null);
        look.isAutomatic = true;
        look.isRemembered = false;
        this.pick('original', { remember: false });
        this.settle();
    }

    /**
     * Measures the first hole and picks the look that suits the device; needs the hole to be in the scene
     * @param {Object} [view] - {scene, camera, resolution}, kept for the next time
     */
    settle(view = this.view) {
        this.view = view;
        if (!view) return;
        const { look } = this;
        settleLook({
            look,
            television: isTelevision(),
            time: () => {
                view.resolution?.begin(); // At the sharpness this look would be played in
                return timeFrame(look.renderer, () => look.render(view.scene, view.camera));
            },
            change: name => this.pick(name, { remember: false })
        });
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

    /** SuperGFX and automatic choices give way when the device turns out too slow for it */
    tooSlow() {
        const { look } = this;
        if (look.name === 'super') { // Back to automatic, so a device too slow for enhanced can step down further
            saveLook(null);
            look.isAutomatic = true;
            return this.pick('enhanced', { remember: false });
        }
        const lighter = LOOKS[LOOKS.indexOf(look.name) - 1];
        if (!look.isAutomatic || !lighter) return;
        this.pick(lighter, { remember: false });
        rememberAutomatic(lighter, look.gpu);
    }

    label() {
        const name = this.look.name === 'super' ? 'SuperGFX' : this.look.name[0].toUpperCase() + this.look.name.slice(1);
        this.button.textContent = `Graphics: ${name}${this.look.isAutomatic ? ' (auto)' : ''}${this.showsRate && this.rate !== null ? `\n${this.rate} fps` : ''}`;
    }

    /** Call once per drawn frame */
    tick(now) {
        if (this.look.name === 'super' && this.look.shaderFailed) this.tooSlow();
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
