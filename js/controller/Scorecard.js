// Scorecard.js - The round as a paper scorecard, a page for each nine, filled in with pencil
import { pencil, pencilStrokes } from '../ui/pencil.js';
import { unpackSignature } from '../net/signature.js';
import { findCourse } from '../courses/courseStore.js';
import { scorecard } from './scorecardModel.js';

const make = (tag, className = '', text = '') => Object.assign(document.createElement(tag), { className, textContent: text });

export class Scorecard {
    constructor(root) {
        this.root = root;
        this.heading = make('header', 'card-heading');
        this.title = make('strong');
        this.place = make('small');
        this.heading.append(this.title, this.place);
        this.tabs = make('div', 'card-tabs');
        this.pages = make('div', 'card-pages'); // Slides between the nines; each nine slides inside it first
        this.pages.addEventListener('scroll', () => this.markTab(), { passive: true });
        this.foot = make('footer', 'card-foot');
        this.foot.innerHTML = '<span>Scorer</span><span>Attest</span>';
        root.classList.add('scorecard');
        root.append(this.heading, this.tabs, this.pages, this.foot);
        this.course = null;
        this.courseId = null;
        this.shape = '';
    }

    /**
     * @param {Object} state - The controller client's state
     * @param {string|null} courseId - The course being played, once known
     */
    render(state, courseId) {
        this.last = [state, courseId];
        this.signatures = state.signatures ?? {};
        if (courseId === null) this.course = this.courseId = null; // Holes made up by the game; undefined is not known yet
        if (courseId && courseId !== this.courseId) {
            this.courseId = courseId;
            findCourse(courseId).then((course) => {
                if (this.courseId !== courseId) return;
                this.course = course;
                this.render(...this.last);
            }, () => { this.courseId = null; }); // Tried again on the next update
        }
        const card = scorecard({ update: state.update, room: state.room, course: this.course, playerId: state.playerId });
        this.root.hidden = !card.players.length;
        const shape = JSON.stringify([card.title, card.pages, card.players.map(player => player.id)]);
        if (shape !== this.shape) this.build(card);
        this.fill(card);
        if (shape !== this.shape || card.current !== this.current) this.follow(card.current);
        this.shape = shape;
        this.current = card.current;
    }

    /** Redrawn only when the printed part changes, so an update never stops a swipe */
    build(card) {
        this.title.textContent = card.title;
        this.place.textContent = card.place;
        this.boxes = new Map();
        this.names = new Map();
        this.heads = new Map();
        this.pages.replaceChildren(...card.pages.map(page => this.buildPage(page, card.players)));
        this.tabs.hidden = card.pages.length < 2;
        this.tabs.replaceChildren(...card.pages.map((page, i) => {
            const tab = make('button', '', page.label);
            tab.type = 'button';
            tab.addEventListener('click', () => this.show(i));
            return tab;
        }));
        this.markTab();
    }

    buildPage(page, players) {
        const sheet = make('div', 'card-page');
        sheet.tabIndex = 0;
        sheet.setAttribute('role', 'region');
        sheet.setAttribute('aria-label', page.label);
        const table = make('table');
        const columns = [...page.holes.map(hole => ({ key: hole.number, label: hole.number, ...hole })), ...page.sums];
        const row = (className, name, box) => {
            const line = make('tr', className);
            const head = make('th', '', name);
            head.scope = 'row';
            line.append(head, ...columns.map((column) => {
                const cell = box(column);
                if (!Number.isInteger(column.key)) cell.classList.add('card-sum');
                return cell;
            }));
            return line;
        };
        const printed = field => column => make('td', '', column[field] ?? '');
        table.append(
            row('card-holes', 'Hole', (column) => {
                const head = make('th', '', column.label);
                head.scope = 'col';
                this.heads.set(column.key, head);
                return head;
            }),
            ...(page.holes.some(hole => hole.yards) ? [row('card-yards', 'Yards', printed('yards'))] : []),
            row('card-par', 'Par', printed('par')),
            ...players.map((player) => {
                const line = row('card-player', '', (column) => {
                    const cell = make('td');
                    this.boxes.set(`${player.id} ${column.key}`, cell);
                    return cell;
                });
                this.names.set(player.id, [...this.names.get(player.id) ?? [], line.firstChild]);
                return line;
            })
        );
        sheet.append(table);
        return sheet;
    }

    fill(card) {
        for (const [key, head] of this.heads) head.classList.toggle('card-now', key === card.current);
        for (const player of card.players) {
            const signature = this.signatures[player.id] ?? '';
            const strokes = unpackSignature(signature);
            const note = [player.standing, player.note].filter(Boolean).join(' · ');
            for (const head of this.names.get(player.id)) {
                head.parentNode.classList.toggle('card-me', player.me);
                this.write(head, player.name, `${note}|${signature}`, () => {
                    const name = make('span', 'card-name');
                    name.setAttribute('role', 'img');
                    name.setAttribute('aria-label', player.name);
                    name.append(strokes ? pencilStrokes(strokes) : pencil(player.name));
                    return [name, make('small', '', note)];
                });
            }
            for (const page of card.pages) {
                for (const key of [...page.holes.map(hole => hole.number), ...page.sums.map(item => item.key)]) {
                    const { text = '', mark = '', live = false } = player.cells[key] ?? {};
                    this.write(this.boxes.get(`${player.id} ${key}`), text, `${mark}${live}`, () => {
                        if (!text) return [];
                        const score = make('span', `card-score ${mark}${live ? ' live' : ''}`);
                        score.setAttribute('role', 'img');
                        score.setAttribute('aria-label', [text, mark, live ? 'so far' : ''].filter(Boolean).join(', '));
                        score.append(pencil(text));
                        return [score];
                    });
                }
            }
        }
    }

    write(cell, text, extra, draw) {
        const key = `${text}|${extra}`;
        if (cell.dataset.shown === key) return;
        cell.dataset.shown = key;
        cell.replaceChildren(...draw());
    }

    show(index, behavior = 'smooth') {
        this.pages.scrollTo({ left: index * this.pages.clientWidth, behavior });
    }

    /** Turns to the hole being played */
    follow(hole) {
        const head = this.heads.get(hole);
        if (!head || !this.pages.clientWidth) return;
        const sheet = head.closest('.card-page');
        this.show([...this.pages.children].indexOf(sheet));
        const names = sheet.querySelector('th').offsetWidth;
        const room = sheet.clientWidth - names;
        sheet.scrollTo({ left: head.offsetLeft - names - (room - head.offsetWidth) / 2, behavior: 'smooth' });
    }

    markTab() {
        const shown = Math.round(this.pages.scrollLeft / (this.pages.clientWidth || 1));
        [...this.tabs.children].forEach((tab, i) => tab.setAttribute('aria-pressed', String(i === shown)));
    }
}
