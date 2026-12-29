// Bake the broad shadows once per hole. The moving shadow map handles small, nearby objects.
import * as THREE from 'three';

const { smoothstep } = THREE.MathUtils;
const REACH = [1, 3, 8];
const RAYS = [2, 4, 7, 11, 16, 23, 32, 44, 60, 82, 110, 150];

// Opposite slopes cancel on a tilted plane. Hollows see less of the sky.
function occlusion(grid, x, z, y) {
    let shade = 0;
    for (const step of REACH) {
        const span = step * grid.spacing;
        const dx = grid.at(x + span, z) + grid.at(x - span, z) - 2 * y;
        const dz = grid.at(x, z + span) + grid.at(x, z - span) - 2 * y;
        shade += Math.max(0, dx) / span + Math.max(0, dz) / span;
    }
    return Math.min(0.38, shade * 0.24);
}

function sunlight(grid, x, z, y, sun) {
    let shadow = 0;
    for (const distance of RAYS) {
        const ground = grid.at(x + sun.x * distance, z + sun.z * distance);
        const above = ground - (y + distance * sun.y);
        shadow = Math.max(shadow, smoothstep(above / distance, 0, 0.075));
        if (shadow >= 1) break;
    }
    return 1 - shadow * 0.92;
}

export function terrainLight(grid, sun) {
    const { columns, rows, minX, minZ, spacing, heights } = grid;
    const data = new Uint8Array(columns * rows * 2);
    for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) {
        const i = r * columns + c, x = minX + c * spacing, z = minZ + r * spacing;
        data[i * 2] = 255 * sunlight(grid, x, z, heights[i], sun);
        data[i * 2 + 1] = 255 * (1 - occlusion(grid, x, z, heights[i]));
    }
    const texture = new THREE.DataTexture(data, columns, rows, THREE.RGFormat);
    texture.magFilter = texture.minFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    return texture;
}

// The turf and standing blades must stay in the same pool of light as the camera moves.
export function shadeTerrain(shader, spot, texture, grid, place) {
    const { minX, minZ, columns, rows, spacing } = grid;
    shader.uniforms.uTerrain = { value: texture };
    shader.uniforms.uTerrainBox = { value: new THREE.Vector4(minX - spacing / 2, minZ - spacing / 2, columns * spacing, rows * spacing) };
    shader.uniforms.uCover = { value: new THREE.Vector2(place.drift, smoothstep(place.clouds, 0.15, 0.6) * place.disc) };
    shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', `uniform sampler2D uTerrain;
uniform vec4 uTerrainBox;
uniform vec2 uCover;
void main() {`)
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
vec2 relief = texture2D(uTerrain, (${spot} - uTerrainBox.xy) / uTerrainBox.zw).rg;
float cloudShade = smoothstep(0.42, 0.73, fbm(${spot} * vec2(0.012, 0.017) + uCover.x));
float sunlight = relief.r * (1.0 - cloudShade * 0.40 * uCover.y);
reflectedLight.directDiffuse *= sunlight;
reflectedLight.directSpecular *= sunlight;
reflectedLight.indirectDiffuse *= relief.g;`);
}
