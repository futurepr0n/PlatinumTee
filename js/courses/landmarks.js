// landmarks.js - Buildings and bridges around a hole, merged into one mesh so they cost one draw
import * as THREE from 'three';

const METRES = 1 / 1.8288; // units in a metre
const FOOTING = 1.2; // units of wall below ground, for slopes
const WIDEST_PITCH = 24; // metres; wider buildings get flat roofs
const BOXY = 0.72; // share of its bounding box a plan must fill to get one ridge
const CAPE = { walls: [0xf4f1e9, 0xece6d8, 0xe2d6c0], roofs: [0x4a4743, 0x6b5a45, 0x8a5a44], bridge: 0x8f8672 }; // Whitewash under thatch and tile
const STYLES = {
    capeLinks: CAPE,
    capeParkland: CAPE,
    winelands: CAPE,
    oldLinks: { walls: [0xb9a88a, 0xa89a80, 0xc9bda4, 0xd8d0c0], roofs: [0x4b4f55, 0x5a5552, 0x6b4a3c], bridge: 0xb5ab98 },
    irishLinks: { walls: [0xe4e0d6, 0xd6cdbb, 0xb9a994], roofs: [0x4f5358, 0x6a4b3f], bridge: 0x8d8678 },
    georgia: { walls: [0xf1eee6, 0xe9e6dc], roofs: [0x5b5f5c, 0x4a4f4b], bridge: 0xa79f8d },
    monterey: { walls: [0xe6dcc6, 0xcdbfa3, 0xb79f7e], roofs: [0x7a5a45, 0x6b6258, 0x8c5b41], bridge: 0x8f7a5c },
    muskoka: { walls: [0x8a7256, 0xa08c6e, 0x6e5a44], roofs: [0x4c5450, 0x5a5048], bridge: 0x7d6444 },
    mountain: { walls: [0x7b5a3c, 0x8a6a48, 0x6d5038], roofs: [0x3f5a46, 0x4b5348], bridge: 0x7d6444 },
    usual: { walls: [0xd9d2c3, 0xc4b8a2, 0xb08f74, 0xe7e2d8], roofs: [0x54565a, 0x66554a], bridge: 0x877559 }
};

class Shape {
    constructor() {
        this.position = [];
        this.color = [];
        this.wall = []; // metres along, metres up, wall height; zero height means no windows
    }

    /** A flat face through three or more corners, wound to face outward */
    face(corners, colour, wall = null) {
        for (let i = 1; i < corners.length - 1; i++) for (const k of [0, i, i + 1]) {
            this.position.push(...corners[k]);
            this.color.push(colour.r, colour.g, colour.b);
            this.wall.push(...(wall?.[k] ?? [0, 0, 0]));
        }
    }

    geometry() {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
        geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3));
        geometry.setAttribute('wall', new THREE.Float32BufferAttribute(this.wall, 3));
        geometry.computeVertexNormals();
        return geometry;
    }
}

const pairs = flat => Array.from({ length: flat.length / 2 }, (_, i) => [flat[i * 2], flat[i * 2 + 1]]);
const signedArea = ring => ring.reduce((sum, [x, z], i) => { const [nx, nz] = ring[(i + 1) % ring.length]; return sum + x * nz - nx * z; }, 0) / 2;

/** Smallest box around a plan, along one of its own walls */
function boxAround(ring) {
    let best = null;
    ring.forEach(([ax, az], i) => {
        const [bx, bz] = ring[(i + 1) % ring.length], length = Math.hypot(bx - ax, bz - az);
        if (length < 0.2) return;
        const [ux, uz] = [(bx - ax) / length, (bz - az) / length];
        const along = ring.map(([x, z]) => x * ux + z * uz), across = ring.map(([x, z]) => -x * uz + z * ux);
        const box = { ux, uz, a0: Math.min(...along), a1: Math.max(...along), c0: Math.min(...across), c1: Math.max(...across) };
        box.area = (box.a1 - box.a0) * (box.c1 - box.c0);
        if (!best || box.area < best.area) best = box;
    });
    return best;
}

function addWalls(shape, ring, foot, top, colour) {
    let along = 0;
    ring.forEach(([ax, az], i) => {
        const [bx, bz] = ring[(i + 1) % ring.length], length = Math.hypot(bx - ax, bz - az) / METRES;
        const up = (top - foot - FOOTING) / METRES, below = -FOOTING / METRES;
        shape.face([[ax, foot, az], [ax, top, az], [bx, top, bz], [bx, foot, bz]], colour,
            [[along, below, up], [along, up, up], [along + length, up, up], [along + length, below, up]]);
        along += length;
    });
}

function addBuilding(shape, { height, ring: flat }, groundAt, style, pick) {
    let ring = pairs(flat);
    if (signedArea(ring) < 0) ring = ring.reverse(); // Same way round, so every wall faces out
    const grounds = ring.map(([x, z]) => groundAt(x, z));
    const foot = Math.min(...grounds) - FOOTING, wall = new THREE.Color(style.walls[pick % style.walls.length]), roof = new THREE.Color(style.roofs[(pick >> 3) % style.roofs.length]);
    const box = boxAround(ring);
    if (!box) return;
    const [long, wide] = [box.a1 - box.a0, box.c1 - box.c0];
    const pitched = Math.abs(signedArea(ring)) / box.area > BOXY && Math.min(long, wide) / METRES < WIDEST_PITCH && height > 2.5;
    const rise = pitched ? Math.min(Math.min(long, wide) * 0.36, height * METRES * 0.45) : 0;
    const eaves = Math.min(...grounds) + height * METRES - rise * 0.7;
    addWalls(shape, ring, foot, eaves, wall);
    if (!pitched) {
        const flatRoof = THREE.ShapeUtils.triangulateShape(ring.map(([x, z]) => new THREE.Vector2(x, z)), []);
        for (const [a, b, c] of flatRoof) shape.face([a, c, b].map(i => [ring[i][0], eaves, ring[i][1]]), roof);
        return;
    }
    // A ridge along the longer side, over eaves that stick out a little
    const out = 0.22, at = (along, across, y) => [along * box.ux - across * box.uz, y, along * box.uz + across * box.ux];
    const turned = wide > long;
    const [p0, p1, q0, q1] = turned ? [box.c0, box.c1, box.a0, box.a1] : [box.a0, box.a1, box.c0, box.c1];
    const point = (p, q, y) => turned ? at(q, p, y) : at(p, q, y);
    const ridge = eaves + rise, mid = (q0 + q1) / 2, drop = eaves - 0.08;
    const slopes = [
        [point(p0 - out, q0 - out, drop), point(p1 + out, q0 - out, drop), point(p1 + out, mid, ridge), point(p0 - out, mid, ridge)],
        [point(p1 + out, q1 + out, drop), point(p0 - out, q1 + out, drop), point(p0 - out, mid, ridge), point(p1 + out, mid, ridge)]
    ];
    const upward = corners => { // Winds a roof face so that it looks at the sky
        const [a, b, c] = corners, y = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
        return y < 0 ? [...corners].reverse() : corners;
    };
    for (const slope of slopes) shape.face(upward(slope), roof);
    for (const p of [p0, p1]) {
        const gable = [point(p, q0, eaves), point(p, q1, eaves), point(p, mid, ridge - 0.05)];
        shape.face(gable, wall);
        shape.face([...gable].reverse(), wall);
    }
}

/** A stepped base and a tapering needle */
function addMonument(shape, { height, ring }, groundAt, style) {
    const [x, z] = ring, ground = groundAt(x, z), colour = new THREE.Color(style.walls[0]);
    const square = (half, y) => [[x - half, y, z - half], [x + half, y, z - half], [x + half, y, z + half], [x - half, y, z + half]];
    const band = (h0, y0, h1, y1) => square(h0, y0).forEach((corner, i) => {
        const lower = square(h0, y0), upper = square(h1, y1), n = (i + 1) % 4;
        shape.face([corner, upper[i], upper[n], lower[n]], colour);
    });
    const top = ground + height * METRES;
    band(1.5, ground - FOOTING, 1.5, ground + 0.5);
    band(1.5, ground + 0.5, 0.9, ground + 0.6);
    band(0.9, ground + 0.6, 0.9, ground + 1.3);
    band(0.6, ground + 1.3, 0.36, top - 0.5);
    band(0.36, top - 0.5, 0, top);
}

function addBridge(shape, { kind, width, line: flat }, groundAt, style) {
    const line = pairs(flat), half = width / 2, colour = new THREE.Color(kind === 'bridge' ? style.bridge : 0x8a7657);
    const lengths = line.slice(1).map(([x, z], i) => Math.hypot(x - line[i][0], z - line[i][1])), total = lengths.reduce((a, b) => a + b, 0);
    if (total < 0.5) return;
    const from = groundAt(...line[0]), to = groundAt(...line.at(-1));
    const rise = kind === 'bridge' ? Math.min(0.55, total * 0.05) : 0.1, thick = kind === 'bridge' ? 0.35 : 0.12;
    const steps = Math.max(6, Math.ceil(total / 1.2)), rows = [];
    for (let i = 0; i <= steps; i++) {
        let left = total * i / steps, k = 0;
        while (k < lengths.length - 1 && left > lengths[k]) left -= lengths[k++];
        const [ax, az] = line[k], [bx, bz] = line[k + 1], length = lengths[k] || 1, t = left / length;
        const [nx, nz] = [-(bz - az) / length, (bx - ax) / length];
        rows.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t, nx, nz, y: from + (to - from) * i / steps + Math.sin(i / steps * Math.PI) * rise + 0.06 });
    }
    const corner = (row, side, y) => [row.x + row.nx * side, row.y + y, row.z + row.nz * side];
    const both = (corners, tint = colour) => { shape.face(corners, tint); shape.face([...corners].reverse(), tint); };
    const parapet = kind === 'bridge' ? 0.2 : 0;
    const low = i => parapet * Math.min(1, 0.3 + Math.sin(i / steps * Math.PI) * 1.4); // Low ends, as on old stone bridges
    rows.slice(1).forEach((b, i) => {
        const a = rows[i];
        both([corner(a, -half, 0), corner(b, -half, 0), corner(b, half, 0), corner(a, half, 0)]);
        for (const side of [-half, half]) both([corner(a, side, -thick), corner(b, side, -thick), corner(b, side, low(i + 1)), corner(a, side, low(i))]);
    });
}

function landmarkMaterial() {
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
    material.onBeforeCompile = shader => {
        shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 wall;\nvarying vec3 vWall;')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWall = wall;');
        shader.fragmentShader = shader.fragmentShader.replace('void main() {', 'varying vec3 vWall;\nfloat glass = 0.0;\nvoid main() {')
            .replace('#include <color_fragment>', `#include <color_fragment>
if (vWall.z > 2.2) {
    // A window every few metres on every storey, blended away once smaller than a pixel
    vec2 cell = vec2(3.1, 3.0), at = vec2(vWall.x, vWall.y) / cell, f = fract(at);
    vec2 soft = fwidth(at) + 0.01;
    vec2 inside = smoothstep(vec2(0.32, 0.3) - soft, vec2(0.32, 0.3) + soft, f) * (1.0 - smoothstep(vec2(0.68, 0.76) - soft, vec2(0.68, 0.76) + soft, f));
    glass = inside.x * inside.y * step(0.0, vWall.y) * step(floor(at.y) * 3.0 + 2.4, vWall.z);
    glass = mix(glass, 0.14, smoothstep(0.25, 0.7, max(soft.x, soft.y)));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.07, 0.09, 0.11), glass * 0.85);
}`)
            .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.2, glass);');
    };
    return material;
}

/**
 * @param {Object} hole - Uses buildings, bridges, heightAt, far and bounds
 * @returns {Object|null} One mesh, or null when nothing is near
 */
export function createLandmarks(hole) {
    const { buildings = [], bridges = [], bounds, far } = hole;
    if (!buildings.length && !bridges.length) return null;
    const style = STYLES[hole.theme] ?? STYLES.usual;
    const groundAt = (x, z) => x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ ? hole.heightAt(x, z) : far.at(x, z);
    const shape = new Shape();
    for (const building of buildings) {
        if (building.kind === 'monument') addMonument(shape, building, groundAt, style);
        else addBuilding(shape, building, groundAt, style, Math.abs(Math.round(building.ring[0] * 7 + building.ring[1] * 13)));
    }
    for (const bridge of bridges) addBridge(shape, bridge, groundAt, style);
    const mesh = new THREE.Mesh(shape.geometry(), landmarkMaterial());
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
}

/** ?landmarks=off leaves them out, to compare speed and looks */
export const showsLandmarks = (search = globalThis.location?.search ?? '') => new URLSearchParams(search).get('landmarks') !== 'off';
