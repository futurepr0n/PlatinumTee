// trees.js - Low-poly tree shapes, one unit tall, shared by every hole
import * as THREE from 'three';
import { createRandom } from '../random.js';

const BARK = 0x5d5044;
const cache = new Map();

/** Merges parts into one non-indexed geometry with a colour per part */
function merge(parts) {
    const positions = [], colours = [];
    for (const { geometry, colour, dark = 0.55 } of parts) {
        const flat = geometry.index ? geometry.toNonIndexed() : geometry;
        const { array, count } = flat.attributes.position;
        const base = new THREE.Color(colour);
        flat.computeBoundingBox();
        const { min, max } = flat.boundingBox;
        for (let i = 0; i < count; i++) {
            positions.push(array[i * 3], array[i * 3 + 1], array[i * 3 + 2]);
            // Undersides are darker, which reads as depth inside the canopy
            const lit = dark + (1 - dark) * (array[i * 3 + 1] - min.y) / (max.y - min.y || 1);
            colours.push(base.r * lit, base.g * lit, base.b * lit);
        }
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    merged.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
    merged.computeVertexNormals();
    return merged;
}

function clump(random, detail, [x, y, z], [sx, sy, sz]) {
    const geometry = new THREE.IcosahedronGeometry(1, detail);
    const position = geometry.attributes.position;
    const phase = random() * 10;
    for (let i = 0; i < position.count; i++) {
        const [px, py, pz] = [position.getX(i), position.getY(i), position.getZ(i)];
        const bump = 1 + 0.16 * Math.sin(px * 5 + phase) * Math.cos(pz * 4 - phase) + 0.1 * Math.sin(py * 7 + phase);
        position.setXYZ(i, px * bump, py * bump, pz * bump);
    }
    return geometry.scale(sx, sy, sz).translate(x, y, z);
}

function trunk(height, radius, lean = 0) {
    return new THREE.CylinderGeometry(radius * 0.55, radius, height, 6).translate(0, height / 2, 0).rotateZ(lean);
}

const shade = (random, colour) => new THREE.Color(colour).offsetHSL((random() - 0.5) * 0.03, 0, (random() - 0.5) * 0.05);

/** Wind-shaped coastal cypress: bare trunk under flat, spreading layers */
function cypress(random, detail) {
    const parts = [{ geometry: trunk(0.75, 0.035, 0.05), colour: BARK }];
    const layers = detail ? 13 : 8;
    for (let i = 0; i < layers; i++) {
        const up = i / (layers - 1);
        const angle = i * 2.4 + random() * 0.8;
        const out = 0.27 * (1 - up * 0.85) * (0.55 + random() * 0.45);
        const width = 0.12 + 0.07 * random() + 0.05 * (1 - up);
        parts.push({ geometry: clump(random, detail, [Math.cos(angle) * out, 0.4 + up * 0.52, Math.sin(angle) * out], [width, 0.06 + random() * 0.025, width]), colour: shade(random, 0x587a45) });
    }
    return merge(parts);
}

function pine(random, detail) {
    const parts = [{ geometry: trunk(0.35, 0.03), colour: BARK }];
    const tiers = 5;
    for (let i = 0; i < tiers; i++) {
        const radius = 0.24 * (1 - i / (tiers + 0.6));
        const cone = new THREE.ConeGeometry(radius, 0.3, detail ? 9 : 6).rotateY(random() * 3).translate(0, 0.32 + i * 0.145, 0);
        parts.push({ geometry: cone, colour: shade(random, 0x4a713f), dark: 0.5 });
    }
    return merge(parts);
}

function broadleaf(random, detail) {
    const parts = [{ geometry: trunk(0.45, 0.04), colour: BARK }];
    for (let i = 0; i < 6; i++) {
        const angle = i / 6 * Math.PI * 2 + random();
        const out = i === 5 ? 0 : 0.17;
        const size = 0.17 + random() * 0.06;
        parts.push({ geometry: clump(random, detail, [Math.cos(angle) * out, i === 5 ? 0.8 : 0.52 + random() * 0.18, Math.sin(angle) * out], [size, size * 0.9, size]), colour: shade(random, 0x5f9143) });
    }
    return merge(parts);
}

const KINDS = {
    cypress: [cypress, cypress, cypress],
    pine: [pine, pine],
    mixed: [broadleaf, pine, broadleaf]
};

export function treeGeometries(kind, low = false) {
    const key = `${kind}:${low}`;
    if (!cache.has(key)) {
        const random = createRandom(97);
        cache.set(key, (KINDS[kind] ?? KINDS.mixed).map(make => make(random, low ? 0 : 1)));
    }
    return cache.get(key);
}
