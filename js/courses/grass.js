// grass.js - Blades standing in the rough around the camera; placed entirely on the graphics card
import * as THREE from 'three';
import { sward, watchClearings, SWARD, BLADE_COLOUR } from '../looks/superGrass.js';
import { createRandom } from '../random.js';
import { noiseUniform, NOISE, ROUGH, ROCK } from './groundShaders.js';

const PATCH = 60; // units across; tufts wrap round as the camera moves
const TUFTS = 15000;
const BLADES = 6;

function tuftGeometry() {
    const random = createRandom(7);
    const position = [], bend = [];
    for (let i = 0; i < BLADES; i++) {
        const angle = i / BLADES * Math.PI * 2 + random(), out = random() * 0.16;
        const [x, z] = [Math.cos(angle * 3) * out, Math.sin(angle * 3) * out];
        const [sx, sz] = [Math.cos(angle) * 0.017, Math.sin(angle) * 0.017];
        const tall = 0.65 + random() * 0.35;
        const tip = [x - sz * 6 * random(), tall, z + sx * 6 * random()];
        position.push(x - sx, 0, z - sz, x + sx, 0, z + sz, ...tip);
        bend.push(0, 0, 1);
    }
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(position.map((_, i) => i % 3 === 1 ? 1 : 0), 3));
    geometry.setAttribute('tip', new THREE.Float32BufferAttribute(bend, 1));
    const spots = [];
    for (let i = 0; i < TUFTS; i++) spots.push(random() * PATCH, random() * PATCH, random() * 6.283, 0.6 + random() * 0.6);
    geometry.setAttribute('spot', new THREE.InstancedBufferAttribute(new Float32Array(spots), 4));
    geometry.instanceCount = TUFTS;
    return geometry;
}

/**
 * @param {Object} options - {grid, mask, bounds, theme, time, clearing, wind, pin, look}; wind is {value: Vector2} in mph; clearing is the ball's x, z
 */
export function createGrass({ grid, mask, bounds, theme, time, clearing, wind, pin, look = null }) {
    const fine = look?.name === 'super';
    const heights = new THREE.DataTexture(Float32Array.from(grid.heights), grid.columns, grid.rows, THREE.RedFormat, THREE.FloatType);
    heights.needsUpdate = true;
    const uniforms = {
        uTime: time,
        uNoise: noiseUniform(),
        uClearing: clearing,
        uWind: wind,
        uEye: { value: new THREE.Vector2() },
        uHeights: { value: heights },
        uGrid: { value: new THREE.Vector3(grid.minX, grid.minZ, grid.spacing) },
        uMask: { value: mask },
        uBounds: { value: new THREE.Vector4(bounds.minX, bounds.minZ, bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) },
        uRocky: { value: theme.rock ? 1 : 0 },
        uTall: { value: theme.grassHeight },
        uRough: { value: new THREE.Color(theme.rough) },
        uRoughDry: { value: new THREE.Color(theme.roughDry) }
    };
    if (fine) {
        uniforms.uPin = { value: new THREE.Vector2(pin.x, pin.z) };
        uniforms.uFairway = { value: new THREE.Color(theme.fairway) };
        uniforms.uGreen = { value: new THREE.Color(theme.green) };
    }
    const material = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.95 });
    material.onBeforeCompile = shader => {
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
attribute vec4 spot;
attribute float tip;
uniform float uTime, uTall, uRocky;
uniform vec2 uEye, uClearing, uWind;
uniform vec3 uGrid;
uniform vec4 uBounds;
uniform highp sampler2D uHeights;
uniform sampler2D uMask;
varying float vTip;
varying vec2 vRoot;
float groundAt(vec2 p) {
    vec2 last = vec2(textureSize(uHeights, 0)) - 1.0001;
    vec2 g = clamp((p - uGrid.xy) / uGrid.z, vec2(0.0), last);
    ivec2 c = ivec2(g);
    vec2 f = g - vec2(c);
    float right = texelFetch(uHeights, c + ivec2(1, 0), 0).r, below = texelFetch(uHeights, c + ivec2(0, 1), 0).r;
    if (f.x + f.y <= 1.0) {
        float corner = texelFetch(uHeights, c, 0).r;
        return corner + (right - corner) * f.x + (below - corner) * f.y;
    }
    float corner = texelFetch(uHeights, c + ivec2(1, 1), 0).r;
    return corner + (below - corner) * (1.0 - f.x) + (right - corner) * (1.0 - f.y);
}
${NOISE}${ROCK}`)
            .replace('#include <begin_vertex>', fine ? SWARD : `
vec2 root = uEye + mod(spot.xy - uEye, ${PATCH}.0) - ${PATCH / 2}.0;
vec2 maskAt = (root - uBounds.xy) / uBounds.zw;
vec4 mask = texture2D(uMask, maskAt);
float onRough = 1.0 - smoothstep(0.04, 0.3, max(max(mask.r, mask.g), max(mask.b, mask.a)));
onRough *= step(0.0, maskAt.x) * step(maskAt.x, 1.0) * step(0.0, maskAt.y) * step(maskAt.y, 1.0);
if (uRocky > 0.0) {
    float here = groundAt(root);
    vec2 slope = vec2(groundAt(root + vec2(1.0, 0.0)), groundAt(root + vec2(0.0, 1.0))) - here;
    onRough *= 1.0 - smoothstep(0.2, 0.6, bareRock(root, 1.0 - 1.0 / sqrt(1.0 + dot(slope, slope))));
}
float edge = 1.0 - smoothstep(${PATCH * 0.3}.0, ${PATCH * 0.49}, distance(root, uEye));
float tall = uTall * spot.w * onRough * edge * (0.55 + 0.9 * noise2(root * 0.35));
tall *= 0.35 + 0.65 * smoothstep(0.3, 1.4, distance(root, uClearing)); // The ball stays easy to see
float turn = spot.z;
vec2 across = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * position.xz * step(0.03, tall);
float blow = min(length(uWind) / 14.0, 1.8);
float gustFront = 0.5 + 0.5 * sin(dot(root, uWind) * 0.02 - uTime * (0.9 + blow) + noise2(root * 0.08) * 4.0); // Gusts cross the grass downwind
vec2 wind = vec2(sin(uTime * 1.9 + root.x * 0.35 + root.y * 0.2), cos(uTime * 1.4 + root.y * 0.3)) * (0.05 + 0.1 * blow)
    + uWind / 14.0 * (0.12 + 0.2 * gustFront);
vTip = tip;
vRoot = root;
vec3 transformed = vec3(root.x + across.x, groundAt(root) - 0.015 + position.y * tall, root.y + across.y);
transformed.xz += wind * tip * tall;`);
        shader.fragmentShader = shader.fragmentShader
            .replace('void main() {', `varying float vTip;\nvarying vec2 vRoot;\n${NOISE}${ROUGH}\nvoid main() {`)
            .replace('#include <color_fragment>', fine ? BLADE_COLOUR : 'diffuseColor.rgb = roughColour(vRoot) * mix(0.62, 1.5, vTip) * (0.85 + 0.3 * hash21(floor(vRoot * 9.0)));')
            .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
        if (fine) {
            shader.vertexShader = 'varying vec3 vBlade; uniform vec2 uPin, uBalls[4]; uniform int uBallCount;\n' + shader.vertexShader;
            shader.fragmentShader = 'varying vec3 vBlade; uniform vec3 uFairway, uGreen;\n' + shader.fragmentShader;
        }
    };
    look?.finish(material, 'grass', { through: fine ? 0.72 : 1.5 });
    const mesh = new THREE.Mesh(fine ? sward() : tuftGeometry(), material);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    const ahead = new THREE.Vector3();
    mesh.onBeforeRender = (renderer, scene, camera) => {
        // Centre the patch in front of the camera, where it is seen
        camera.getWorldDirection(ahead).setY(0).normalize();
        if (fine) return uniforms.uEye.value.set(ahead.x, ahead.z);
        uniforms.uEye.value.set(camera.position.x + ahead.x * PATCH * 0.36, camera.position.z + ahead.z * PATCH * 0.36);
    };
    const patch = { mesh, dispose: () => heights.dispose() };
    if (fine) patch.watchClearings = watchClearings(uniforms);
    return patch;
}
