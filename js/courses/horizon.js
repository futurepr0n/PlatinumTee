// horizon.js - Distant hills and mountains, drawn from their measured skyline
import * as THREE from 'three';
import { SKY_LOOKUP } from '../looks/skyBake.js';

const NEAREST = 1560, BAND_GAP = 45; // units; inside the sky dome, beyond the modelled land
const FOOT = -0.06;
const FULL_ROWS = 12, FEW_ROWS = 4;
const HAZE_METRES = 42000;
const ROCK_LINE = 2050, SNOW_LINE = 2650; // metres; only real mountains reach these

const RICH_VERTEX = '#include <begin_vertex>\nvRay = position; vHazy = hazy;';
const RICH_FRAGMENT = `#include <opaque_fragment>
vec3 ray = normalize(vRay);
vec3 air = textureLod(uSky, skyUv(normalize(vec3(ray.x, max(ray.y, 0.0) + 0.02, ray.z))), 5.0).rgb;
gl_FragColor.rgb = mix(gl_FragColor.rgb * 0.42, air, vHazy);`;

/**
 * @param {Array} bands - Nearest first: {distance, angles, tops} from the course builder
 * @param {Object} theme - Uses the colour of the far land
 * @param {number} haze - Colour of the horizon
 * @param {number} [murk] - 0 to 1, how far weather hides the hills
 * @param {Object} [look] - Enhanced look, whose painted sky then supplies the haze
 * @param {boolean} [simple] - Fewer slopes, for the light look
 */
export function createHorizon(bands, theme, haze, look = null, murk = 0, simple = false) {
    const ROWS = simple ? FEW_ROWS : FULL_ROWS;
    const position = [], color = [], hazes = [], index = [];
    const forest = new THREE.Color(theme.far).multiplyScalar(0.8), rock = new THREE.Color(0x77756f), snow = new THREE.Color(0xf2f5f8), air = new THREE.Color(haze);
    bands.forEach(({ distance, angles, tops }, b) => {
        const steps = angles.length, start = position.length / 3, radius = NEAREST + b * BAND_GAP;
        const hazy = 0.2 + 0.5 * Math.min(1, distance / HAZE_METRES * 1.6);
        for (let i = 0; i <= steps; i++) {
            const at = i % steps, turn = at / steps * Math.PI * 2;
            const angle = Math.max(FOOT, angles[at] / 10000);
            const steepness = (angles[(at + 1) % steps] - angles[(at + steps - 1) % steps]) / 260; // Lit from one side
            for (let row = 0; row < ROWS; row++) {
                const up = row / (ROWS - 1);
                position.push(Math.sin(turn) * radius, (FOOT + (angle - FOOT) * up) * radius, -Math.cos(turn) * radius);
                // Gullies run down from the ridge and spread as they fall
                const gully = Math.sin(at * 1.9 + Math.sin(row * 0.9 + b) * 1.4) + 0.6 * Math.sin(at * 4.3 + row * 0.7);
                const rough = gully * 110;
                const metres = tops[at] * (0.45 + 0.55 * up) + rough;
                const colour = forest.clone().lerp(rock, THREE.MathUtils.smoothstep(metres, ROCK_LINE - 250, ROCK_LINE + 100)).lerp(snow, THREE.MathUtils.smoothstep(metres, SNOW_LINE - 200, SNOW_LINE + 200));
                colour.multiplyScalar(THREE.MathUtils.clamp(0.95 - steepness + gully * 0.13, 0.5, 1.3)).lerp(air, look ? 0 : Math.max(hazy, murk));
                hazes.push(Math.max(murk, Math.min(0.93, hazy * 1.15 + (1 - up) * 0.15)));
                color.push(colour.r, colour.g, colour.b);
            }
        }
        for (let i = 0; i < steps; i++) for (let row = 0; row < ROWS - 1; row++) {
            const a = start + i * ROWS + row, c = a + ROWS;
            index.push(a, c, a + 1, a + 1, c, c + 1);
        }
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
    geometry.setIndex(index);
    const material = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide });
    if (look) {
        geometry.setAttribute('hazy', new THREE.Float32BufferAttribute(hazes, 1));
        material.onBeforeCompile = shader => {
            shader.uniforms.uSky = look.sky;
            shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute float hazy;\nvarying float vHazy;\nvarying vec3 vRay;')
                .replace('#include <begin_vertex>', RICH_VERTEX);
            shader.fragmentShader = shader.fragmentShader.replace('void main() {', `varying float vHazy;\nvarying vec3 vRay;\nuniform sampler2D uSky;\n${SKY_LOOKUP}\nvoid main() {`)
                .replace('#include <opaque_fragment>', RICH_FRAGMENT);
        };
        material.customProgramCacheKey = () => 'enhanced:horizon';
    }
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    // The skyline is an angle seen from the hole, so it travels with the camera
    mesh.onBeforeRender = (renderer, scene, camera) => {
        mesh.position.set(camera.position.x, 0, camera.position.z);
        mesh.updateMatrixWorld();
        mesh.modelViewMatrix.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
    };
    return mesh;
}
