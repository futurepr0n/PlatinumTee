// Surface relief changes the light only. Keep the ball and pin on the surveyed triangles.
import { terrainLight, shadeTerrain } from './terrainLight.js';
import * as THREE from 'three';
import { gravel } from './gravel.js';
import { createRandom } from '../random.js';

const SIZE = 256;

// A tile of overlapping tapered strokes. Wrap each stroke, including its shadow, across the seam.
export function turfTexture() {
    const random = createRandom(456), count = SIZE * SIZE;
    const blades = new Float32Array(count);
    const at = (x, y) => (y & (SIZE - 1)) * SIZE + (x & (SIZE - 1));
    for (let i = 0; i < 18000; i++) {
        const x = random() * SIZE, y = random() * SIZE;
        const lean = (random() - 0.5) * 1.6, length = 3 + random() * 7;
        const tint = random() * 0.65 + 0.35;
        for (let j = 0; j < length; j++) {
            const stem = x + lean * j, left = Math.floor(stem), row = Math.floor(y + j);
            const tip = j / length, width = 1 - tip * tip;
            const tone = tint * (tip - 0.33) * width;
            blades[at(left, row)] += tone * (1 - (stem - left));
            blades[at(left + 1, row)] += tone * (stem - left);
            blades[at(left - 1, row)] -= 0.08 * width;
        }
    }
    // Pack slopes, brightness and sand grain together so mip filtering softens all four.
    const data = new Uint8ClampedArray(count * 4);
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
        const i = at(x, y) * 4;
        data[i] = 128 + 185 * (blades[at(x - 1, y)] - blades[at(x + 1, y)]);
        data[i + 1] = 128 + 185 * (blades[at(x, y - 1)] - blades[at(x, y + 1)]);
        data[i + 2] = 153 + 225 * blades[i / 4];
        data[i + 3] = random() * 255;
    }
    const texture = new THREE.DataTexture(new Uint8Array(data.buffer), SIZE, SIZE);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 8;
    texture.needsUpdate = true;
    return texture;
}

const DETAIL = `
    float cut = max(onGreen, onFairway);
    float lawn = (1.0 - onSand) * (1.0 - onPath);
    float granite = uRocky > 0.0 ? (1.0 - cut) * bareRock(vGround, vSteep) : 0.0;
    lawn *= 1.0 - granite;

    // Neighbouring mower passes bend the blades in opposite directions.
    vec2 across = vec2(0.82, 0.57), along = vec2(-0.57, 0.82);
    float mower = (mow - 0.5) * onFairway + (cross1 - cross2) * 0.35 * onGreen;
    vec3 eye = inverseTransformDirection(normalize(vViewPosition), viewMatrix);
    float sheen = dot(eye.xz, along);
    float nap = stripe(lie.y * 0.74 + 0.12 * (broad - 0.5));
    float wear = fbm(vGround * 0.47 + 6.0) - 0.5;
    colour *= 1.0 + lawn * (cut * ((nap - 0.5) * 0.09 + wear * 0.22) + mower * (0.065 + sheen * 0.12));
    colour *= mix(vec3(1.0), vec3(1.04, 0.97, 0.84), lawn * smoothstep(0.54, 0.82, broad + wear * 0.36));

    // Separate scales keep the clipped green fine without stretching the texture at a mask edge.
    vec4 coarse = texture2D(uTurf, lie * 0.29) - 0.5;
    vec4 fine = texture2D(uTurf, lie * 0.57 + 0.3) - 0.5;
    vec3 fibre = mix(coarse.rgb, fine.rgb, 0.32 + 0.6 * onGreen);
    colour *= 1.0 + lawn * fibre.b * (1.14 - 0.26 * onGreen) + onSand * fine.a * 0.23;
    vec2 slope = (across * fibre.x + along * fibre.y) * lawn * (0.48 - cut * 0.20 - onGreen * 0.11);

    float rakePhase = lie.x * 39.0 + 4.0 * sin(lie.y * 0.7) + 2.0 * wear;
    float ridges = cos(rakePhase) * (1.0 - smoothstep(0.7, 3.0, fwidth(rakePhase)));
    slope += onSand * (across * ridges * 0.10 + vec2(coarse.a, fine.a) * 0.14);
    // Mip filtering keeps the smallest grains steady on a low approach.
    float stone = max(onPath, granite) * (1.0 - onSand);
    vec4 grit = texture2D(uGravel, vGround * 0.89);
    vec4 fault = texture2D(uGravel, lie * vec2(0.049, 0.102) + 0.022 * wear);
    gBump *= 1.0 - 0.89 * stone;
    colour *= 1.0 + stone * (0.85 * (grit.b - 0.5) + 0.40 * fine.a);
    colour *= 1.0 + granite * (0.40 * (fault.b - 0.5) - 0.21 * fault.a);
    slope += stone * ((grit.rg - 0.5) * 0.67 + granite * (fault.rg - 0.5) * 0.39);
    gRelief = slope;

    // The small ball can fall between shadow samples. Fade contact as it lifts off.
    float groundY = cameraPosition.y - dot(vViewPosition, viewMatrix[1].xyz);
    float gap = uBall.y - groundY;
    float contact = smoothstep(0.0, 0.07, gap) * (1.0 - smoothstep(0.10, 0.36, gap));
    vec2 offset = vGround - uBall.xz;
    colour *= 1.0 - 0.53 * contact * exp(-dot(offset, offset) * 78.0);
`;

function detailGround(shader, texture, stones, contact) {
    shader.uniforms.uGravel = { value: stones };
    shader.uniforms.uBall = { value: contact };
    shader.uniforms.uTurf = { value: texture };
    shader.fragmentShader = shader.fragmentShader
        .replace('vec3 groundColour() {', 'uniform vec3 uBall;\nuniform sampler2D uTurf, uGravel;\nvec2 gRelief;\nvec3 groundColour() {')
        .replace('smoothstep(0.42, 0.58, mask.r', 'smoothstep(0.478, 0.522, mask.r')
        .replace('smoothstep(0.05, 0.3, mask.r)', 'smoothstep(0.22, 0.28, mask.r)')
        .replace('smoothstep(0.4, 0.6, mask.a', 'smoothstep(0.45, 0.55, mask.a')
        .replace('return colour * (1.0 - vShade);', DETAIL + 'return colour * (1.0 - vShade);')
        .replace('normal = bumpNormal(normal);', `normal = bumpNormal(normal);
normal = normalize(normal + mat3(viewMatrix) * vec3(gRelief.x, 0.0, gRelief.y));`);
}

export function finishTurf(ground, grass, grid, place, contact) {
    const light = terrainLight(grid, place.sun), turf = turfTexture(), stones = gravel();
    const finish = (material, spot) => {
        const before = material.onBeforeCompile;
        const key = material.customProgramCacheKey();
        material.customProgramCacheKey = () => 'super:' + key;
        material.onBeforeCompile = (shader, renderer) => {
            before.call(material, shader, renderer);
            shadeTerrain(shader, spot, light, grid, place);
            if (material === ground) detailGround(shader, turf, stones, contact);
        };
    };
    finish(ground, 'vGround');
    if (grass) finish(grass, 'vRoot');
    ground.addEventListener('dispose', () => {
        turf.dispose();
        stones.dispose();
        light.dispose();
    });
}
