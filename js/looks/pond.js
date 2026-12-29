// A height field follows the real banks and tree positions without a second scene render.
// R is ground, G and B bound the foliage, A is the amount of sky it blocks.
import * as THREE from 'three';

export function bankHeights({ grid, trees }) {
    const { columns, rows, heights, minX, minZ, spacing } = grid;
    const data = new Float32Array(heights.length * 4);
    for (let i = 0; i < heights.length; i++) data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = heights[i];
    for (let i = 0; i < trees.length; i += 3) {
        const x = trees[i], z = trees[i + 1], h = trees[i + 2];
        const cx = (x - minX) / spacing, cz = (z - minZ) / spacing;
        const y = grid.at(x, z), radius = Math.max(1.1, h * 0.33 / spacing);
        for (let r = Math.max(0, Math.ceil(cz - radius)); r <= Math.min(rows - 1, cz + radius); r++) {
            for (let c = Math.max(0, Math.ceil(cx - radius)); c <= Math.min(columns - 1, cx + radius); c++) {
                const ring = Math.hypot(r - cz, c - cx) / radius;
                if (ring >= 1) continue;
                const at = (r * columns + c) * 4, top = y + h * (1 - ring * ring * 0.31);
                if (top <= data[at + 2]) continue;
                data[at + 1] = y + h * (ring < 0.24 ? 0 : 0.31);
                data[at + 2] = top;
                data[at + 3] = 1 - 0.32 * ring;
            }
        }
    }
    const texture = new THREE.DataTexture(Uint16Array.from(data, THREE.DataUtils.toHalfFloat), columns, rows, THREE.RGBAFormat, THREE.HalfFloatType);
    texture.magFilter = texture.minFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    return texture;
}

export const REFLECT = `
    float bank = 0.0;
    vec3 reflection = uBank;
    for (int i = 0; i < 36; i++) {
        float d = 0.9 + float(i) * (1.0 + float(i) * 0.052);
        vec3 at = vWorld + bounce * d;
        vec2 uv = (at.xz - uBankBox.xy) / uBankBox.zw;
        if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) break;
        vec4 field = textureLod(uBanks, uv, 0.0);
        float land = smoothstep(-0.16, 0.24, field.r - at.y);
        float leaf = smoothstep(-0.35, 0.35, min(at.y - field.g, field.b - at.y)) * field.a;
        float hit = max(land, leaf) * (1.0 - smoothstep(64.0, 100.0, d));
        if (hit > bank) {
            float crown = clamp((at.y - field.g) / max(field.b - field.g, 0.1), 0.0, 1.0);
            reflection = uBank * mix(0.68, 0.45 + 1.6 * crown, leaf) * (0.70 + 0.60 * noise2(at.xz * 0.75));
            bank = hit;
        }
        if (bank > 0.94) break;
    }
    sky = mix(sky, reflection * light, bank * 0.96);
`;

export function reflectBanks(material, hole) {
    const { minX, minZ, columns, rows, spacing } = hole.grid;
    const texture = bankHeights(hole);
    material.uniforms.uBanks = { value: texture };
    material.uniforms.uBankBox = { value: new THREE.Vector4(minX - spacing / 2, minZ - spacing / 2, columns * spacing, rows * spacing) };
    material.addEventListener('dispose', () => texture.dispose());
}
