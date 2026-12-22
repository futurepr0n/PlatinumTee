// foliage.js - Leaf, needle and bark textures drawn in code, so there are no image files to load
import * as THREE from 'three';
import { createRandom } from '../random.js';

const SIZE = 256;
const cache = new Map();

/** Paints one leaf: a pointed ellipse with a lit side and a darker midrib */
function stampLeaf(data, [cx, cy], length, width, angle, light) {
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const reach = Math.ceil(length);
    for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
            const along = (dx * cos + dy * sin) / length, across = (-dx * sin + dy * cos) / width;
            const taper = 1 - along * along;
            if (taper <= 0 || Math.abs(across) > taper) continue;
            const x = Math.round(cx + dx), y = Math.round(cy + dy);
            if (x < 1 || y < 1 || x >= SIZE - 1 || y >= SIZE - 1) continue;
            const at = (y * SIZE + x) * 4;
            const tone = light * (across > 0 ? 1.08 : 0.9) * (Math.abs(across) < 0.12 ? 0.85 : 1);
            data[at] = data[at + 1] = data[at + 2] = Math.min(255, tone * 255);
            data[at + 3] = 255;
        }
    }
}

const PAINTERS = {
    /** A round spray of broad leaves, lighter toward the outside */
    leaves(stamp, random) {
        for (let i = 0; i < 230; i++) {
            const angle = random() * Math.PI * 2, out = Math.sqrt(random()) * 104 * (0.82 + 0.18 * Math.sin(angle * 5));
            stamp([128 + Math.cos(angle) * out, 128 + Math.sin(angle) * out], 9 + random() * 6, 4.5 + random() * 2.5, random() * 7, 0.45 + 0.35 * out / 104 + random() * 0.2);
        }
    },
    /** Feathery scale foliage in tufts, the way a cypress grows */
    sprays(stamp, random) {
        for (let tuft = 0; tuft < 46; tuft++) {
            const angle = random() * Math.PI * 2, out = Math.sqrt(random()) * 88;
            const [x, y] = [128 + Math.cos(angle) * out, 128 + Math.sin(angle) * out * 0.8];
            const light = 0.45 + random() * 0.4;
            for (let i = 0; i < 11; i++) {
                const turn = angle + (random() - 0.5) * 2.4, far = 5 + random() * 16;
                stamp([x + Math.cos(turn) * far, y + Math.sin(turn) * far], 8 + random() * 6, 1.9 + random() * 1.2, turn, light + random() * 0.18);
            }
        }
    },
    /** A palm frond: stem along x with long drooping leaflets */
    frond(stamp, random) {
        for (let i = 0; i < 60; i++) stamp([6 + i * 4, 128], 5, 2.2, 0, 0.55);
        for (let i = 0; i < 46; i++) {
            const along = i / 46, x = 14 + along * 220, reach = 30 + 62 * Math.sin(Math.PI * (0.18 + along * 0.8));
            for (const side of [-1, 1]) {
                const lean = side * (1.05 - along * 0.45);
                stamp([x + Math.cos(lean) * reach / 2, 128 + Math.sin(lean) * reach / 2], reach / 2, 3.4, lean, 0.55 + random() * 0.35);
            }
        }
    },
    /** A bough seen from above: stem along x with side twigs and needles */
    needles(stamp, random) {
        for (let i = 0; i < 40; i++) stamp([8 + i * 5.4, 128], 7, 1.8, 0, 0.4);
        for (let i = 0; i < 26; i++) {
            const x = 10 + i * 8.6, reach = 96 * Math.sin(Math.PI * Math.min(1, 0.16 + i / 28)) ** 0.7;
            for (const side of [-1, 1]) {
                const lean = side * (0.95 + random() * 0.25);
                for (let step = 0; step < reach; step += 5) {
                    const px = x + Math.cos(lean) * step, py = 128 + Math.sin(lean) * step;
                    const light = 0.48 + 0.3 * step / 96 + random() * 0.15;
                    stamp([px, py], 9, 1.5, lean + 0.7, light);
                    stamp([px, py], 9, 1.5, lean - 0.7, light * 0.9);
                }
            }
        }
    }
};

export function foliageTexture(kind) {
    if (!cache.has(kind)) {
        // Clear pixels keep a mid tone, so shrinking the texture never leaves dark fringes
        const data = new Uint8Array(SIZE * SIZE * 4).fill(150);
        for (let i = 3; i < data.length; i += 4) data[i] = 0;
        const random = createRandom(41);
        PAINTERS[kind]((centre, ...leaf) => stampLeaf(data, centre, ...leaf), random);
        const texture = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.magFilter = THREE.LinearFilter;
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        texture.generateMipmaps = true;
        texture.anisotropy = 4;
        texture.needsUpdate = true;
        cache.set(kind, texture);
    }
    return cache.get(kind);
}
