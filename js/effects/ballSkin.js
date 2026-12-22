// ballSkin.js - Dimples and a player's mark for the ball, shared by every ball
import * as THREE from 'three';

const WIDTH = 1024, HEIGHT = 512;
const DIMPLES = 336;
const DIMPLE_ANGLE = 0.088; // radians from middle to rim
const DEPTH = 0.55;

let skin = null;

function dimpleCentres() {
    return Array.from({ length: DIMPLES }, (_, i) => {
        const y = 1 - (i + 0.5) / DIMPLES * 2, around = i * Math.PI * (3 - Math.sqrt(5)), r = Math.sqrt(1 - y * y);
        return [Math.cos(around) * r, y, Math.sin(around) * r];
    });
}

/** @returns {Object} { normalMap, map } */
export function ballSkin() {
    if (skin) return skin;
    const normals = new Uint8Array(WIDTH * HEIGHT * 4).fill(255), colours = new Uint8Array(WIDTH * HEIGHT * 4).fill(255);
    for (let i = 0; i < normals.length; i += 4) normals[i] = normals[i + 1] = 128;
    for (const centre of dimpleCentres()) {
        const middle = Math.asin(centre[1]);
        for (let row = Math.max(0, Math.floor(((middle - DIMPLE_ANGLE) / Math.PI + 0.5) * HEIGHT)); row < Math.min(HEIGHT, ((middle + DIMPLE_ANGLE) / Math.PI + 0.5) * HEIGHT); row++) {
            const up = ((row + 0.5) / HEIGHT - 0.5) * Math.PI, flat = Math.cos(up);
            for (let column = 0; column < WIDTH; column++) {
                const turn = (column + 0.5) / WIDTH * Math.PI * 2;
                // SphereGeometry's own way round
                const p = [-Math.cos(turn) * flat, Math.sin(up), Math.sin(turn) * flat];
                const near = p[0] * centre[0] + p[1] * centre[1] + p[2] * centre[2];
                if (near < Math.cos(DIMPLE_ANGLE)) continue;
                const out = Math.acos(Math.min(1, near)) / DIMPLE_ANGLE;
                const east = [Math.sin(turn), 0, Math.cos(turn)], north = [Math.cos(turn) * Math.sin(up), flat, -Math.sin(turn) * Math.sin(up)];
                const dot = axis => (centre[0] - p[0] * near) * axis[0] + (centre[1] - p[1] * near) * axis[1] + (centre[2] - p[2] * near) * axis[2];
                const lean = Math.sin(out * Math.PI) * DEPTH / DIMPLE_ANGLE / Math.max(out, 0.05);
                const i = (row * WIDTH + column) * 4;
                normals[i] = 128 + 127 * Math.max(-1, Math.min(1, dot(east) * lean));
                normals[i + 1] = 128 + 127 * Math.max(-1, Math.min(1, dot(north) * lean));
                const shade = 255 - 26 * (1 - out * out);
                colours[i] = colours[i + 1] = colours[i + 2] = shade;
            }
        }
    }
    // An aiming line with an arrowhead each end makes the roll easy to read
    const ink = (column, row) => colours.set([28, 44, 92], ((row + HEIGHT) % HEIGHT * WIDTH + (column + WIDTH) % WIDTH) * 4);
    for (const middle of [WIDTH / 4, WIDTH * 3 / 4]) for (let dx = -92; dx <= 92; dx++) {
        const half = Math.abs(dx) > 62 ? (92 - Math.abs(dx)) * 0.55 : 5;
        for (let dy = -Math.floor(half); dy <= half; dy++) ink(middle + dx, HEIGHT / 2 + dy);
    }
    const texture = (data, space) => {
        const map = new THREE.DataTexture(data, WIDTH, HEIGHT, THREE.RGBAFormat);
        map.wrapS = THREE.RepeatWrapping;
        map.magFilter = THREE.LinearFilter;
        map.minFilter = THREE.LinearMipmapLinearFilter;
        map.generateMipmaps = true;
        map.anisotropy = 4;
        if (space) map.colorSpace = space;
        map.needsUpdate = true;
        return map;
    };
    return skin = { normalMap: texture(normals), map: texture(colours, THREE.SRGBColorSpace) };
}
