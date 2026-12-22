// menu.js - Start screen and course selection, over a live view of the course
import { loadCourses, loadCourseMap, loadHole } from '../courses/courseStore.js';
import { drawCourseMap } from './courseMap.js';
import { conditionsFrom, conditionsOnHole, describeReading } from '../weather/conditions.js';
import { loadWeather } from '../weather/liveWeather.js';
import { isTelevision } from '../looks/preference.js';
import { flagFor } from './countryFlag.js';
import { LayoutSwitch } from './LayoutSwitch.js';
import { TvMenu, readTvLayout, saveTvLayout, wantsTvLayout } from './tvMenu.js';
import { joinPathFor, prefersJoinFirst, roundPath, watchPathFor } from './landing.js';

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
    const state = { mode: null, courses: [], selected: GENERATED, holes: 9, hole: 1, stage: null, isShown: false, request: 0, conditions: savedConditions(), reading: null, model: null };
    menu.hidden = false;
    menu.classList.toggle('join-first', prefersJoinFirst(window.matchMedia?.bind(window)));

    bindTv(state);
    bindHome();
    bindCourses(state);
    bindConditions(state);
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
    const enter = (pathFor) => {
        const path = pathFor(byId('landing-code').value);
        if (path) window.location.assign(path);
        else byId('landing-error').textContent = 'Room codes are four letters.';
    };
    byId('landing-join').addEventListener('submit', event => {
        event.preventDefault();
        enter(joinPathFor);
    });
    byId('landing-watch').addEventListener('click', () => enter(watchPathFor));
}

const TV_FLIP_PAUSE_MS = 350; // Flipping past courses need not draw each one

function bindTv(state) {
    const layout = new LayoutSwitch(byId('layout-switch'), {
        onChoose: (isTv) => {
            saveTvLayout(isTv);
            state.tv.show(isTv);
        }
    });
    state.tv = new TvMenu(byId('tv-select'), { layout, onBack: () => { window.location.hash = ''; } });
    const isWanted = wantsTvLayout(window.location.search, readTvLayout(), isTelevision());
    if (new URLSearchParams(window.location.search).has('tv')) saveTvLayout(isWanted); // The round is another page
    layout.set(isWanted);
    state.tv.show(isWanted);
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
    state.tv.refresh();
    state.tv.focusFirst();
}

function bindCourses(state) {
    const lengths = [...document.querySelectorAll('[data-holes]')];
    const showLength = () => lengths.forEach(button => button.setAttribute('aria-checked', String(Number(button.dataset.holes) === state.holes)));
    lengths.forEach(button => button.addEventListener('click', () => {
        state.holes = Number(button.dataset.holes);
        showLength();
        state.tv.refresh();
    }));
    showLength();
    byId('course-start').addEventListener('click', () => {
        window.location.assign(roundPath(state.mode, { courseId: state.selected.id, holes: state.holes, conditions: state.conditions }));
    });
    byId('hole-previous').addEventListener('click', () => browse(state, -1));
    byId('hole-next').addEventListener('click', () => browse(state, 1));
}

const CONDITIONS_KEY = 'platinumtee.conditions';

function savedConditions() {
    let saved = null;
    try {
        saved = JSON.parse(localStorage.getItem(CONDITIONS_KEY));
    } catch { /* Blocked or damaged storage means the usual conditions */ }
    const asked = new URLSearchParams();
    for (const [key, value] of Object.entries(saved && typeof saved === 'object' ? saved : {})) asked.set(key === 'mode' ? 'weather' : key, value);
    return conditionsFrom(asked.toString());
}

function bindConditions(state) {
    document.querySelectorAll('[data-weather]').forEach(button => button.addEventListener('click', () => changeConditions(state, { mode: button.dataset.weather })));
    document.querySelectorAll('[data-condition]').forEach(field => {
        field.value = String(state.conditions[field.dataset.condition]);
        field.addEventListener('change', () => {
            const value = field.dataset.condition === 'wind' && field.value !== 'varies' ? Number(field.value) : field.value;
            changeConditions(state, { [field.dataset.condition]: value });
        });
    });
    showConditions(state);
}

async function changeConditions(state, change) {
    Object.assign(state.conditions, change);
    try {
        localStorage.setItem(CONDITIONS_KEY, JSON.stringify(state.conditions));
    } catch { /* The choice still holds for this round */ }
    await findWeather(state);
    if (state.stage && state.isShown) state.stage.changeWeather(conditionsNow(state));
}

/** Live weather belongs to a real place, so generated holes cannot use it */
function showConditions(state, note = '') {
    const hasPlace = Boolean(state.selected.id);
    const { mode } = state.conditions;
    document.querySelectorAll('[data-weather]').forEach(button => {
        button.setAttribute('aria-checked', String(button.dataset.weather === mode));
        button.disabled = button.dataset.weather === 'live' && !hasPlace;
    });
    byId('conditions-custom').hidden = mode !== 'custom';
    byId('conditions-note').textContent = !hasPlace && mode === 'live' ? 'Open Country is not a real place, so it plays in classic conditions.' : note;
    byId('menu-weather').hidden = !state.reading;
    state.tv.refresh();
}

async function findWeather(state) {
    const { id } = state.selected;
    state.reading = null;
    if (state.conditions.mode !== 'live' || !id) return showConditions(state);
    showConditions(state, 'Checking the weather there…');
    const isStillWanted = () => state.selected.id === id && state.conditions.mode === 'live';
    try {
        const reading = await loadWeather(id);
        if (!isStillWanted()) return;
        state.reading = reading;
        showConditions(state, `${describeReading(reading)}. Wind ${Math.round(reading.speed)} mph.`);
    } catch (error) {
        console.warn('No live weather', error);
        if (isStillWanted()) showConditions(state, 'Live weather is unavailable right now, so the round will use classic conditions.');
    }
}

function conditionsNow(state) {
    return conditionsOnHole(state.conditions, { reading: state.reading, at: state.selected.at, bearing: state.model?.bearing });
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
        loadCourseMap(course.id).then(data => map.appendChild(drawCourseMap(data))).then(() => state.tv.refresh())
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
    const flag = flagFor(course.location);
    if (flag) {
        const holder = document.createElement('span');
        holder.className = 'course-flag';
        holder.innerHTML = flag.svg; // Our own drawing, never course data
        text.lastChild.prepend(holder);
    }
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
    state.tv.refresh();
    const weather = findWeather(state).then(() => {
        if (state.reading && state.isShown) state.stage?.changeWeather(conditionsNow(state));
    });
    return Promise.all([showHole(state), weather]); // The hole need not wait for the weather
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
    if (state.tv.isOn && state.isShown) await new Promise(resolve => setTimeout(resolve, TV_FLIP_PAUSE_MS));
    if (request !== state.request) return;
    try {
        const model = selected.id ? await loadHole(selected.id, hole) : null;
        if (request !== state.request) return; // A later choice wins
        state.model = model;
        state.isShown = true;
        state.stage.show(model, conditionsNow(state));
    } catch (error) {
        console.error('Could not show the hole', error);
    }
}
