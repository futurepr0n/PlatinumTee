// sceneSetup.js - Sky, lights and ball meshes shared by the game and the watch view

import * as THREE from 'three';

const SKY_COLOR = 0x87ceeb;
const BALL_RADIUS = 0.1;

/**
 * Adds the ambient and shadow-casting lights
 * @param {Object} scene - Three.js scene
 * @param {Object} [options] - { shadows: false } skips shadow maps on low-power watchers
 * @returns {Object} The directional light, for followShadowLight
 */
function addLights(scene, { shadows = true } = {}) {
    // Ambient light for general illumination
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
    scene.add(ambientLight);
    
    // Directional light for shadows and more dramatic lighting
    const directionalLight = new THREE.DirectionalLight(0xffffff, 0.8);
    directionalLight.position.set(10, 20, 10);
    directionalLight.castShadow = shadows;
    
    // Improved shadow settings
    directionalLight.shadow.mapSize.width = 2048;
    directionalLight.shadow.mapSize.height = 2048;
    directionalLight.shadow.camera.near = 0.5;
    directionalLight.shadow.camera.far = 50;
    directionalLight.shadow.camera.left = -25;
    directionalLight.shadow.camera.right = 25;
    directionalLight.shadow.camera.top = 25;
    directionalLight.shadow.camera.bottom = -25;
    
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

export { SKY_COLOR, addLights, createBallMesh };
