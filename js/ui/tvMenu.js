// tvMenu.js - Course selection for a TV: one course fills the screen, and a remote's arrows do everything.
// It drives the ordinary menu's own controls, so both always agree.

const LAYOUT_KEY = 'platinumtee.tvLayout';
const BACK_KEYS = new Set(['Escape', 'Backspace', 'GoBack', 'BrowserBack', 'XF86Back']);
const BACK_CODES = new Set([461, 10009]); // LG and Samsung remotes
const byId = id => document.getElementById(id);

/** @returns {boolean} ?tv or a saved choice wins, otherwise what the browser says it is */
export function wantsTvLayout(search, saved, isTelevision) {
    const asked = new URLSearchParams(search).get('tv');
    if (asked !== null) return asked !== '0';
    return saved === null ? isTelevision : saved === '1';
}

export function readTvLayout() {
    try {
        return globalThis.localStorage?.getItem(LAYOUT_KEY) ?? null;
    } catch {
        return null;
    }
}

export function saveTvLayout(isOn) {
    try {
        globalThis.localStorage?.setItem(LAYOUT_KEY, isOn ? '1' : '0');
    } catch { /* The choice still holds for this page */ }
}

/** Index of the neighbour, wrapping round and passing over anything disabled */
export function neighbour(items, index, step) {
    for (let i = 1; i <= items.length; i++) {
        const next = ((index + step * i) % items.length + items.length) % items.length;
        if (!items[next].disabled) return next;
    }
    return index;
}

const pressed = buttons => Math.max(0, buttons.findIndex(button => button.getAttribute('aria-checked') === 'true'));
const all = selector => [...document.querySelectorAll(selector)];

/** A row that flips through buttons of the ordinary menu */
const fromButtons = (label, find) => ({
    label,
    value: () => find()[pressed(find())]?.textContent ?? '',
    step(step) {
        const buttons = find();
        buttons[neighbour(buttons, pressed(buttons), step)]?.click();
    }
});

const isCustom = () => !byId('conditions-custom').hidden;

/** A row for one part of the weather. Until the weather is Custom it reads Auto, and changing it chooses Custom */
const fromSelect = (label, name) => ({
    label,
    isAuto: () => !isCustom(),
    value: () => (isCustom() ? document.querySelector(`[data-condition=${name}]`).selectedOptions[0]?.textContent ?? '' : 'Auto'),
    step(step) {
        if (!isCustom()) return document.querySelector('[data-weather=custom]').click();
        const field = document.querySelector(`[data-condition=${name}]`);
        field.selectedIndex = neighbour([...field.options], field.selectedIndex, step);
        field.dispatchEvent(new Event('change'));
    }
});

export class TvMenu {
    /**
     * @param {HTMLElement} root - Filled with the TV rows
     * @param {Object} options - onBack()
     */
    constructor(root, { onBack }) {
        this.root = root;
        this.isOn = false;
        const cards = () => all('.course-card');
        this.course = { ...fromButtons('Course', cards), value: () => '' };
        this.rows = [
            this.course,
            fromButtons('Round', () => all('[data-holes]')),
            fromButtons('Weather', () => all('[data-weather]')),
            fromSelect('Sky', 'sky'),
            fromSelect('Time', 'time'),
            fromSelect('Wind', 'wind'),
            fromSelect('From', 'from')
        ];
        this.build();
        document.addEventListener('keydown', event => this.key(event, onBack), true);
    }

    build() {
        const make = (tag, className, parent, text = '') => {
            const element = document.createElement(tag);
            element.className = className;
            element.textContent = text;
            return parent.appendChild(element);
        };
        const arrow = (row, step, parent) => {
            const button = make('button', 'tv-arrow', parent, step < 0 ? '◀' : '▶');
            button.type = 'button';
            button.tabIndex = -1;
            button.setAttribute('aria-label', `${step < 0 ? 'Previous' : 'Next'}: ${row.label}`);
            button.addEventListener('click', () => this.flip(row, step));
        };
        this.root.replaceChildren();
        let settings = null;
        for (const row of this.rows) {
            if (row !== this.course) settings ??= make('div', 'tv-settings', this.root);
            row.element = make('div', row === this.course ? 'tv-row tv-course' : 'tv-row', settings ?? this.root);
            row.element.tabIndex = 0;
            row.element.setAttribute('role', 'group');
            if (row === this.course) {
                arrow(row, -1, row.element);
                this.card = make('div', 'tv-card', row.element);
                arrow(row, 1, row.element);
            } else {
                make('span', 'tv-label', row.element, row.label);
                arrow(row, -1, row.element);
                row.output = make('output', 'tv-value', row.element);
                arrow(row, 1, row.element);
            }
        }
        this.note = make('p', 'tv-note', this.root);
        this.start = make('button', 'menu-start tv-start', this.root);
        this.start.type = 'button';
        this.start.addEventListener('click', () => byId('course-start').click());
        make('p', 'tv-hint', this.root, '◀ ▶ change   ·   ▲ ▼ move   ·   OK to start');
    }

    flip(row, step) {
        row.step(step);
        this.refresh();
    }

    show(isOn) {
        this.isOn = isOn;
        document.body.classList.toggle('tv', isOn);
        if (isOn) this.focusFirst();
        this.refresh();
    }

    get isChoosing() {
        return !byId('course-select').hidden;
    }

    /** What the arrows move between on the screen in view */
    stops() {
        if (this.isChoosing) return [...this.rows.map(row => row.element), this.start];
        return [byId('landing-host'), byId('landing-solo')];
    }

    focusFirst() {
        if (this.isOn) this.stops()[0].focus();
    }

    key(event, onBack) {
        if (!this.isOn || event.target.matches?.('input, select')) return;
        const stops = this.stops();
        const active = document.activeElement;
        const row = this.rows.find(each => each.element.contains(active)); // A mouse may have left an arrow button focused
        const index = stops.indexOf(row ? row.element : active);
        const isBack = BACK_KEYS.has(event.key) || BACK_CODES.has(event.keyCode);
        if (event.key === 'ArrowDown') stops[Math.min(stops.length - 1, index + 1)].focus();
        else if (event.key === 'ArrowUp') stops[Math.max(0, index - 1)].focus();
        else if (event.key === 'ArrowLeft' && this.isChoosing) this.flip(row ?? this.course, -1);
        else if (event.key === 'ArrowRight' && this.isChoosing) this.flip(row ?? this.course, 1);
        else if (event.key === 'Enter' && event.repeat) { /* One long press is one choice */ }
        else if (event.key === 'Enter' && active === row?.element) this.start.focus(); // A second press starts the round
        else if (isBack && this.isChoosing) onBack();
        else return;
        event.preventDefault();
        event.stopPropagation();
    }

    /** Copies what the ordinary menu shows; call after anything there changes */
    refresh() {
        if (!this.isOn) return;
        const cards = all('.course-card');
        const index = pressed(cards), card = cards[index];
        if (card) {
            const copy = [...card.children].map(child => child.cloneNode(true));
            const count = document.createElement('span');
            count.className = 'tv-count';
            count.textContent = `${index + 1} of ${cards.length}`;
            this.card.replaceChildren(count, ...copy);
        }
        for (const row of this.rows) {
            if (row === this.course) continue;
            row.element.classList.toggle('auto', Boolean(row.isAuto?.()));
            row.output.textContent = row.value();
        }
        this.note.textContent = byId('conditions-note').textContent;
        this.start.textContent = byId('course-start').textContent;
    }
}
