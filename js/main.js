// main.js - Entry point: the start menu, or straight into a round from a direct link

import * as THREE from 'three';
import { GameManager } from './gameManager.js';
import * as GameState from './gameState.js';
import { prefersLowDetail, createCamera, setupRenderer, addLights, createBallMesh, createAimArrow } from './sceneSetup.js';
import { addSky } from './sky.js';
import * as Course from './course.js';
import { Look } from './looks/Look.js';
import { LookSwitch } from './looks/LookSwitch.js';
import { AdaptiveResolution } from './adaptiveResolution.js';
import { findCourse, loadHole } from './courses/courseStore.js';
import { landingMode, roundFrom } from './ui/landing.js';
import { readTvLayout, wantsTvLayout } from './ui/tvMenu.js';
import { isTelevision } from './looks/preference.js';
import { conditionsFrom } from './weather/conditions.js';
import { RoundConditions } from './weather/RoundConditions.js';

// Game objects for Three.js setup
let scene, camera, renderer;
let ball, directionArrow;
let shadowLight;
let look;
let conditions;

/**
 * Loads the chosen course, then starts the game; without a course the holes are generated
 */
async function init() {
    const loading = document.getElementById('loading');
    loading.hidden = false;
    let realHoles = null;
    try {
        realHoles = await loadRound();
    } catch (error) {
        console.error('Could not load the course', error);
        loading.textContent = 'That course could not be loaded. Reload to try again.';
        return;
    }

    try {
        setupScene();
    } catch (error) {
        console.error('Could not start 3D graphics', error);
        loading.textContent = 'This browser could not start 3D graphics. Try another browser or device.';
        return;
    }
    createGameObjects();
    document.body.classList.remove('menu-open');
    document.body.classList.toggle('tv', wantsTvLayout(window.location.search, readTvLayout(), isTelevision()));
    document.body.classList.toggle('hosting', landingMode(window.location.search) === 'host');
    document.getElementById('game-credit').hidden = !realHoles;
    loading.hidden = true;
    const lookSwitch = new LookSwitch(document.body, { look, onChange: Course.redrawHole });
    new GameManager(scene, camera, renderer, ball, directionArrow, shadowLight, realHoles,
        new AdaptiveResolution(renderer, Math.min(window.devicePixelRatio || 1, 2), () => lookSwitch.tooSlow(), () => !look.rich), look, lookSwitch, conditions).start();
}

/**
 * @returns {Promise<Map|null>} Hole number to HoleModel, or null for generated holes
 */
async function loadRound() {
    const { courseId, holes, firstHole } = roundFrom(window.location.search);
    const choice = conditionsFrom(window.location.search);
    if (!courseId) {
        conditions = new RoundConditions(choice);
        GameState.setRound({ totalHoles: holes });
        return null;
    }
    const course = await findCourse(courseId);
    if (!course) throw new Error(`Unknown course ${courseId}`);

    document.getElementById('game-survey').textContent = course.credit;
    const start = Math.min(firstHole, course.holes.length);
    const numbers = course.holes.map(hole => hole.number).slice(start - 1, start - 1 + holes);
    conditions = new RoundConditions(choice, course);
    const [models] = await Promise.all([Promise.all(numbers.map(number => loadHole(courseId, number))), conditions.refresh()]);
    GameState.setRound({ firstHole: start, totalHoles: numbers.length });
    return new Map(models.map(model => [model.number, model]));
}

/**
 * Set up the Three.js scene, camera, and renderer
 */
function setupScene() {
    scene = new THREE.Scene();
    addSky(scene);
    camera = createCamera(window.innerWidth / window.innerHeight);
    camera.position.set(0, 8, 12);
    camera.lookAt(0, 0, -5);

    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setSize(window.innerWidth, window.innerHeight);
    setupRenderer(renderer, { shadows: !prefersLowDetail() });
    document.getElementById('container').appendChild(renderer.domElement);
    shadowLight = addLights(scene);
    look = new Look({ scene, renderer, light: shadowLight, low: prefersLowDetail() });
}

/**
 * Create game objects (ball, direction arrow)
 */
function createGameObjects() {
    ball = createBallMesh();
    ball.position.set(0, 0.1, 0); // Adjusted y position for smaller ball
    scene.add(ball);

    directionArrow = createAimArrow({ guide: true });
    directionArrow.position.set(0, 0.3, 0);
    scene.add(directionArrow);
}

if (landingMode(window.location.search) === 'landing') {
    import('./ui/menu.js').then(({ showMenu }) => showMenu());
} else {
    init();
}
