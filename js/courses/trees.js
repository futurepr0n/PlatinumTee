// trees.js - Tree shapes one unit tall: tapered wood plus leaf cards lit as rounded clumps
import * as THREE from 'three';
import { createRandom } from '../random.js';
import { foliageTexture } from './foliage.js';
import { kindsOf } from './treePlacement.js';

const BARK = { cypress: 0x75685b, pine: 0x6d4f3c, broadleaf: 0x6a5b4b, tallPine: 0x7d5a45, palm: 0x8a7a63, shrub: 0x4f4334 };
const cache = new Map();

const sized = (low, light, simple, full) => (low === 'light' ? light : low ? simple : full);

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

    /** One picture bent along a line of points, for fronds */
    strip(points, half, normal, shade) {
        const n = normal.clone().normalize();
        for (let i = 1; i < points.length; i++) {
            const ends = [[points[i - 1], (i - 1) / (points.length - 1)], [points[i], i / (points.length - 1)]];
            for (const [end, side] of [[0, -1], [1, -1], [1, 1], [0, -1], [1, 1], [0, 1]]) {
                const [at, u] = ends[end];
                this.data.position.push(at.x + half.x * side, at.y + half.y * side, at.z + half.z * side);
                this.data.normal.push(n.x, n.y, n.z);
                this.data.uv.push(u, (side + 1) / 2);
                this.data.color.push(shade.r, shade.g, shade.b);
            }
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
function wood(limbs, low) {
    const position = [], normal = [];
    const kept = low === 'light' ? limbs.filter(([, , thick]) => thick > 0.0135) : limbs; // Twigs hide in the leaves
    for (const [from, to, thick, thin] of kept) {
        const span = to.clone().sub(from);
        const limb = new THREE.CylinderGeometry(thin, thick, span.length(), low === 'light' ? 4 : 7, 1, true).toNonIndexed();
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
        cards.clump(centre, vec(width, 0.055, width), sized(low, 3, 6, 20), sized(low, 0.15, 0.115, 0.068), tone(random, 0x82a35c));
        limbs.push([fork.clone().lerp(lean, Math.max(0, up * 0.9 - 0.1)), centre.clone().add(vec(0, -0.03, 0)), 0.011, 0.004]);
    }
    return { leaves: cards.geometry(), wood: wood(limbs, low), texture: 'sprays', bark: BARK.cypress };
}

/** Pine: whorls of drooping boughs around a straight trunk */
function pine(random, low) {
    const cards = new Cards(random);
    const whorls = sized(low, 9, 13, 23);
    for (let i = 0; i < whorls; i++) {
        const up = i / (whorls - 1), y = 0.17 + up * 0.76;
        const reach = (0.24 * (1 - up) ** 0.8 + 0.035) * (0.85 + random() * 0.3);
        const boughs = up > 0.85 ? 4 : sized(low, 4, 5, 6);
        for (let b = 0; b < boughs; b++) {
            const angle = b / boughs * Math.PI * 2 + i * 1.3 + random() * 0.4;
            const droop = 0.5 - up * 0.75 + random() * 0.2;
            const out = vec(Math.cos(angle), -droop, Math.sin(angle)).normalize();
            const half = reach * (0.42 + random() * 0.14) * sized(low, 1.2, 1, 1);
            const side = vec(-Math.sin(angle), (b % 2 ? 0.75 : -0.75) + (random() - 0.5) * 0.4, Math.cos(angle)).normalize();
            const centre = out.clone().multiplyScalar(half * 0.95).add(vec(0, y, 0));
            const colour = tone(random, 0x7ba466).multiplyScalar(0.72 + 0.3 * up + random() * 0.12);
            cards.add(centre, out.clone().multiplyScalar(half), side.multiplyScalar(half * 0.72), vec(out.x * 0.7, 0.7, out.z * 0.7), colour);
        }
    }
    cards.add(vec(0, 0.95, 0), vec(0, 0.07, 0), vec(0.045, 0, 0), vec(0, 1, 0), tone(random, 0x55794a));
    cards.add(vec(0, 0.95, 0), vec(0, 0.07, 0), vec(0, 0, 0.045), vec(0, 1, 0), tone(random, 0x55794a));
    return { leaves: cards.geometry(), wood: wood([[vec(0, -0.04, 0), vec(0, 0.96, 0), 0.021, 0.003]], low), texture: 'needles', bark: BARK.pine };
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
        cards.clump(centre, vec(size, size * 0.85, size), sized(low, 3, 7, 22), sized(low, 0.14, 0.1, 0.062), tone(random, 0x8cba5e));
        if (i % 2) limbs.push([fork, centre, 0.015, 0.004]);
    }
    return { leaves: cards.geometry(), wood: wood(limbs, low), texture: 'leaves', bark: BARK.broadleaf };
}

/** Loblolly pine: a long bare trunk with loose clouds of needles at the top */
function tallPine(random, low) {
    const cards = new Cards(random);
    const lean = (random() - 0.5) * 0.04;
    const limbs = [[vec(0, -0.03, 0), vec(lean, 0.96, 0), 0.02, 0.006]];
    for (let i = 0; i < 9; i++) {
        const up = i / 8, y = 0.57 + up * 0.38, angle = i * 2.4 + random();
        const out = 0.115 * (1 - up * 0.75) * (0.7 + random() * 0.5);
        const centre = vec(Math.cos(angle) * out + lean * y, y, Math.sin(angle) * out);
        const size = 0.062 + 0.022 * (1 - up);
        cards.clump(centre, vec(size, size * 0.62, size), sized(low, 3, 6, 14), sized(low, 0.08, 0.062, 0.045), tone(random, 0x6f9455));
        limbs.push([vec(lean * y, y - 0.04, 0), centre, 0.006, 0.002]);
    }
    return { leaves: cards.geometry(), wood: wood(limbs, low), texture: 'sprays', bark: BARK.tallPine };
}

/** Palm: a slim curved trunk under a crown of arching fronds */
function palm(random, low) {
    const cards = new Cards(random);
    const bend = 0.05 + random() * 0.06;
    const spine = t => vec(bend * t * t, t * 0.87, 0);
    const limbs = Array.from({ length: 5 }, (_, i) => [spine(i / 5 - (i ? 0 : 0.03)), spine((i + 1) / 5), 0.019 - i * 0.0015, 0.0175 - i * 0.0015]);
    const top = spine(1);
    const fronds = sized(low, 8, 10, 18);
    for (let i = 0; i < fronds; i++) {
        const angle = i * 2.4 + random() * 0.4, lift = 0.75 - 1.5 * i / fronds + random() * 0.15;
        const outward = vec(Math.cos(angle), 0, Math.sin(angle)), side = vec(-Math.sin(angle), 0, Math.cos(angle));
        const colour = tone(random, i > fronds * 0.8 ? 0xa39a5c : 0x86b154).multiplyScalar(0.8 + 0.2 * (1 - i / fronds));
        const inner = outward.clone().setY(lift).normalize(), outer = outward.clone().setY(lift - 1.1).normalize();
        const elbow = inner.clone().multiplyScalar(0.125).add(top), tip = outer.clone().multiplyScalar(0.115).add(elbow);
        cards.strip([top, elbow, tip], side.multiplyScalar(0.052), vec(outward.x * 0.4, 0.9, outward.z * 0.4), colour);
    }
    return { leaves: cards.geometry(), wood: wood(limbs, low), texture: 'frond', bark: BARK.palm };
}

/** Gorse: a dense dark mound covered in yellow flowers */
function gorse(random, low) {
    const cards = new Cards(random);
    cards.clump(vec(0, 0.42, 0), vec(0.78, 0.55, 0.78), sized(low, 7, 16, 34), sized(low, 0.55, 0.42, 0.3), tone(random, 0x5d7038));
    cards.clump(vec(0, 0.5, 0), vec(0.86, 0.58, 0.86), sized(low, 5, 8, 22), sized(low, 0.22, 0.17, 0.17), tone(random, 0xe0bd35));
    return { leaves: cards.geometry(), wood: wood([[vec(0, -0.1, 0), vec(0, 0.4, 0), 0.05, 0.02]], low), texture: 'sprays', bark: BARK.shrub };
}

const MAKERS = { cypress, pine, broadleaf, tallPine, palm, gorse };

/**
 * How simple a view's trees are: false for the finest, true for simple, 'light' for the simplest.
 * Below the enhanced look they are always a step simpler than it would draw on the same device.
 * @param {Object} view - {rich, simple} from the look, low for phones and TVs, near for the hole's own trees
 */
export function treeDetail({ rich, simple, low, near }) {
    if (simple) return 'light';
    const plain = low || !near;
    if (rich) return plain;
    return plain ? 'light' : true;
}

/**
 * @returns {Array} Variants of {leaves, wood, texture, bark}; geometry is shared by every hole
 */
export function treeShapes(theme, low = false) { // low is true for simple trees, 'light' for the simplest
    const kinds = kindsOf(theme);
    const key = `${kinds}:${low}`;
    if (!cache.has(key)) {
        const random = createRandom(97);
        cache.set(key, kinds.map(name => MAKERS[name](random, low)));
    }
    return cache.get(key);
}

const NEAR_FADE = `
float nearFade = smoothstep(11.0, 13.5, length(vViewPosition));
// The offset drops the last stray pixels, which read as specks in the sky
if (nearFade < 0.25 + 0.75 * fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453)) discard;`;

function leafSilhouette(shader, time, sway) {
    shader.uniforms.uTime = time;
    shader.uniforms.uSway = sway;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime, uSway;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
float gust = uTime * 1.3 + instanceMatrix[3][0] * 0.21 + instanceMatrix[3][2] * 0.17;
transformed.xz += vec2(sin(gust), cos(gust * 0.8)) * 0.007 * uSway * position.y;
transformed.y += sin(uTime * 3.1 + position.x * 40.0 + gust) * 0.0022 * uSway;`);
    shader.fragmentShader = shader.fragmentShader
        // Shrunken leaf textures lose coverage, which would strip distant trees bare
        .replace('#include <map_fragment>', `#include <map_fragment>
vec2 texels = vMapUv * 256.0;
float shrink = max(0.0, 0.5 * log2(max(dot(dFdx(texels), dFdx(texels)), dot(dFdy(texels), dFdy(texels)))));
diffuseColor.a *= 1.0 + shrink * 0.28;`);
}

// A still shadow under moving foliage is particularly visible on the fairway.
export function leafDepth(material, time, sway) {
    const depth = new THREE.MeshDepthMaterial({ map: material.map, alphaTest: material.alphaTest, side: THREE.DoubleSide });
    depth.onBeforeCompile = shader => leafSilhouette(shader, time, sway);
    material.addEventListener('dispose', () => depth.dispose());
    return depth;
}

/** @param {Object} [sway] - {value}; 1 moves the leaves as an ordinary breeze does */
export function leafMaterial(kind, time, sway = { value: 1 }, simple = false) {
    const shared = { map: foliageTexture(kind), vertexColors: true, alphaTest: 0.4, side: THREE.DoubleSide };
    const material = simple ? new THREE.MeshLambertMaterial(shared) : new THREE.MeshStandardMaterial({ ...shared, roughness: 0.9 });
    material.onBeforeCompile = shader => {
        leafSilhouette(shader, time, sway);
        shader.fragmentShader = shader.fragmentShader
            // Sun shining through leaves lifts the shaded side
            .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vec3(0.13, 0.15, 0.06);')
            .replace('#include <color_fragment>', `#include <color_fragment>${NEAR_FADE}`)
            // Both sides of a card use the clump's normal
            .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
    };
    return material;
}

export function barkMaterial(colour, simple = false) {
    const material = simple ? new THREE.MeshLambertMaterial({ color: colour }) : new THREE.MeshStandardMaterial({ color: colour, roughness: 1 });
    material.onBeforeCompile = shader => {
        shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>${NEAR_FADE}`);
    };
    return material;
}
