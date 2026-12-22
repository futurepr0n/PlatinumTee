// sky.js - Sky dome with sun and clouds that follows the camera, plus matching haze
import * as THREE from 'three';

export const SUN_DIRECTION = Object.freeze({ x: 0.52, y: 0.62, z: 0.58 });
const HORIZON = 0xd3e4ef;
const ZENITH = 0x3f7fc4;
const RADIUS = 1800;
const HAZE_NEAR = 160;
const HAZE_FAR = 1700;

const VERTEX = `
varying vec3 vDirection;
void main() {
    vDirection = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const FRAGMENT = `
varying vec3 vDirection;
uniform vec3 uHorizon, uZenith, uSun;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
    float sum = 0.0, size = 0.5;
    for (int i = 0; i < 5; i++) { sum += noise(p) * size; p = p * 2.03 + 11.7; size *= 0.5; }
    return sum;
}
void main() {
    vec3 d = normalize(vDirection);
    float up = max(d.y, 0.0);
    vec3 colour = mix(uHorizon, uZenith, pow(up, 0.55));
    float sun = max(dot(d, uSun), 0.0);
    colour += vec3(1.0, 0.86, 0.62) * (pow(sun, 900.0) * 3.0 + pow(sun, 12.0) * 0.16);
    vec2 p = d.xz / (up + 0.16) * 1.5;
    float cover = smoothstep(0.5, 0.78, fbm(p)) * smoothstep(0.02, 0.2, d.y);
    vec3 cloud = mix(vec3(0.74, 0.79, 0.85), vec3(1.0), smoothstep(0.45, 0.8, fbm(p + 0.18)));
    colour = mix(colour, cloud, cover * 0.85);
    gl_FragColor = vec4(colour, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;

/**
 * Tints the sky and haze for a place
 * @param {Object} tint - {horizon, zenith} colours
 */
export function setSky(scene, { horizon, zenith }) {
    const sky = scene.getObjectByName?.('sky');
    if (!sky) return;
    sky.material.uniforms.uHorizon.value.set(horizon);
    sky.material.uniforms.uZenith.value.set(zenith);
    scene.fog?.color.set(horizon);
}

export function addSky(scene) {
    const sky = new THREE.Mesh(new THREE.SphereGeometry(RADIUS, 32, 20), new THREE.ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {
            uHorizon: { value: new THREE.Color(HORIZON) },
            uZenith: { value: new THREE.Color(ZENITH) },
            uSun: { value: new THREE.Vector3(SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z).normalize() }
        }
    }));
    sky.name = 'sky';
    sky.frustumCulled = false;
    sky.renderOrder = -1;
    sky.onBeforeRender = (renderer, target, camera) => {
        sky.position.copy(camera.position);
        sky.updateMatrixWorld();
        sky.modelViewMatrix.multiplyMatrices(camera.matrixWorldInverse, sky.matrixWorld);
    };
    scene.add(sky);
    scene.fog = new THREE.Fog(HORIZON, HAZE_NEAR, HAZE_FAR);
    return sky;
}
