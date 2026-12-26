// groundShaders.js - Shader pieces for turf, sand, grass blades and water
import * as THREE from 'three';
import { createRandom } from '../random.js';

let noise = null;

/** Random dots the graphics card blends into smooth noise; shared by every hole */
export function noiseUniform() {
    if (!noise) {
        const random = createRandom(11);
        noise = new THREE.DataTexture(Uint8Array.from({ length: 256 * 256 }, () => random() * 256), 256, 256, THREE.RedFormat);
        noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
        noise.magFilter = noise.minFilter = THREE.LinearFilter;
        noise.unpackAlignment = 1;
        noise.needsUpdate = true;
    }
    return { value: noise };
}

export const NOISE = `
float hash21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
uniform sampler2D uNoise;
float noise2(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    return textureLod(uNoise, (i + f * f * (3.0 - 2.0 * f) + 0.5) / 256.0, 0.0).r;
}
float fbm(vec2 p) { return noise2(p) * 0.5 + noise2(p * 2.1 + 7.3) * 0.3 + noise2(p * 4.3 + 3.1) * 0.2; }
`;

// Shared by the ground and the blades standing on it, so the two blend
export const ROUGH = `
uniform vec3 uRough, uRoughDry;
vec3 roughColour(vec2 p) {
    float patches = smoothstep(0.35, 0.75, fbm(p * 0.045) * 0.75 + noise2(p * 0.31) * 0.25);
    return mix(uRough, uRoughDry, patches) * (0.86 + 0.24 * fbm(p * 0.6));
}
`;

// Granite breaks through on banks and in patches on the flat; blades use the same rule so none grow on it
export const ROCK = `
float bareRock(vec2 p, float steep) {
    return smoothstep(0.045, 0.085, steep + (fbm(p * 0.22) - 0.5) * 0.12 + (fbm(p * 0.05 + 9.0) - 0.5) * 0.14);
}
`;

export const GROUND_VERTEX = `
varying vec2 vGround;
varying vec2 vMaskUv;
attribute float shade;
varying float vShade;
varying float vSteep;
uniform vec4 uBounds;
`;

export const GROUND_FRAGMENT = `
varying vec2 vGround;
varying vec2 vMaskUv;
varying float vShade;
uniform sampler2D uMask;
uniform vec3 uFairway, uFairwayLight, uGreen, uSand, uFloor, uRock;
uniform float uRocky;
varying float vSteep;
${NOISE}${ROUGH}${ROCK}
float stripe(float v) { return smoothstep(-0.25, 0.25, sin(v)); }
float gBump = 0.0; // How uneven the surface is here, for lighting

vec3 groundColour() {
    vec4 mask = texture2D(uMask, vMaskUv);
    float away = length(vViewPosition);
    float detail = 1.0 - smoothstep(20.0, 110.0, away);
    float close = 1.0 - smoothstep(6.0, 34.0, away);
    float broad = fbm(vGround * 0.045);
    float blades = noise2(vGround * 5.0) * 0.6 + noise2(vGround * 13.0) * 0.4;
    // Fine streaks lie along the mowing line, like clipped turf
    vec2 lie = vec2(dot(vGround, vec2(0.82, 0.57)), dot(vGround, vec2(-0.57, 0.82)));
    float turf = noise2(lie * vec2(34.0, 9.0)) * 0.6 + noise2(lie * vec2(70.0, 22.0)) * 0.4;

    vec3 rough = roughColour(vGround) * (1.0 + detail * (blades - 0.5) * 0.5 + close * (turf - 0.5) * 0.45);

    // Needles and leaf litter gather under trees
    rough = mix(rough, uFloor * (0.75 + 0.5 * fbm(vGround * 0.9)) * (1.0 + detail * (blades - 0.5) * 0.4), smoothstep(0.03, 0.2, vShade));

    if (uRocky > 0.0) {
        // Banded by ice and spotted with lichen
        float bare = bareRock(vGround, vSteep);
        float bands = noise2(vec2(vGround.x * 0.5 + vGround.y * 0.3, vGround.y * 2.4 - vGround.x * 1.2));
        vec3 rock = uRock * (0.72 + 0.42 * bands + 0.24 * detail * (blades - 0.5));
        rock = mix(rock, uRock * vec3(0.62, 0.68, 0.5), smoothstep(0.62, 0.8, fbm(vGround * 1.1 + 5.0)) * 0.6);
        rough = mix(rough, rock, bare);
    }

    float mow = stripe(lie.x * 0.9);
    vec3 fairway = mix(uFairway, uFairwayLight, mow * 0.7 + (broad - 0.5) * 0.5);
    fairway = mix(fairway, uRoughDry, smoothstep(0.62, 0.9, fbm(vGround * 0.13 + 40.0)) * 0.22);
    fairway *= 0.97 + detail * (blades - 0.5) * 0.14 + close * (turf - 0.5) * 0.3;

    float cross1 = stripe((vGround.x - vGround.y) * 1.7), cross2 = stripe((vGround.x + vGround.y) * 1.7);
    vec3 green = uGreen * (0.95 + 0.035 * cross1 + 0.035 * cross2 + (broad - 0.5) * 0.12 + close * (turf - 0.5) * 0.12);

    float rake = sin(vGround.x * 9.0 + vGround.y * 5.0 + noise2(vGround * 0.5) * 9.0);
    vec3 sand = uSand * (0.9 + 0.16 * fbm(vGround * 0.7) + detail * rake * 0.045 + detail * (noise2(vGround * 26.0) - 0.5) * 0.14);
    // Damp, shaded sand below the lip opens out to a bright floor
    sand *= mix(vec3(0.74, 0.7, 0.66), vec3(1.0), smoothstep(0.5, 0.95, mask.b));
    // Worn asphalt: grit, stains, and dusty edges
    vec3 path = vec3(0.45, 0.435, 0.41) * (0.82 + 0.3 * fbm(vGround * 0.8) + detail * (noise2(vGround * 40.0) - 0.5) * 0.3);
    path = mix(vec3(0.56, 0.5, 0.38), path, smoothstep(0.5, 0.85, mask.a + (noise2(vGround * 4.0) - 0.5) * 0.25));

    float ragged = (noise2(vGround * 1.8) - 0.5) * 0.22 + close * (turf - 0.5) * 0.12;
    float onPath = smoothstep(0.4, 0.6, mask.a + ragged * 0.6);
    float onFairway = smoothstep(0.42, 0.58, mask.r + ragged * 0.25);
    float onFringe = smoothstep(0.06, 0.14, mask.g), onGreen = smoothstep(0.46, 0.54, mask.g);
    float onSand = smoothstep(0.42, 0.52, mask.b + ragged * 0.4);
    vec3 colour = mix(rough, path, onPath);
    // A band of first cut between fairway and rough
    colour = mix(colour, mix(rough, uFairway, 0.55), smoothstep(0.05, 0.3, mask.r) * (1.0 - onPath));
    colour = mix(colour, fairway, onFairway);
    colour = mix(colour, uFairwayLight * (0.94 + close * (turf - 0.5) * 0.25), onFringe);
    colour = mix(colour, green, onGreen);
    float lip = smoothstep(0.12, 0.42, mask.b + ragged * 0.6) * (1.0 - smoothstep(0.42, 0.7, mask.b));
    colour = mix(colour, sand, onSand);
    colour *= 1.0 - 0.45 * lip;
    gBump = mix(mix(mix(0.55, 0.16, onFairway), 0.05, onGreen), 0.3, onSand) * detail;
    return colour * (1.0 - vShade);
}

vec3 bumpNormal(vec3 flatNormal) {
    vec2 e = vec2(0.09, 0.0);
    float here = noise2(vGround * 3.1) + 0.5 * noise2(vGround * 8.0);
    vec2 slope = vec2(noise2((vGround + e.xy) * 3.1) + 0.5 * noise2((vGround + e.xy) * 8.0), noise2((vGround + e.yx) * 3.1) + 0.5 * noise2((vGround + e.yx) * 8.0)) - here;
    return normalize(flatNormal - (viewMatrix * vec4(slope.x, 0.0, slope.y, 0.0)).xyz * gBump * 1.6);
}
`;

/** The same surfaces with a tenth of the work: three looks at a texture and no bumps */
export const SIMPLE_GROUND_FRAGMENT = `
varying vec2 vGround;
varying vec2 vMaskUv;
varying float vShade;
varying float vSteep;
uniform sampler2D uMask, uNoise;
uniform vec3 uRough, uRoughDry, uFairway, uFairwayLight, uGreen, uSand, uFloor, uRock;
uniform float uRocky;
vec3 groundColour() {
    vec4 mask = texture2D(uMask, vMaskUv);
    float detail = 1.0 - smoothstep(12.0, 60.0, length(vViewPosition));
    float broad = texture2D(uNoise, vGround * 0.0006).r;
    float fine = (texture2D(uNoise, vGround * 0.021).r - 0.5) * detail;
    vec3 colour = mix(uRough, uRoughDry, smoothstep(0.3, 0.8, broad)) * (0.98 + fine * 0.35);
    colour = mix(colour, uFloor, smoothstep(0.03, 0.2, vShade));
    colour = mix(colour, uRock * (0.95 + fine * 0.3), uRocky * smoothstep(0.045, 0.085, vSteep + (broad - 0.5) * 0.1));
    colour = mix(colour, vec3(0.44, 0.42, 0.39), smoothstep(0.4, 0.6, mask.a));
    float mow = smoothstep(-0.25, 0.25, sin(dot(vGround, vec2(0.82, 0.57)) * 0.9));
    colour = mix(colour, mix(uFairway, uFairwayLight, mow * 0.7) * (0.98 + fine * 0.12), smoothstep(0.3, 0.58, mask.r));
    colour = mix(colour, uFairwayLight * 0.95, smoothstep(0.06, 0.14, mask.g));
    colour = mix(colour, uGreen * (0.97 + 0.03 * mow), smoothstep(0.46, 0.54, mask.g));
    colour = mix(colour, uSand * (0.97 + fine * 0.12), smoothstep(0.42, 0.52, mask.b));
    return colour * (1.0 - vShade);
}
`;

export const WATER_FRAGMENT = `
varying vec2 vGround;
uniform float uTime;
${NOISE}
vec3 rippled(vec3 flatNormal, float away) {
    vec2 p = vGround * 0.55;
    vec2 drift = vec2(uTime * 0.35, uTime * 0.22);
    vec2 slope = vec2(noise2(p + drift) - noise2(p + drift + vec2(0.35, 0.0)), noise2(p * 1.7 - drift) - noise2(p * 1.7 - drift + vec2(0.0, 0.35)));
    return normalize(flatNormal + (viewMatrix * vec4(slope.x, 0.0, slope.y, 0.0)).xyz * 0.35 / (1.0 + away * 0.012));
}
`;
