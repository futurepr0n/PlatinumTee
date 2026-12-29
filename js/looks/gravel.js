import * as THREE from 'three';
import { createRandom } from '../random.js';

// A repeating bed of crushed stone. Keep facets and dark seams together through the mip chain.
export function gravel() {
    const random = createRandom(75), size = 256, cells = 32;
    const seeds = Array.from({ length: cells * cells }, () => [random(), random(), random()]);
    const pixels = new Uint8ClampedArray(size * size * 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const u = x / 8, v = y / 8;
        let first = 10, second = 10, sx = 0, sy = 0, tone = 0;
        for (let j = Math.floor(v) - 1; j <= Math.floor(v) + 1; j++) {
            for (let i = Math.floor(u) - 1; i <= Math.floor(u) + 1; i++) {
                const seed = seeds[(j & 31) * cells + (i & 31)];
                const dx = u - i - seed[0], dy = v - j - seed[1];
                const r = dx * dx + dy * dy;
                if (r < first) {
                    second = first;
                    first = r;
                    sx = dx;
                    sy = dy;
                    tone = seed[2];
                } else second = Math.min(second, r);
            }
        }
        const at = (y * size + x) * 4;
        const seam = 1 - THREE.MathUtils.smoothstep(second - first, 0, 0.13);
        pixels[at] = 128 + sx * 165;
        pixels[at + 1] = 128 + sy * 165;
        pixels[at + 2] = 90 + tone * 116 - seam * 88 + (random() - 0.5) * 54;
        pixels[at + 3] = 255 * seam;
    }
    const texture = new THREE.DataTexture(new Uint8Array(pixels.buffer), size, size);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 8;
    texture.needsUpdate = true;
    return texture;
}
