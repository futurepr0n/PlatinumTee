// trees.js - Tree shapes one unit tall: tapered wood plus leaf cards lit as rounded clumps
import * as THREE from 'three';
import { createRandom } from '../random.js';
import { foliageTexture } from './foliage.js';

const BARK = { cypress: 0x75685b, pine: 0x6d4f3c, broadleaf: 0x6a5b4b };
const cache = new Map();

/** Collects quads facing any way, each carrying the soft normal of the clump it belongs to */
class Cards {
    constructor(random) {
        this.random = random;
        this.data = { position: [], normal: [], uv: [], color: [] };
    }

    add(centre, right, up, normal, shade) {
        const corners = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];
        const n = normal.clone().normalize();
        for (const [u, v] of corners) {
            this.data.position.push(centre.x + right.x * u + up.x * v, centre.y + right.y * u + up.y * v, centre.z + right.z * u + up.z * v);
            this.data.normal.push(n.x, n.y, n.z);
            this.data.uv.push((u + 1) / 2, (v + 1) / 2);
            this.data.color.push(shade.r, shade.g, shade.b);
        }
    }

    /** A rounded clump: cards scattered through an ellipsoid, darker inside and underneath */
    clump(centre, radius, count, size, colour) {
        const { random } = this;
        for (let i = 0; i < count; i++) {
            const y = 1 - 2 * (i + 0.5) / count, ring = Math.sqrt(1 - y * y), angle = i * 2.4 + random();
            const out = new THREE.Vector3(Math.cos(angle) * ring, y, Math.sin(angle) * ring);
            const depth = 0.55 + random() * 0.4;
            const at = out.clone().multiply(radius).multiplyScalar(depth).add(centre);
            const facing = out.clone().add(new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5)).normalize();
            const right = new THREE.Vector3(0, 1, 0).cross(facing);
            if (right.lengthSq() < 0.01) right.set(1, 0, 0);
            right.normalize().applyAxisAngle(facing, random() * 6.3);
            const up = facing.clone().cross(right);
            const scale = size * (0.8 + random() * 0.4);
            const lit = 0.72 + 0.3 * (y + 1) / 2 + 0.3 * depth * (0.7 + random() * 0.3);
            // Outward normals bent upward make the whole clump shade like one soft volume
            this.add(at, right.multiplyScalar(scale), up.multiplyScalar(scale), out.multiplyScalar(0.7).add(new THREE.Vector3(0, 0.75, 0)), colour.clone().multiplyScalar(lit));
        }
    }

    geometry() {
        const geometry = new THREE.BufferGeometry();
        for (const [name, values] of Object.entries(this.data)) {
            geometry.setAttribute(name, new THREE.Float32BufferAttribute(values, name === 'uv' ? 2 : 3));
        }
        return geometry;
    }
}

/** Tapered limbs between points, merged into one shape */
function wood(limbs) {
    const position = [], normal = [];
    for (const [from, to, thick, thin] of limbs) {
        const span = to.clone().sub(from);
        const limb = new THREE.CylinderGeometry(thin, thick, span.length(), 7, 1, true).toNonIndexed();
        limb.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), span.clone().normalize()));
        limb.translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
        position.push(...limb.attributes.position.array);
        normal.push(...limb.attributes.normal.array);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    return geometry;
}

const vec = (x, y, z) => new THREE.Vector3(x, y, z);
const tone = (random, colour) => new THREE.Color(colour).offsetHSL((random() - 0.5) * 0.03, (random() - 0.5) * 0.08, (random() - 0.5) * 0.04);

/** Coastal cypress: leaning trunk, bare limbs, flat wind-swept shelves of foliage */
function cypress(random, low) {
    const cards = new Cards(random);
    const lean = vec((random() - 0.5) * 0.16, 0.8, (random() - 0.5) * 0.16);
    const fork = lean.clone().multiplyScalar(0.5);
    const limbs = [[vec(0, -0.04, 0), fork, 0.036, 0.024], [fork, lean, 0.024, 0.008]];
    const shelves = 11;
    for (let i = 0; i < shelves; i++) {
        const up = i / (shelves - 1), angle = i * 2.4 + random();
        const out = 0.3 * (1 - up * 0.8) * (0.5 + random() * 0.6);
        const centre = vec(Math.cos(angle) * out + lean.x * up, 0.42 + up * 0.5, Math.sin(angle) * out + lean.z * up);
        const width = 0.13 + random() * 0.05 + 0.03 * (1 - up);
        cards.clump(centre, vec(width, 0.055, width), low ? 6 : 20, low ? 0.115 : 0.068, tone(random, 0x82a35c));
        limbs.push([fork.clone().lerp(lean, Math.max(0, up * 0.9 - 0.1)), centre.clone().add(vec(0, -0.03, 0)), 0.011, 0.004]);
    }
    return { leaves: cards.geometry(), wood: wood(limbs), texture: 'sprays', bark: BARK.cypress };
}

/** Pine: whorls of drooping boughs around a straight trunk */
function pine(random, low) {
    const cards = new Cards(random);
    const whorls = low ? 13 : 23;
    for (let i = 0; i < whorls; i++) {
        const up = i / (whorls - 1), y = 0.17 + up * 0.76;
        const reach = (0.24 * (1 - up) ** 0.8 + 0.035) * (0.85 + random() * 0.3);
        const boughs = up > 0.85 ? 4 : low ? 5 : 6;
        for (let b = 0; b < boughs; b++) {
            const angle = b / boughs * Math.PI * 2 + i * 1.3 + random() * 0.4;
            const droop = 0.5 - up * 0.75 + random() * 0.2;
            const out = vec(Math.cos(angle), -droop, Math.sin(angle)).normalize();
            const half = reach * (0.42 + random() * 0.14);
            const side = vec(-Math.sin(angle), (b % 2 ? 0.75 : -0.75) + (random() - 0.5) * 0.4, Math.cos(angle)).normalize();
            const centre = out.clone().multiplyScalar(half * 0.95).add(vec(0, y, 0));
            const colour = tone(random, 0x7ba466).multiplyScalar(0.72 + 0.3 * up + random() * 0.12);
            cards.add(centre, out.clone().multiplyScalar(half), side.multiplyScalar(half * 0.72), vec(out.x * 0.7, 0.7, out.z * 0.7), colour);
        }
    }
    cards.add(vec(0, 0.95, 0), vec(0, 0.07, 0), vec(0.045, 0, 0), vec(0, 1, 0), tone(random, 0x55794a));
    cards.add(vec(0, 0.95, 0), vec(0, 0.07, 0), vec(0, 0, 0.045), vec(0, 1, 0), tone(random, 0x55794a));
    return { leaves: cards.geometry(), wood: wood([[vec(0, -0.04, 0), vec(0, 0.96, 0), 0.021, 0.003]]), texture: 'needles', bark: BARK.pine };
}

/** Oak-like: forked trunk under a crown of overlapping rounded clumps */
function broadleaf(random, low) {
    const cards = new Cards(random);
    const fork = vec((random() - 0.5) * 0.04, 0.3, (random() - 0.5) * 0.04);
    const limbs = [[vec(0, -0.04, 0), fork, 0.034, 0.024]];
    const clumps = 10;
    for (let i = 0; i < clumps; i++) {
        const y = 1 - 1.7 * (i + 0.5) / clumps, ring = Math.sqrt(1 - Math.min(1, y * y)), angle = i * 2.4 + random() * 0.6;
        const centre = vec(Math.cos(angle) * ring * 0.21, 0.62 + y * 0.19, Math.sin(angle) * ring * 0.21);
        const size = 0.125 + random() * 0.05;
        cards.clump(centre, vec(size, size * 0.85, size), low ? 7 : 22, low ? 0.1 : 0.062, tone(random, 0x8cba5e));
        if (i % 2) limbs.push([fork, centre, 0.015, 0.004]);
    }
    return { leaves: cards.geometry(), wood: wood(limbs), texture: 'leaves', bark: BARK.broadleaf };
}

const KINDS = {
    cypress: [cypress, cypress, cypress, pine],
    pine: [pine, pine],
    mixed: [broadleaf, pine, broadleaf, broadleaf]
};

/**
 * @returns {Array} Variants of {leaves, wood, texture, bark}; geometry is shared by every hole
 */
export function treeShapes(kind, low = false) {
    const key = `${kind}:${low}`;
    if (!cache.has(key)) {
        const random = createRandom(97);
        cache.set(key, (KINDS[kind] ?? KINDS.mixed).map(make => make(random, low)));
    }
    return cache.get(key);
}

const NEAR_FADE = `
float nearFade = smoothstep(11.0, 13.5, length(vViewPosition));
// The offset drops the last stray pixels, which read as specks in the sky
if (nearFade < 0.25 + 0.75 * fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453)) discard;`;

export function leafMaterial(kind, time) {
    const material = new THREE.MeshStandardMaterial({ map: foliageTexture(kind), vertexColors: true, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.9 });
    material.onBeforeCompile = shader => {
        shader.uniforms.uTime = time;
        shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
            .replace('#include <begin_vertex>', `#include <begin_vertex>
float gust = uTime * 1.3 + instanceMatrix[3][0] * 0.21 + instanceMatrix[3][2] * 0.17;
transformed.xz += vec2(sin(gust), cos(gust * 0.8)) * 0.007 * position.y;
transformed.y += sin(uTime * 3.1 + position.x * 40.0 + gust) * 0.0022;`);
        shader.fragmentShader = shader.fragmentShader
            // Shrunken leaf textures lose coverage, which would strip distant trees bare
            .replace('#include <map_fragment>', `#include <map_fragment>
vec2 texels = vMapUv * 256.0;
float shrink = max(0.0, 0.5 * log2(max(dot(dFdx(texels), dFdx(texels)), dot(dFdy(texels), dFdy(texels)))));
diffuseColor.a *= 1.0 + shrink * 0.28;`)
            // Sun shining through leaves lifts the shaded side
            .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vec3(0.13, 0.15, 0.06);')
            .replace('#include <color_fragment>', `#include <color_fragment>${NEAR_FADE}`)
            // Both sides of a card use the clump's normal
            .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
    };
    return material;
}

export function barkMaterial(colour) {
    const material = new THREE.MeshStandardMaterial({ color: colour, roughness: 1 });
    material.onBeforeCompile = shader => {
        shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>${NEAR_FADE}`);
    };
    return material;
}
