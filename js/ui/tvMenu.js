// tvMenu.js - Course selection for a TV: one course fills the screen, and a remote's arrows do everything.
// Everything but the course card is the ordinary menu's own controls.
import { BACK_KEYS, BACK_CODES } from './backKeys.js';

const LAYOUT_KEY = 'platinumtee.tvLayout';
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

const isCustom = () => !byId('conditions-custom').hidden;

/** A row of the ordinary menu whose buttons the remote flips through */
const fromButtons = (element, find) => ({
    element,
    isShown: () => true,
    step(step) {
        const buttons = find();
        buttons[neighbour(buttons, pressed(buttons), step)]?.click();
    }
});

const fromSelect = field => ({
    element: field,
    isShown: isCustom,
    step(step) {
        field.selectedIndex = neighbour([...field.options], field.selectedIndex, step);
        field.dispatchEvent(new Event('change'));
    }
});

export class TvMenu {
    /**
     * @param {HTMLElement} root - Filled with the course card
     * @param {Object} options - onBack(); layout: the LayoutSwitch, above everything else
     */
    constructor(root, { onBack, layout }) {
        this.root = root;
        this.layout = layout;
        this.isOn = false;
        const make = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });
        this.course = fromButtons(make('div', 'tv-course'), () => all('.course-card'));
        this.groups = [fromButtons(byId('round-length'), () => all('[data-holes]')), fromButtons(byId('weather-mode'), () => all('[data-weather]'))];
        this.rows = [this.course, ...this.groups, ...all('[data-condition]').map(fromSelect)];
        this.start = byId('course-start');

        const arrow = (step) => {
            const button = make('button', 'tv-arrow', step < 0 ? '◀' : '▶');
            button.type = 'button';
            button.tabIndex = -1;
            button.setAttribute('aria-label', step < 0 ? 'Previous course' : 'Next course');
            button.addEventListener('click', () => this.flip(this.course, step));
            return button;
        };
        this.card = make('div', 'tv-card');
        this.course.element.tabIndex = 0;
        this.course.element.setAttribute('role', 'group');
        this.course.element.append(arrow(-1), this.card, arrow(1));
        root.replaceChildren(this.course.element);
        this.start.after(make('p', 'tv-hint', '◀ ▶ change   ·   ▲ ▼ move   ·   OK to start'));
        document.addEventListener('keydown', event => this.key(event, onBack), true);
    }

    flip(row, step) {
        row.step(step);
        this.refresh();
    }

    show(isOn) {
        this.isOn = isOn;
        for (const { element } of this.groups) element.tabIndex = isOn ? 0 : -1;
        document.body.classList.toggle('tv', isOn);
        if (isOn) this.focusFirst();
        this.refresh();
    }

    get isChoosing() {
        return !byId('course-select').hidden;
    }

    /** What the arrows move between on the screen in view */
    stops() {
        const graphics = all('.look-switch'); // Missing when the course behind could not be drawn
        if (this.isChoosing) return [this.layout.current, ...this.rows.filter(row => row.isShown()).map(row => row.element), this.start, ...graphics];
        return [this.layout.current, byId('landing-solo'), byId('landing-host'), byId('landing-code'), byId('landing-watch'), ...graphics];
    }

    focusFirst() {
        if (this.isOn) (this.isChoosing ? this.stops()[1] : byId('landing-host')).focus();
    }

    key(event, onBack) {
        if (!this.isOn) return;
        const isTyping = event.target.matches?.('input');
        if (isTyping && !['ArrowUp', 'ArrowDown', 'Enter'].includes(event.key)) return;
        const stops = this.stops();
        const play = byId('landing-play'), watch = byId('landing-watch');
        const active = document.activeElement === play ? watch : document.activeElement; // Side by side, so one stop
        const row = this.rows.find(each => each.element.contains(active)); // A mouse may have left an arrow button focused
        const index = stops.indexOf(row ? row.element : active);
        if (active === this.layout.current && ['ArrowLeft', 'ArrowRight', 'Enter'].includes(event.key)) return; // It answers these itself
        const isBack = BACK_KEYS.has(event.key) || BACK_CODES.has(event.keyCode);
        if (event.key === 'ArrowDown') stops[index < 0 ? 1 : Math.min(stops.length - 1, index + 1)].focus();
        else if (event.key === 'ArrowUp') stops[Math.max(0, index - 1)].focus();
        else if (event.key === 'Enter' && isTyping) {
            // With a whole code typed, go on to Watch, with Join beside it; until then OK opens a TV's keyboard
            if (event.target.value.trim().length < 4 || globalThis.matchMedia?.('(pointer: coarse)').matches) return;
            watch.focus();
        } else if (active === watch && event.key === 'ArrowLeft') play.focus();
        else if (active === watch && event.key === 'ArrowRight') watch.focus();
        else if (event.key === 'ArrowLeft' && this.isChoosing) this.flip(row ?? this.course, -1);
        else if (event.key === 'ArrowRight' && this.isChoosing) this.flip(row ?? this.course, 1);
        else if (event.key === 'Enter' && event.repeat) { /* One long press is one choice */ }
        else if (event.key === 'Enter' && active?.matches('select')) this.flip(row, 1); // A TV's own list of choices is awkward to steer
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
    }
}
