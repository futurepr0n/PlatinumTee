// water.js - Sea and ponds that mirror the sky, glitter toward the sun and break on the shore
import * as THREE from 'three';
import { NOISE, noiseUniform } from '../courses/groundShaders.js';
import { REFLECT, reflectBanks } from './pond.js';
import { HAZE } from './shaders.js';

const SHORE_MARGIN = 45;
const SHORE_STEP = 1.5;
const SHORE_REACH = 25; // units; farther from land there is no surf
const LAND_ABOVE = 0.12;

/**
 * Distance to the nearest land for every spot of sea around the hole
 * @returns {Object} {data, columns, rows, minX, minZ}; data runs 0 at land to 255 at SHORE_REACH
 */
export function shoreDistance(hole) {
    const { bounds, seaLevel } = hole;
    const minX = bounds.minX - SHORE_MARGIN, minZ = bounds.minZ - SHORE_MARGIN;
    const columns = Math.ceil((bounds.maxX + SHORE_MARGIN - minX) / SHORE_STEP) + 1, rows = Math.ceil((bounds.maxZ + SHORE_MARGIN - minZ) / SHORE_STEP) + 1;
    const field = new Float32Array(columns * rows);
    for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) {
        const x = minX + c * SHORE_STEP, z = minZ + r * SHORE_STEP;
        const inside = x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;
        const height = inside ? hole.heightAt(x, z) : hole.far.at(x, z);
        field[r * columns + c] = height > seaLevel + LAND_ABOVE ? 0 : SHORE_REACH;
    }
    // Two sweeps carry the distance outward from every shore
    const sweep = (from, to, by) => {
        for (let i = from; i !== to; i += by) {
            const c = i % columns, r = (i - c) / columns;
            const reach = (dc, dr, cost) => {
                if (c + dc < 0 || c + dc >= columns || r + dr < 0 || r + dr >= rows) return;
                field[i] = Math.min(field[i], field[i + dr * columns + dc] + cost * SHORE_STEP);
            };
            reach(-by, 0, 1); reach(0, -by, 1); reach(-by, -by, Math.SQRT2); reach(by, -by, Math.SQRT2);
        }
    };
    sweep(0, field.length, 1);
    sweep(field.length - 1, -1, -1);
    return { data: Uint8Array.from(field, value => value / SHORE_REACH * 255), columns, rows, minX, minZ };
}

const VERTEX = `
varying vec3 vWorld;
void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
}`;

const fragment = (sea, waves, banks) => `${banks ? 'uniform sampler2D uBanks; uniform vec4 uBankBox;' : ''}
varying vec3 vWorld;
uniform vec3 uSun, uSunColour, uDeep, uBank;
uniform float uTime, uBreeze, uGlitter;
uniform sampler2D uShore;
uniform vec4 uShoreBox;
${NOISE}${HAZE}
void main() {
    vec3 toEye = cameraPosition - vWorld;
    float away = length(toEye);
    vec3 eye = toEye / away;
    vec2 p = vWorld.xz;
    float pixel = max(length(dFdx(p)), length(dFdy(p)));

    // Waves of ever smaller size; those finer than a pixel become roughness instead
    vec2 slope = vec2(0.0);
    float hidden = 0.0, crest = 0.0;
    float size = ${sea ? '0.42' : '1.6'}, steep = ${sea ? '0.085' : '0.014'}, heading = 0.6;
    float gust = uBreeze * (0.55 + 0.9 * noise2(p * 0.02 + uTime * 0.03));
    vec2 bent = p + (vec2(noise2(p * 0.07), noise2(p * 0.07 + 31.0)) - 0.5) * ${sea ? '9.0' : '2.0'};
    for (int i = 0; i < ${waves}; i++) {
        vec2 way = vec2(cos(heading), sin(heading));
        float phase = dot(way, bent) * size + uTime * sqrt(size * 5.4);
        float seen = 1.0 - smoothstep(0.35, 1.6, size * pixel);
        float wave = exp(sin(phase) - 1.0);
        slope += way * wave * cos(phase) * steep * gust * seen;
        crest += wave * seen / float(${waves});
        hidden += steep * steep * gust * gust * (1.0 - seen) * 0.2;
        size *= 1.34;
        steep *= 0.94;
        heading += 2.399;
    }
    vec3 normal = normalize(vec3(-slope.x, 1.0, -slope.y));

    float rough = sqrt(hidden);
    vec3 bounce = reflect(-eye, normal);
    bounce.y = abs(bounce.y) + rough * 0.7; // Seen flat, far waves show their near faces
    bounce = normalize(bounce);
    float facing = max(dot(normal, eye), 0.0);
    float mirror = 0.02 + 0.98 * pow(1.0 - facing, 5.0) / (1.0 + rough * 9.0);
    vec3 sky = textureLod(uSky, skyUv(bounce), 1.0 + min(5.0, rough * 26.0)).rgb;
    ${sea || banks ? '' : `// Trees and banks stand around a pond and darken its edge of the mirror
    float bank = 0.05 + 0.07 * noise2(vec2(atan(bounce.z, bounce.x) * 14.0, 2.0));
    sky = mix(uBank, sky, smoothstep(bank - 0.04, bank + 0.06, bounce.y));`}

    vec3 light = uSunColour * uSun.y * 1.6 + textureLod(uSky, vec2(0.5, 0.95), 7.0).rgb;
    ${banks ? REFLECT : ''}vec3 body = uDeep * light * (0.8 + crest * ${sea ? '0.9' : '0.2'});
    ${sea ? `vec2 shoreUv = (p - uShoreBox.xy) / uShoreBox.zw;
    vec2 within = step(vec2(0.0), shoreUv) * step(shoreUv, vec2(1.0));
    float off = mix(1.0, texture2D(uShore, shoreUv).r, within.x * within.y) * ${SHORE_REACH}.0;
    body = mix(body * 1.0 + vec3(0.02, 0.10, 0.09) * light, body, smoothstep(1.0, 13.0, off));` : ''}
    vec3 colour = mix(body, sky, mirror);

    // The sun's path: the share of tiny facets that happen to face it
    vec3 between = normalize(eye + uSun);
    vec2 lean = between.xz / between.y + slope;
    float spread = ${sea ? '0.0011' : '0.0004'} + hidden * 0.8;
    float facets = exp(-dot(lean, lean) / (2.0 * spread)) / (6.2832 * spread);
    float shine = 0.02 + 0.98 * pow(1.0 - max(dot(between, eye), 0.0), 5.0);
    colour += ${banks ? '(1.0 - bank) * ' : ''}uGlitter * uSunColour * min(facets * shine * 0.17 / max(eye.y, 0.12), 3.0) * (0.35 + 1.1 * noise2(p * vec2(0.9, 1.7) + uTime * 0.5));

    ${sea ? `float torn = noise2(p * 1.3 + uTime * 0.12) * 0.6 + noise2(p * 3.7 - uTime * 0.2) * 0.4;
    // Lines of surf run in, thin out and break up
    float run = off + noise2(p * 0.12) * 5.0 + uTime * 0.9;
    float line = pow(0.5 + 0.5 * sin(run * 1.05), 9.0) * (1.0 - smoothstep(3.0, 13.0, off));
    float wash = 1.0 - smoothstep(0.3, 2.6 + sin(uTime * 0.7 + noise2(p * 0.1) * 9.0) * 0.9, off);
    float caps = smoothstep(0.80, 0.95, noise2(p * vec2(0.16, 0.34) + uTime * 0.16)) * smoothstep(0.42, 0.75, torn) * 0.5 * (1.0 - smoothstep(150.0, 700.0, away));
    float foam = clamp(max(line * smoothstep(0.3, 0.6, torn), wash * smoothstep(0.18, 0.52, torn)) + caps, 0.0, 1.0);
    colour = mix(colour, vec3(0.62) * light, foam * 0.85);` : ''}
    gl_FragColor = vec4(hazed(colour, -eye, away), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;

/**
 * @param {Object} options - {look, theme, time, low, hole, banks, breeze}; breeze scales the waves, 1 being an ordinary day; hole is given for the sea, which has surf
 */
export function waterMaterial({ look, theme, time, low, hole = null, banks = null, breeze = { value: 1 } }) {
    const shore = hole ? shoreDistance(hole) : null;
    let texture = null;
    if (shore) {
        texture = new THREE.DataTexture(shore.data, shore.columns, shore.rows, THREE.RedFormat);
        texture.magFilter = texture.minFilter = THREE.LinearFilter;
        texture.unpackAlignment = 1;
        texture.needsUpdate = true;
    }
    const material = new THREE.ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: fragment(Boolean(hole), low ? 7 : 13, banks),
        uniforms: {
            uSky: look.sky,
            uHaze: look.haze,
            uBreeze: breeze,
            uSun: { value: look.place.sun },
            uSunColour: { value: look.place.sunColour },
            uGlitter: { value: look.place.disc },
            uTime: time,
            uNoise: noiseUniform(),
            uDeep: { value: new THREE.Color(theme.water ?? 0x2f6a80).multiplyScalar(0.42) },
            uBank: { value: new THREE.Color(theme.far).multiplyScalar(0.8) },
            uShore: { value: texture },
            uShoreBox: { value: shore ? new THREE.Vector4(shore.minX - SHORE_STEP / 2, shore.minZ - SHORE_STEP / 2, shore.columns * SHORE_STEP, shore.rows * SHORE_STEP) : new THREE.Vector4(0, 0, 1, 1) }
        }
    });
    if (banks) reflectBanks(material, banks);
    if (texture) material.addEventListener('dispose', () => texture.dispose());
    return material;
}
