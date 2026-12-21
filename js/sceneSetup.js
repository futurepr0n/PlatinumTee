// sceneSetup.js - Camera, renderer, lights and ball meshes shared by the game and the watch view

import * as THREE from 'three';

const SHADOW_REACH = 48;
const VIEW_DISTANCE = 2500;
const BALL_RADIUS = 0.1;
const AIM_GUIDE_LENGTH = 30;
const AIM_START = 0.3;
const AIM_SHAFT_LENGTH = 2;
const AIM_HEAD_LENGTH = 1.8;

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
    scene.add(new THREE.HemisphereLight(0xcfe4f7, 0x5a6b3a, 1.5));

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
    const ballGeometry = new THREE.SphereGeometry(BALL_RADIUS, 32, 32);
    const ballMaterial = new THREE.MeshStandardMaterial({ 
        color,
        metalness: 0.2,
        roughness: 0.3
    });
    const ball = new THREE.Mesh(ballGeometry, ballMaterial);
    ball.castShadow = true;
    return ball;
}

/**
 * Creates the red aim arrow
 * @param {Object} [options] - { guide: true } adds a long thin line ahead, so small aim changes read from afar
 * @returns {Object} Three.js mesh; local -y points along the shot, starting just ahead of the ball
 */
function createAimArrow({ guide = false } = {}) {
    const material = new THREE.MeshStandardMaterial({ 
        color: 0xff0000, 
        transparent: true, 
        opacity: 0.9,
        depthTest: false, // Stays visible where the ground rises in front of the ball
        fog: false,
        emissive: 0xff0000,
        emissiveIntensity: 0.3
    });
    const shaft = new THREE.CylinderGeometry(0.06, 0.06, AIM_SHAFT_LENGTH, 8);
    shaft.translate(0, -(AIM_START + AIM_SHAFT_LENGTH / 2), 0);
    const arrow = new THREE.Mesh(shaft, material);
    arrow.rotation.x = Math.PI / 2;
    arrow.renderOrder = 5;
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.6, AIM_HEAD_LENGTH, 12), material);
    head.rotation.x = Math.PI; // Cones point up +y; the shot goes along -y
    head.position.y = -(AIM_START + AIM_SHAFT_LENGTH + AIM_HEAD_LENGTH / 2);
    head.scale.z = 0.08; // Flat, so it still reads as an arrowhead from behind the ball
    arrow.add(head);
    if (guide) {
        const line = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, AIM_GUIDE_LENGTH, 6), material);
        line.position.y = -AIM_GUIDE_LENGTH / 2;
        arrow.add(line);
    }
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

export { createCamera, setupRenderer, addLights, createBallMesh, createAimArrow, pointAimArrow };
