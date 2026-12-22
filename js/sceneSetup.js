// sceneSetup.js - Camera, renderer, lights and ball meshes shared by the game and the watch view

import * as THREE from 'three';
import { ballSkin } from './effects/ballSkin.js';
import { isTelevision } from './looks/preference.js';

const SHADOW_REACH = 48;
const VIEW_DISTANCE = 2500;
const BALL_RADIUS = 0.1;
const AIM_GUIDE_LENGTH = 30;
const AIM_START = 0.35;
const AIM_LENGTH = 5.2;
const AIM_HEAD_FROM = 0.62; // Fraction of the length where the head begins
const AIM_RISE = 1.05;
const AIM_EDGE = 0.07;

/** Phones, tablets and TVs get simpler trees, no grass blades and no shadows; ?detail=low or high overrides it */
function prefersLowDetail() {
    const asked = new URLSearchParams(globalThis.location?.search ?? '').get('detail');
    if (asked === 'low' || asked === 'high') return asked === 'low';
    return Boolean(globalThis.matchMedia?.('(pointer: coarse)').matches) || isTelevision();
}

/**
 * Creates the camera every 3D view uses
 */
function createCamera(aspect = 1) {
    return new THREE.PerspectiveCamera(60, aspect, 0.2, VIEW_DISTANCE);
}

/**
 * Film-like tone mapping and soft shadows, the same on every screen
 */
function setupRenderer(renderer, { shadows = true } = {}) {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = shadows;
    renderer.shadowMap.type = THREE.PCFShadowMap;
}

/**
 * Adds the ambient and shadow-casting lights
 * @param {Object} scene - Three.js scene
 * @param {Object} [options] - { shadows: false } skips shadow maps on low-power watchers
 * @returns {Object} The directional light, for followShadowLight
 */
function addLights(scene, { shadows = true } = {}) {
    const ambient = new THREE.HemisphereLight(0xcfe4f7, 0x5a6b3a, 1.5);
    ambient.name = 'ambient';
    scene.add(ambient);

    const directionalLight = new THREE.DirectionalLight(0xfff0d6, 2.6);
    directionalLight.position.set(52, 62, 58);
    directionalLight.castShadow = shadows;
    directionalLight.shadow.mapSize.set(2048, 2048);
    directionalLight.shadow.bias = -0.0006;
    directionalLight.shadow.normalBias = 0.06;
    const shadowCamera = directionalLight.shadow.camera;
    shadowCamera.near = 1;
    shadowCamera.far = 220;
    shadowCamera.left = shadowCamera.bottom = -SHADOW_REACH;
    shadowCamera.right = shadowCamera.top = SHADOW_REACH;

    scene.add(directionalLight);
    scene.add(directionalLight.target);
    return directionalLight;
}

/**
 * Creates a golf ball mesh
 * @param {number} [color] - Ball color
 * @returns {Object} Three.js mesh
 */
function createBallMesh(color = 0xffffff) {
    const ballGeometry = new THREE.SphereGeometry(BALL_RADIUS, 48, 32);
    const ballMaterial = new THREE.MeshPhysicalMaterial({ color, ...ballSkin(), roughness: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.2, emissive: color, emissiveIntensity: 0.22 }); // Stays white when the sun is behind it
    const ball = new THREE.Mesh(ballGeometry, ballMaterial);
    ball.castShadow = true;
    return ball;
}

/** A flat strip along local -y, curved by `height`; rows are { at, half, alpha } with `at` in units from the ball */
function aimStrip(rows, height) {
    const positions = [];
    const colors = [];
    const index = [];
    rows.forEach(({ at, half, alpha }, row) => {
        for (const side of [-1, 1]) {
            positions.push(side * half, -at, -height(at)); // The arrow lies on its back, so local -z is up
            colors.push(1, 1, 1, alpha);
        }
        if (row) index.push(row * 2 - 2, row * 2 - 1, row * 2, row * 2 - 1, row * 2 + 1, row * 2);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
    geometry.setIndex(index);
    return geometry;
}

/** Sweeps upward toward the tip, so the head faces a player standing behind the ball */
const aimSweep = at => AIM_RISE * Math.max(0, (at - AIM_START) / AIM_LENGTH) ** 2;

/** The arrow's outline from tail to tip, grown by `edge` for the dark rim */
function aimRows(edge = 0) {
    const rows = [];
    const steps = 24;
    const headAt = AIM_START + AIM_LENGTH * AIM_HEAD_FROM;
    const tipAt = AIM_START + AIM_LENGTH;
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        rows.push({ at: AIM_START - edge + (headAt - AIM_START) * t, half: 0.13 + 0.17 * t + edge, alpha: Math.min(1, 0.15 + t * 1.6) });
    }
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const at = headAt - edge + (tipAt + edge * 3 - headAt) * t;
        rows.push({ at, half: (0.85 + edge * 2) * (1 - t), alpha: 1 });
    }
    return rows;
}

/**
 * Creates the aim arrow: white, see-through and curving up from the ball toward the target
 * @param {Object} [options] - { guide: true } adds a long thin line ahead, so small aim changes read from afar
 * @returns {Object} Three.js group; local -y points along the shot, starting just ahead of the ball
 */
function createAimArrow({ guide = false } = {}) {
    const arrow = new THREE.Group();
    const add = (name, geometry, color, opacity, order) => {
        const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
            color,
            opacity,
            transparent: true,
            vertexColors: true,
            side: THREE.DoubleSide,
            depthTest: false, // Stays visible where the ground rises in front of the ball
            depthWrite: false,
            fog: false,
            toneMapped: false
        }));
        mesh.name = name;
        mesh.renderOrder = order;
        arrow.add(mesh);
    };
    if (guide) {
        const rows = Array.from({ length: 13 }, (_, i) => ({ at: AIM_START + AIM_LENGTH + 0.6 + i / 12 * AIM_GUIDE_LENGTH, half: 0.035 + i * 0.004, alpha: 1 - i / 12 }));
        add('guide', aimStrip(rows, () => 0), 0xffffff, 0.6, 5);
    }
    add('rim', aimStrip(aimRows(AIM_EDGE), aimSweep), 0x10231a, 0.35, 6); // Keeps the white readable over sand and sky
    add('body', aimStrip(aimRows(), aimSweep), 0xffffff, 0.72, 7);
    arrow.rotation.x = Math.PI / 2;
    return arrow;
}

/**
 * Places the arrow on a ball
 * @param {number} direction - Degrees, 0 = straight down the -z fairway, positive = right
 */
function pointAimArrow(arrow, position, direction) {
    arrow.position.set(position.x, position.y + 0.2, position.z);
    arrow.rotation.z = direction * Math.PI / 180;
}

export { prefersLowDetail, createCamera, setupRenderer, addLights, createBallMesh, createAimArrow, pointAimArrow };
