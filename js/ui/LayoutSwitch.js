// LayoutSwitch.js - A monitor on the left, a TV on the right, and a marker that slides to the layout in use
const ICONS = {
    monitor: '<rect x="2.5" y="4" width="19" height="12.5" rx="1.6"/><path d="M12 16.5v3.5M7.5 20.5h9"/>',
    tv: '<rect x="2" y="7" width="20" height="13" rx="2.4"/><path d="M7.5 2.5 12 7l4.5-4.5M6 22l1-2M18 22l-1-2"/>'
};
const SIDES = [['monitor', 'Computer layout'], ['tv', 'TV layout, for a remote']];

export class LayoutSwitch {
    /** @param {Object} options - onChoose(isTv), called only when the layout changes */
    constructor(root, { onChoose }) {
        this.root = root;
        this.isTv = false;
        this.onChoose = onChoose;
        this.buttons = SIDES.map(([icon, label], side) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.title = label;
            button.setAttribute('role', 'radio');
            button.setAttribute('aria-label', label);
            button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[icon]}</svg>`;
            button.addEventListener('click', () => this.choose(side === 1));
            return button;
        });
        root.append(...this.buttons);
        root.addEventListener('keydown', (event) => {
            const isTv = { ArrowLeft: false, ArrowRight: true, Enter: !this.isTv }[event.key];
            if (isTv === undefined || event.repeat) return;
            event.preventDefault(); // Enter would also click
            this.choose(isTv);
        });
        this.set(false);
    }

    /** The side in use, which is where the keyboard or remote lands */
    get current() {
        return this.buttons[Number(this.isTv)];
    }

    set(isTv) {
        this.isTv = isTv;
        this.root.classList.toggle('is-tv', isTv);
        this.buttons.forEach((button) => {
            button.setAttribute('aria-checked', String(button === this.current));
            button.tabIndex = button === this.current ? 0 : -1;
        });
    }

    choose(isTv) {
        if (isTv === this.isTv) return;
        this.set(isTv);
        this.onChoose(isTv);
        this.current.focus(); // So the next press can flip it back
    }
}
