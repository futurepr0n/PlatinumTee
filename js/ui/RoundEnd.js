// RoundEnd.js - After the last hole: keep playing this course, pick another, or go back to the main menu.
// Shown on the host's or solo player's screen, and on the captain's phone.
import { loadCourses } from '../courses/courseStore.js';
import { GENERATED, ROUND_LENGTHS, moreHoles } from '../courses/roundOptions.js';
import { flagFor } from './countryFlag.js';

const SETTLE_MS = 500; // The press that ended the last hole must not also choose

const make = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });

function button(className, text, onClick) {
    const element = make('button', className, text);
    element.type = 'button';
    element.addEventListener('click', onClick);
    return element;
}

/** Final scores, best first; as in the standings of a game:update */
export function finalLines(standings) {
    return [...standings].sort((a, b) => a.toPar - b.toPar)
        .map(({ name, total, toPar }) => `${name} · ${total} strokes (${toPar === 0 ? 'E' : toPar > 0 ? `+${toPar}` : toPar})`);
}

/** The same results for a screen that only watches: nothing on it can be chosen */
export function showResults(root, standings, captainName) {
    const scores = make('ol', 'round-end-scores');
    scores.append(...finalLines(standings).map(text => make('li', '', text)));
    root.className = 'round-end';
    root.replaceChildren(make('h2', '', 'Round complete'), scores,
        make('p', 'round-end-note', captainName ? `${captainName} or the host is choosing what comes next.` : 'The host is choosing what comes next.'));
    root.hidden = false;
}

export class RoundEnd {
    /**
     * @param {HTMLElement} root - Holds the panel
     * @param {Object} options - onChoose({action, holes, courseId?}); onMenu(), left out where nobody can leave for everyone;
     *   takesFocus for screens driven by a remote or keyboard
     */
    constructor(root, { onChoose, onMenu = null, menuLabel = 'Main menu', takesFocus = false }) {
        Object.assign(this, { onChoose, onMenu, menuLabel, takesFocus, courses: [GENERATED], at: 0, holes: 3, round: null, isOpen: false });
        this.el = make('section', 'round-end');
        this.el.setAttribute('aria-label', 'Round complete');
        this.el.hidden = true;
        this.el.addEventListener('keydown', event => this.key(event));
        root.append(this.el);
    }

    /**
     * @param {Object} round - {first, count, courseId, lines: [text]}; lines are the final scores
     */
    show(round) {
        const isSame = this.isOpen && this.round.courseId === round.courseId && this.round.first === round.first && this.round.count === round.count;
        this.round = round;
        if (isSame) return this.lines?.replaceChildren(...round.lines.map(text => make('li', '', text)));
        this.isOpen = true;
        this.openedAt = performance.now();
        this.isPicked = false;
        this.el.hidden = false;
        this.build();
        this.setBusy(false); // The last choice left it waiting
        this.find();
        if (this.takesFocus) this.stops()[0]?.focus();
        loadCourses().then((courses) => {
            if (!this.isOpen) return;
            const chosen = this.courses[this.at].id;
            this.courses = [...courses, GENERATED];
            this.isPicked ? this.find(chosen) : this.find();
            this.refresh();
        }).catch(error => console.warn('Could not load the course list', error));
    }

    hide() {
        this.isOpen = false;
        this.el.hidden = true;
    }

    /** Points the picker at a course, by default the one just played */
    find(id = this.round.courseId ?? null) {
        this.at = Math.max(0, this.courses.findIndex(course => course.id === id));
        this.refresh();
    }

    build() {
        this.lines = make('ol', 'round-end-scores');
        this.lines.replaceChildren(...this.round.lines.map(text => make('li', '', text)));
        this.more = make('div', 'round-end-row');
        this.moreTitle = make('h3', '', 'Keep playing');
        this.name = make('strong', '');
        this.place = make('small', '');
        const text = make('span', 'round-end-course');
        text.append(this.name, this.place);
        this.stepper = make('div', 'round-end-stepper');
        this.stepper.tabIndex = 0;
        this.stepper.setAttribute('role', 'group');
        this.stepper.setAttribute('aria-label', 'Course');
        const [back, on] = [['◀', -1, 'Previous course'], ['▶', 1, 'Next course']].map(([sign, step, label]) => {
            const arrow = button('round-end-arrow', sign, () => this.step(step));
            arrow.tabIndex = -1;
            arrow.setAttribute('aria-label', label);
            return arrow;
        });
        this.stepper.append(back, text, on);
        this.lengths = make('div', 'round-end-row');
        this.lengths.setAttribute('role', 'group');
        this.lengths.setAttribute('aria-label', 'Holes');
        this.lengths.append(...ROUND_LENGTHS.map((count) => {
            const choice = button('round-end-length', `${count} holes`, () => {
                this.holes = count;
                this.refresh();
            });
            choice.dataset.count = count;
            return choice;
        }));
        this.open = button('round-end-open', '', () => this.choose({ action: 'course', courseId: this.courses[this.at].id, holes: this.holes }));
        this.note = make('p', 'round-end-note');
        this.note.setAttribute('role', 'status');
        this.el.replaceChildren(make('h2', '', 'Round complete'), this.lines, this.moreTitle, this.more,
            make('h3', '', 'New round'), this.stepper, this.lengths, this.open,
            ...(this.onMenu ? [button('round-end-menu', this.menuLabel, () => this.onMenu())] : []), this.note);
    }

    refresh() {
        if (!this.name) return;
        const course = this.courses[this.at];
        this.name.textContent = course.name;
        this.place.textContent = course.location;
        const flag = flagFor(course.location);
        if (flag) {
            const holder = make('span', 'course-flag');
            holder.innerHTML = flag.svg; // Our own drawing, never course data
            this.place.prepend(holder);
        }
        for (const choice of this.lengths.children) choice.setAttribute('aria-pressed', String(Number(choice.dataset.count) === this.holes));
        this.open.textContent = course.id === (this.round.courseId ?? null) ? 'Play this course again' : 'Play this course';

        const played = this.courses.find(({ id }) => id === (this.round.courseId ?? null));
        const counts = moreHoles(this.round, played?.holes.length);
        this.moreTitle.hidden = this.more.hidden = !counts.length;
        if (this.more.dataset.counts === counts.join()) return; // Rebuilding would drop the focus
        this.more.dataset.counts = counts.join();
        this.more.replaceChildren(...counts.map(count => button('round-end-more', `${count} more`, () => this.choose({ action: 'more', holes: count }))));
    }

    step(by) {
        this.isPicked = true;
        this.at = (this.at + by + this.courses.length) % this.courses.length;
        this.refresh();
    }

    choose(choice) {
        if (this.isBusy || performance.now() - this.openedAt < SETTLE_MS) return;
        this.setBusy(true, 'Getting the course ready…');
        this.onChoose(choice);
    }

    /** Waits for a choice to load; `note` says why when it could not */
    setBusy(isBusy, note = '') {
        this.isBusy = isBusy;
        this.el.classList.toggle('busy', isBusy);
        if (this.note) this.note.textContent = note;
    }

    stops() {
        return [...this.el.querySelectorAll('button, [tabindex="0"]')].filter(element => element.tabIndex === 0 && element.offsetParent !== null);
    }

    /** Arrows and OK, as on a remote; nothing pressed here reaches the game behind */
    key(event) {
        event.stopPropagation();
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[event.key];
        if (!step) return;
        event.preventDefault();
        const active = document.activeElement;
        const isSideways = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
        if (isSideways && active === this.stepper) return this.step(step);
        const stops = this.stops();
        const row = element => element?.closest('.round-end-row') ?? element;
        const at = stops.indexOf(active);
        if (at < 0) return stops[0]?.focus();
        if (isSideways) {
            if (row(stops[at + step]) === row(active)) stops[at + step].focus();
            return;
        }
        const rows = [...new Set(stops.map(row))];
        const target = rows[rows.indexOf(row(active)) + step];
        if (!target) return;
        const within = stops.filter(stop => row(stop) === target);
        (within.find(stop => stop.getAttribute('aria-pressed') === 'true') ?? within[0]).focus();
    }
}
