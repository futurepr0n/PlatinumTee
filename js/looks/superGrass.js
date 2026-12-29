// Two overlapping patches wrap in world space. The smaller one carries the fine, short blades.
import * as THREE from 'three';
import { createRandom } from '../random.js';

const NEAR = 23000, OUTER = 10000;
const BLADES = 8;

export function sward() {
    const random = createRandom(32);
    const geometry = new THREE.InstancedBufferGeometry();
    const positions = [], tips = [], spots = new Float32Array((NEAR + OUTER) * 4);
    for (let i = 0; i < BLADES; i++) {
        const angle = i * 2.4, x = Math.cos(angle), z = Math.sin(angle);
        const lean = 0.15 + random() * 0.56;
        positions.push(-z, 0, x, z, 0, -x, x * lean, 0.58 + random() * 0.55, z * lean);
        tips.push(0, 0, 1);
    }
    for (let i = 0; i < NEAR + OUTER; i++) {
        spots[i * 4] = random();
        spots[i * 4 + 1] = random();
        spots[i * 4 + 2] = random() * 6.283;
        spots[i * 4 + 3] = (0.6 + random() * 0.72) * (i < NEAR ? 1 : -1);
    }
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(positions.map((_, i) => i % 3 === 1 ? 1 : 0), 3));
    geometry.setAttribute('tip', new THREE.Float32BufferAttribute(tips, 1));
    geometry.setAttribute('spot', new THREE.InstancedBufferAttribute(spots, 4));
    geometry.instanceCount = NEAR + OUTER;
    return geometry;
}

// A spectator can see all four balls, including those resting off the fairway.
export function watchClearings(uniforms) {
    const balls = new Float32Array(8);
    const count = { value: 0 };
    uniforms.uBalls = { value: balls };
    uniforms.uBallCount = count;
    const add = ({ x, z }) => {
        if (count.value >= balls.length / 2) return;
        balls[count.value * 2] = x;
        balls[count.value * 2 + 1] = z;
        count.value++;
    };
    return positions => {
        count.value = 0;
        positions.forEach(add);
    };
}

export const SWARD = `
float outer = step(spot.w, 0.0);
float span = mix(24.0, 48.0, outer);
vec2 centre = cameraPosition.xz + uEye * span * 0.34;
vec2 root = centre + mod(spot.xy * span - centre, span) - span * 0.5;
float radius = distance(centre, root) / span;
float edge = 1.0 - smoothstep(0.18, 0.495, radius);
float fate = fract(spot.z * 13.9);
edge *= smoothstep(0.0, 0.22, edge - fate * 0.78);
if (edge <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
}
float turn = spot.z;
mat2 spin = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
float seed = float(gl_VertexID / 3);
root += spin * vec2(cos(seed * 2.4), sin(seed * 2.4)) * (0.022 + seed * 0.012);
vec2 maskAt = (root - uBounds.xy) / uBounds.zw;
vec4 mask = textureLod(uMask, maskAt, 0.0);
float cut = max(mask.r, mask.g);
float rough = 1.0 - smoothstep(0.24, 0.47, cut);
float fringe = smoothstep(0.035, 0.32, cut) * (1.0 - smoothstep(0.37, 0.48, cut));
float cover = 1.0 - smoothstep(0.29, 0.46, max(mask.a, mask.b));
if (any(lessThan(maskAt, vec2(0.0))) || any(greaterThan(maskAt, vec2(1.0)))) cover = 0.0;
float floorY = groundAt(root);
float away = distance(cameraPosition, vec3(root.x, floorY, root.y));
if (uRocky > 0.0 && cut < 0.5) {
    vec2 slope = vec2(groundAt(root + vec2(1.0, 0.0)), groundAt(root + vec2(0.0, 1.0))) - floorY;
    cover *= 1.0 - smoothstep(0.16, 0.55, bareRock(root, 1.0 - inversesqrt(1.0 + dot(slope, slope))));
}
float clump = noise2(root * 0.93);
float tall = mix(0.039, 0.017, smoothstep(0.2, 0.55, mask.g)) * (1.0 - outer);
tall = mix(tall, uTall * (0.32 + 0.78 * clump) * (1.0 - 0.58 * fringe), rough);
float ballGap = distance(root, uClearing);
for (int i = 0; i < uBallCount; i++) ballGap = min(ballGap, distance(root, uBalls[i]));
float pinGap = distance(root, uPin);
tall *= abs(spot.w) * edge * cover * smoothstep(0.15, 0.64, ballGap) * smoothstep(0.26, 0.55, pinGap);
tall *= 1.0 - smoothstep(8.0 + outer * 10.0, 20.0 + outer * 24.0, away);
// Limit the tallest wind-blown clumps along the sightline to a low ball.
tall = min(tall, 0.13 * min(ballGap, pinGap));
float width = mix(0.0055, 0.011 + 0.009 * outer, rough);
float gust = sin(dot(root, uWind) * 0.07 - uTime * 2.2 + 2.7 * clump);
vec2 wind = uWind * (0.015 + 0.010 * gust) + 0.07 * vec2(gust, sin(uTime * 2.6 + root.y));
vec2 spread = tip > 0.5 ? (spin * position.xz + wind * rough) * tall : spin * position.xz * width;
vec3 transformed = vec3(root.x + spread.x, floorY - 0.003 + position.y * tall, root.y + spread.y);
if (tall < 0.005) transformed = vec3(root.x, floorY - 0.1, root.y);
vRoot = root;
vTip = tip;
vBlade = vec3(rough, mask.g, fract(spot.z * 9.7 + seed * 0.39));
`;

export const BLADE_COLOUR = `
vec3 blade = mix(uFairway, uGreen, vBlade.y);
vec3 wild = roughColour(vRoot) * mix(vec3(0.68, 0.77, 0.61), vec3(1.31, 1.14, 0.89), vBlade.z);
diffuseColor.rgb = mix(blade, wild, vBlade.x) * mix(0.80 - 0.30 * vBlade.x, 1.39, vTip) * (0.84 + 0.32 * vBlade.z);`;
