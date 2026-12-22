// menu.js - Start screen and course selection, over a live view of the course
import { loadCourses, loadCourseMap, loadHole } from '../courses/courseStore.js';
import { drawCourseMap } from './courseMap.js';
import { joinPathFor, prefersJoinFirst, roundPath } from './landing.js';

const GENERATED = Object.freeze({
    id: null,
    name: 'Open Country',
    location: 'New holes every round',
    blurb: 'Freshly generated parkland. No two rounds are the same.',
    holes: []
});
const byId = id => document.getElementById(id);

export async function showMenu() {
    const menu = byId('menu');
    const state = { mode: null, courses: [], selected: GENERATED, holes: 9, hole: 1, stage: null, request: 0 };
    menu.hidden = false;
    menu.classList.toggle('join-first', prefersJoinFirst(window.matchMedia?.bind(window)));

    bindHome();
    bindCourses(state);
    window.addEventListener('hashchange', () => showScreen(state));
    showScreen(state);

    try {
        const { CourseStage } = await import('./CourseStage.js');
        state.stage = new CourseStage(byId('menu-stage'));
    } catch (error) {
        console.warn('No 3D background', error); // The menu still works without WebGL
    }
    try {
        state.courses = await loadCourses();
    } catch (error) {
        console.error('Could not load the course list', error);
    }
    listCourses(state);
    select(state, state.courses[0] ?? GENERATED);
}

function bindHome() {
    byId('landing-solo').addEventListener('click', () => { window.location.hash = 'solo'; });
    byId('landing-host').addEventListener('click', () => { window.location.hash = 'host'; });
    byId('menu-back').addEventListener('click', () => { window.location.hash = ''; });
    byId('landing-join').addEventListener('submit', event => {
        event.preventDefault();
        const path = joinPathFor(byId('landing-code').value);
        if (path) window.location.assign(path);
        else byId('landing-error').textContent = 'Room codes are four letters.';
    });
}

function showScreen(state) {
    const mode = window.location.hash.slice(1);
    state.mode = mode === 'solo' || mode === 'host' ? mode : null;
    const choosing = state.mode !== null;
    byId('landing').hidden = choosing;
    byId('course-select').hidden = !choosing;
    byId('hole-browser').hidden = !choosing || !state.selected.id;
    byId('menu-back').hidden = !choosing;
    byId('menu').classList.toggle('choosing', choosing);
    byId('course-start').textContent = state.mode === 'host' ? 'Open the room' : 'Start round';
}

function bindCourses(state) {
    const lengths = [...document.querySelectorAll('[data-holes]')];
    const showLength = () => lengths.forEach(button => button.setAttribute('aria-checked', String(Number(button.dataset.holes) === state.holes)));
    lengths.forEach(button => button.addEventListener('click', () => {
        state.holes = Number(button.dataset.holes);
        showLength();
    }));
    showLength();
    byId('course-start').addEventListener('click', () => {
        window.location.assign(roundPath(state.mode, { courseId: state.selected.id, holes: state.holes }));
    });
    byId('hole-previous').addEventListener('click', () => browse(state, -1));
    byId('hole-next').addEventListener('click', () => browse(state, 1));
}

function listCourses(state) {
    byId('course-list').replaceChildren(...[...state.courses, GENERATED].map(course => courseCard(state, course)));
}

function courseCard(state, course) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'course-card';
    card.setAttribute('role', 'radio');
    card.dataset.course = course.id ?? '';

    const map = document.createElement('span');
    map.className = 'course-map';
    if (course.id) {
        loadCourseMap(course.id).then(data => map.appendChild(drawCourseMap(data)))
            .catch(error => console.warn('No course map', error));
    }
    const text = document.createElement('span');
    text.className = 'course-text';
    const line = (tag, value) => {
        const element = document.createElement(tag);
        element.textContent = value;
        text.appendChild(element);
    };
    line('strong', course.name);
    line('small', course.location);
    if (course.holes.length) {
        const sum = key => course.holes.reduce((total, hole) => total + hole[key], 0);
        line('small', `${course.holes.length} holes · Par ${sum('par')} · ${sum('yards').toLocaleString('en-US')} yds`);
    }
    line('em', course.blurb);
    card.append(map, text);
    card.addEventListener('click', () => select(state, course));
    return card;
}

function select(state, course) {
    state.selected = course;
    state.hole = 1;
    document.querySelectorAll('.course-card').forEach(card => {
        card.setAttribute('aria-checked', String(card.dataset.course === (course.id ?? '')));
    });
    byId('hole-browser').hidden = state.mode === null || !course.id;
    byId('menu-credit').hidden = !course.id;
    byId('menu-survey').textContent = course.credit ?? '';
    return showHole(state);
}

function browse(state, step) {
    const count = state.selected.holes.length;
    state.hole = (state.hole - 1 + step + count) % count + 1;
    showHole(state);
}

async function showHole(state) {
    const { selected, hole } = state;
    const request = ++state.request;
    if (selected.id) {
        const { par, yards } = selected.holes[hole - 1];
        byId('hole-label').textContent = `Hole ${hole} · Par ${par} · ${yards} yds`;
    }
    if (!state.stage) return;
    try {
        const model = selected.id ? await loadHole(selected.id, hole) : null;
        if (request === state.request) state.stage.show(model); // A later choice wins
    } catch (error) {
        console.error('Could not show the hole', error);
    }
}
