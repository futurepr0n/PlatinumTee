// Precipitation.js - Rain and snow falling around the camera; every drop is moved on the graphics card
import * as THREE from 'three';

const ACROSS = 44, TALL = 26; // units; the box of weather that travels with the camera
const RAIN = Object.freeze({ drops: 3200, dropsLow: 900, speed: 17, streak: 0.045 });
const SNOW = Object.freeze({ drops: 2600, dropsLow: 800, speed: 1.6, size: 0.085 });
const UNITS_PER_MPH = 0.244; // units a second

const FALL = `
attribute float seed;
uniform float uTime, uSpeed;
uniform vec2 uWind;
uniform vec3 uEye;
varying float vNear;
const vec3 BOX = vec3(${ACROSS}.0, ${TALL}.0, ${ACROSS}.0);
vec3 falling(vec3 base, float at) {
    float pace = uSpeed * (0.8 + 0.4 * seed);
    vec3 p = base * BOX + vec3(uWind.x, -pace, uWind.y) * at;
    return mod(p - uEye, BOX) - BOX * 0.5 + uEye;
}
`;
const RAIN_VERTEX = `${FALL}
attribute float tail;
uniform float uStreak;
void main() {
    vec3 p = falling(position, uTime) - vec3(uWind.x, -uSpeed, uWind.y) * uStreak * tail;
    vec4 view = viewMatrix * vec4(p, 1.0);
    vNear = smoothstep(0.6, 2.5, -view.z) * (1.0 - smoothstep(10.0, 22.0, -view.z)) * (1.0 - 0.8 * tail);
    gl_Position = projectionMatrix * view;
}`;
const SNOW_VERTEX = `${FALL}
uniform float uSize, uHeight;
void main() {
    vec3 p = falling(position, uTime);
    p.xz += vec2(sin(uTime * 1.3 + seed * 40.0), cos(uTime * 1.1 + seed * 70.0)) * 0.35;
    vec4 view = viewMatrix * vec4(p, 1.0);
    vNear = smoothstep(0.8, 2.5, -view.z) * (1.0 - smoothstep(12.0, 22.0, -view.z));
    gl_Position = projectionMatrix * view;
    gl_PointSize = uSize * (0.6 + seed * 0.8) * uHeight * projectionMatrix[1][1] * 0.5 / max(0.5, -view.z);
}`;
const fragment = shape => `
varying float vNear;
uniform vec3 uColour;
uniform float uStrength;
void main() {
    float alpha = vNear * uStrength;
    ${shape}
    gl_FragColor = vec4(uColour, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;

/**
 * @param {Object} sky - {rain, snow}, each 0 to 1
 * @param {Object} options - {wind, low, light}; wind is a {value: Vector2} in mph, light brightens the drops
 * @returns {Object3D|null} null in dry weather
 */
export function createPrecipitation(sky, { wind, low = false, light = 1 }) {
    if (!sky || !(sky.rain > 0 || sky.snow > 0)) return null;
    const isSnow = sky.snow > sky.rain, kind = isSnow ? SNOW : RAIN;
    const count = Math.round((low ? kind.dropsLow : kind.drops) * (0.3 + 0.7 * Math.max(sky.rain, sky.snow)));
    const corners = isSnow ? 1 : 2;
    const position = new Float32Array(count * corners * 3), seed = new Float32Array(count * corners), tail = new Float32Array(count * corners);
    for (let i = 0; i < count; i++) {
        const at = [Math.random(), Math.random(), Math.random()], own = Math.random();
        for (let c = 0; c < corners; c++) {
            position.set(at, (i * corners + c) * 3);
            seed[i * corners + c] = own;
            tail[i * corners + c] = c;
        }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    geometry.setAttribute('tail', new THREE.BufferAttribute(tail, 1));

    const blown = new THREE.Vector2(), eye = new THREE.Vector3(), size = new THREE.Vector2();
    const uniforms = {
        uTime: { value: 0 }, uSpeed: { value: kind.speed }, uWind: { value: blown }, uEye: { value: eye },
        uStreak: { value: RAIN.streak }, uSize: { value: SNOW.size }, uHeight: { value: 800 },
        uColour: { value: new THREE.Color(isSnow ? 0xffffff : 0xc9d6e2).multiplyScalar(light) },
        uStrength: { value: isSnow ? 0.95 : 0.34 + 0.2 * sky.rain }
    };
    const material = new THREE.ShaderMaterial({
        vertexShader: isSnow ? SNOW_VERTEX : RAIN_VERTEX,
        fragmentShader: fragment(isSnow ? 'alpha *= 1.0 - smoothstep(0.2, 0.5, length(gl_PointCoord - 0.5));' : ''),
        uniforms, transparent: true, depthWrite: false
    });
    const mesh = isSnow ? new THREE.Points(geometry, material) : new THREE.LineSegments(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    mesh.onBeforeRender = (renderer, scene, camera) => {
        uniforms.uTime.value = performance.now() / 1000 % 3600;
        eye.copy(camera.position);
        blown.copy(wind.value).multiplyScalar(UNITS_PER_MPH);
        uniforms.uHeight.value = renderer.getDrawingBufferSize(size).y;
        material.uniformsNeedUpdate = true;
    };
    return mesh;
}
