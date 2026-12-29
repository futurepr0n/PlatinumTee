// LookSwitch.js - Button that opens a menu of looks while playing; shows frames a second on local test builds
import { BACK_KEYS, BACK_CODES } from '../ui/backKeys.js';
import { LOOKS, automaticLook, isTelevision, rememberAutomatic, saveLook } from './preference.js';
import { settleLook, timeFrame } from './benchmark.js';

const STYLE = 'position:absolute;z-index:30;left:10px;min-height:44px;padding:8px 12px;border:0;border-radius:10px;background:rgba(16,28,20,.72);color:#fff;font:600 13px/1.25 system-ui,sans-serif;text-align:left;white-space:pre-line;cursor:pointer;touch-action:manipulation;';
const MENU = 'position:fixed;z-index:110;max-height:calc(100dvh - 20px);overflow:auto;display:flex;flex-direction:column;gap:4px;padding:8px;border-radius:14px;background:rgba(16,28,20,.95);width:min(270px,calc(100vw - 20px));box-sizing:border-box;';
const CHOICE = 'min-height:48px;padding:7px 12px;border:0;border-radius:9px;color:#fff;font:600 14px/1.3 system-ui,sans-serif;text-align:left;white-space:pre-line;cursor:pointer;touch-action:manipulation;';
const CHOICES = [
    ['auto', 'Auto', 'Picks what suits this device'],
    ['light', 'Light', 'Fastest: few, simple trees'],
    ['original', 'Original', 'Simple trees with shadows'],
    ['enhanced', 'Enhanced', 'Leafy trees, grass and real sky'],
    ['super', 'SuperGFX', 'Finest detail, for strong graphics cards']
];
const MIDDLE = 'top:50%;transform:translateY(-50%)', BOTTOM = 'bottom:14px';

/** Holding Enter on a choice must not go on to swing the club */
function ignoreHeldKey() {
    const ignore = event => {
        if (!event.repeat) return window.removeEventListener('keydown', ignore, true);
        event.stopImmediatePropagation();
        event.preventDefault();
    };
    window.addEventListener('keydown', ignore, true);
}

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
            this.isOpen ? this.close() : this.open();
        });
        this.button.setAttribute('aria-haspopup', 'true');
        this.key = this.key.bind(this);
        this.close = this.close.bind(this);
        this.outside = event => !this.menu.contains(event.target) && event.target !== this.button && this.close();
        container.appendChild(this.button);
        this.label();
    }

    get isOpen() {
        return Boolean(this.menu);
    }

    open() {
        const { look } = this, current = look.isAutomatic ? 'auto' : look.name;
        this.menu = document.createElement('div');
        this.menu.className = 'look-menu';
        this.menu.style.cssText = MENU;
        for (const [name, title, about] of CHOICES) {
            const choice = document.createElement('button');
            const isAllowed = name === 'auto' || look.allowed(name) === name;
            choice.type = 'button';
            choice.disabled = !isAllowed;
            choice.dataset.look = name;
            choice.textContent = `${title}${name === current ? ' ✓' : ''}\n${isAllowed ? about : 'This device cannot draw it'}`;
            choice.style.cssText = `${CHOICE}background:${name === current ? '#2f6b3f' : 'rgba(255,255,255,.09)'};opacity:${isAllowed ? 1 : 0.45};`;
            choice.addEventListener('click', () => {
                this.close();
                ignoreHeldKey();
                this.choose(name);
            });
            this.menu.append(choice);
        }
        document.body.append(this.menu);
        const at = this.button.getBoundingClientRect(), { offsetWidth, offsetHeight } = this.menu;
        this.menu.style.left = `${Math.max(10, Math.min(at.left, innerWidth - offsetWidth - 10))}px`;
        this.menu.style.top = `${Math.max(10, Math.min(at.top, innerHeight - offsetHeight - 10))}px`;
        this.menu.querySelector(`[data-look="${current}"]`)?.focus();
        window.addEventListener('keydown', this.key, true); // Ahead of the keys that aim, swing or move the TV menu
        window.addEventListener('pointerdown', this.outside, true);
        window.addEventListener('hashchange', this.close); // The menu behind it moved on
    }

    close() {
        if (!this.menu) return;
        window.removeEventListener('keydown', this.key, true);
        window.removeEventListener('pointerdown', this.outside, true);
        window.removeEventListener('hashchange', this.close);
        this.menu.remove();
        this.menu = null;
        if (document.body.classList.contains('menu-open')) this.button.focus(); // So a TV remote carries on from here
        else this.button.blur(); // Space and Enter belong to the swing
    }

    key(event) {
        event.stopImmediatePropagation();
        const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
        if (BACK_KEYS.has(event.key) || BACK_CODES.has(event.keyCode)) this.close();
        else if (step) {
            const stops = [...this.menu.children].filter(choice => !choice.disabled);
            stops[(stops.indexOf(document.activeElement) + step + stops.length) % stops.length].focus();
        } else return; // Enter and Space press the choice
        event.preventDefault();
    }

    /** Changing look can hold the page up for a while, so it says so first */
    choose(name) {
        this.button.textContent = 'Graphics: changing…';
        setTimeout(() => this.apply(name), 60); // Long enough to show the words
    }

    apply(name) {
        if (name !== 'auto') return this.pick(name);
        const { look } = this;
        saveLook(null);
        look.isAutomatic = true;
        look.isRemembered = false;
        this.pick(automaticLook({ touch: look.low, television: isTelevision(), gpu: look.gpu }), { remember: false }); // As on a first visit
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

    /** Automatic choices give way when the device turns out too slow; the player's own choice stays */
    tooSlow() {
        const { look } = this;
        if (look.name === 'super' && look.shaderFailed) { // Back to automatic, so a device too slow for enhanced can step down further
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
        this.close();
        this.button.remove();
    }
}
