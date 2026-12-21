// HoleView.js - Draws a hole: painted ground, surroundings, water, trees, cup and flag
import * as THREE from 'three';
import { paintSurfaces } from './surfaceMask.js';
import { themeOf } from './themes.js';
import { treeGeometries } from './trees.js';

export const CUP_LIFT = 0.012;
const FAR_DROP = 7;
const SKIRT_DROP = 12;
const FLAG_HEIGHT = 4;
const SHADE_RADIUS = 4.5;
const WATER_LIFT = 0.05;

const GROUND_VERTEX = `
varying vec2 vGround;
varying vec2 vMaskUv;
attribute float shade;
varying float vShade;
uniform vec4 uBounds;
`;
const NOISE = `
float hash21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise2(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { return noise2(p) * 0.5 + noise2(p * 2.1 + 7.3) * 0.3 + noise2(p * 4.3 + 3.1) * 0.2; }
`;
const GROUND_FRAGMENT = `
varying vec2 vGround;
varying vec2 vMaskUv;
varying float vShade;
uniform sampler2D uMask;
uniform vec3 uRough, uRoughDry, uFairway, uFairwayLight, uGreen, uSand;

${NOISE}float stripe(float v) { return smoothstep(-0.25, 0.25, sin(v)); }

vec3 groundColour() {
    vec4 mask = texture2D(uMask, vMaskUv);
    float away = length(vViewPosition);
    float detail = 1.0 - smoothstep(25.0, 130.0, away);
    float broad = fbm(vGround * 0.045);
    float blades = noise2(vGround * 5.0) * 0.6 + noise2(vGround * 13.0) * 0.4;

    vec3 rough = mix(uRough, uRoughDry, smoothstep(0.35, 0.75, broad));
    rough *= 0.86 + 0.2 * fbm(vGround * 0.6) + detail * (blades - 0.5) * 0.5;

    float mow = stripe((vGround.x * 0.82 + vGround.y * 0.57) * 0.9);
    vec3 fairway = mix(uFairway, uFairwayLight, mow * 0.75 + (broad - 0.5) * 0.4);
    fairway *= 0.97 + detail * (blades - 0.5) * 0.16;

    float cross1 = stripe((vGround.x - vGround.y) * 1.7), cross2 = stripe((vGround.x + vGround.y) * 1.7);
    vec3 green = uGreen * (0.95 + 0.04 * cross1 + 0.04 * cross2 + detail * (blades - 0.5) * 0.05);

    vec3 sand = uSand * (0.93 + 0.1 * noise2(vGround * 1.3) + detail * (noise2(vGround * 16.0) - 0.5) * 0.12);
    vec3 path = vec3(0.62, 0.59, 0.53) * (0.94 + 0.1 * noise2(vGround * 3.0));

    float ragged = (noise2(vGround * 1.8) - 0.5) * 0.22;
    vec3 colour = mix(rough, path, smoothstep(0.4, 0.6, mask.a));
    colour = mix(colour, fairway, smoothstep(0.44, 0.56, mask.r));
    colour = mix(colour, uFairwayLight * 0.96, smoothstep(0.06, 0.14, mask.g));
    colour = mix(colour, green, smoothstep(0.46, 0.54, mask.g));
    float lip = smoothstep(0.12, 0.42, mask.b + ragged * 0.6) * (1.0 - smoothstep(0.42, 0.62, mask.b));
    colour = mix(colour, sand, smoothstep(0.42, 0.52, mask.b + ragged * 0.4));
    colour *= 1.0 - 0.4 * lip;
    return colour * (1.0 - vShade);
}
`;

/** Rows of a height grid as a mesh; the diagonal matches HeightGrid.at */
function gridGeometry(xs, zs, heightAt) {
    const positions = new Float32Array(xs.length * zs.length * 3);
    let k = 0;
    for (const z of zs) for (const x of xs) {
        positions[k++] = x;
        positions[k++] = heightAt(x, z);
        positions[k++] = z;
    }
    const index = [];
    for (let r = 0; r < zs.length - 1; r++) {
        for (let c = 0; c < xs.length - 1; c++) {
            const i = r * xs.length + c;
            index.push(i, i + xs.length, i + 1, i + 1, i + xs.length, i + xs.length + 1);
        }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    return geometry;
}

function axis(min, max, spacing) {
    const count = Math.round((max - min) / spacing);
    return Array.from({ length: count + 1 }, (_, i) => min + i * spacing);
}

/** Soft ground shade under trees, cheaper and steadier than far-off shadow maps */
function treeShade(xs, zs, trees) {
    const shade = new Float32Array(xs.length * zs.length);
    const step = xs[1] - xs[0], reach = Math.ceil(SHADE_RADIUS / step);
    for (let t = 0; t < trees.length; t += 3) {
        const c = Math.round((trees[t] + 1 - xs[0]) / step), r = Math.round((trees[t + 1] - 1 - zs[0]) / step);
        for (let dr = -reach; dr <= reach; dr++) for (let dc = -reach; dc <= reach; dc++) {
            if (c + dc < 0 || c + dc >= xs.length || r + dr < 0 || r + dr >= zs.length) continue;
            const near = Math.max(0, 1 - Math.hypot(dr, dc) * step / SHADE_RADIUS);
            const at = (r + dr) * xs.length + c + dc;
            shade[at] = Math.min(0.5, shade[at] + near * 0.35);
        }
    }
    return shade;
}

export class HoleView {
    /**
     * @param {Object} scene - Three.js scene
     * @param {Object} hole - HoleModel or generated hole
     * @param {Object} [options] - { low: true } halves detail for phones
     */
    constructor(scene, hole, { low = false } = {}) {
        this.scene = scene;
        this.hole = hole;
        this.low = low;
        this.theme = themeOf(hole.theme);
        this.group = new THREE.Group();
        this.group.name = 'hole';
        this.addGround();
        this.addSurroundings();
        this.addWater();
        this.addTrees();
        this.addPin();
        scene.add(this.group);
    }

    add(name, mesh) {
        mesh.name = name;
        this.group.add(mesh);
        return mesh;
    }

    addGround() {
        const { hole, theme } = this;
        const { minX, maxX, minZ, maxZ } = hole.bounds;
        const spacing = (hole.grid?.spacing ?? 1.5);
        const xs = axis(minX, maxX, spacing), zs = axis(minZ, maxZ, spacing);
        // One extra ring drops straight down, hiding the seam with the surroundings
        const edge = values => [values[0], ...values, values.at(-1)];
        const outerX = edge(xs), outerZ = edge(zs);
        const geometry = gridGeometry(outerX, outerZ, (x, z) => hole.heightAt(x, z));
        const position = geometry.attributes.position;
        const shade = new Float32Array(position.count);
        const inner = treeShade(xs, zs, hole.trees);
        for (let r = 0; r < outerZ.length; r++) for (let c = 0; c < outerX.length; c++) {
            const i = r * outerX.length + c;
            const isSkirt = r === 0 || c === 0 || r === outerZ.length - 1 || c === outerX.length - 1;
            if (isSkirt) position.setY(i, position.getY(i) - SKIRT_DROP);
            else shade[i] = inner[(r - 1) * xs.length + c - 1];
        }
        geometry.setAttribute('shade', new THREE.BufferAttribute(shade, 1));

        const { data, width, height } = paintSurfaces(hole);
        this.mask = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
        this.mask.magFilter = THREE.LinearFilter;
        this.mask.minFilter = THREE.LinearMipmapLinearFilter;
        this.mask.generateMipmaps = true;
        this.mask.anisotropy = this.low ? 2 : 8;
        this.mask.needsUpdate = true;

        const material = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
        const colour = value => ({ value: new THREE.Color(value) });
        const uniforms = {
            uMask: { value: this.mask },
            uBounds: { value: new THREE.Vector4(minX, minZ, maxX - minX, maxZ - minZ) },
            uRough: colour(theme.rough),
            uRoughDry: colour(theme.roughDry),
            uFairway: colour(theme.fairway),
            uFairwayLight: colour(theme.fairwayLight),
            uGreen: colour(theme.green),
            uSand: colour(theme.sand)
        };
        material.onBeforeCompile = shader => {
            Object.assign(shader.uniforms, uniforms);
            shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${GROUND_VERTEX}`)
                .replace('#include <begin_vertex>', `#include <begin_vertex>
vGround = position.xz; vMaskUv = (position.xz - uBounds.xy) / uBounds.zw; vShade = shade;`);
            shader.fragmentShader = shader.fragmentShader
                .replace('void main() {', `${GROUND_FRAGMENT}\nvoid main() {`)
                .replace('#include <color_fragment>', 'diffuseColor.rgb = groundColour();');
        };
        this.add('ground', new THREE.Mesh(geometry, material)).receiveShadow = true;
    }

    addSurroundings() {
        const { far, bounds } = this.hole;
        const inset = far.spacing * 0.5;
        const inside = (x, z) => x > bounds.minX - inset * 0.2 && x < bounds.maxX + inset * 0.2 && z > bounds.minZ - inset * 0.2 && z < bounds.maxZ + inset * 0.2;
        const lines = (min, count, low, high) => [...new Set([...Array.from({ length: count }, (_, i) => min + i * far.spacing), low, high])].sort((a, b) => a - b);
        const xs = lines(far.minX, far.columns, bounds.minX, bounds.maxX), zs = lines(far.minZ, far.rows, bounds.minZ, bounds.maxZ);
        // Along the hole's edge follow the fine ground, so the two meet
        const onEdge = (x, z) => (x === bounds.minX || x === bounds.maxX) && z >= bounds.minZ && z <= bounds.maxZ
            || (z === bounds.minZ || z === bounds.maxZ) && x >= bounds.minX && x <= bounds.maxX;
        const geometry = gridGeometry(xs, zs, (x, z) => onEdge(x, z) ? this.hole.heightAt(x, z) - 0.15 : far.at(x, z) - (inside(x, z) ? FAR_DROP : 0));
        const material = new THREE.MeshStandardMaterial({ color: this.theme.far, roughness: 1 });
        material.onBeforeCompile = shader => {
            shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vGround;')
                .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = position.xz;');
            shader.fragmentShader = shader.fragmentShader.replace('void main() {', `varying vec2 vGround;\n${NOISE}\nvoid main() {`)
                .replace('#include <color_fragment>', 'diffuseColor.rgb *= 0.55 + 0.5 * fbm(vGround * 0.02) + 0.4 * fbm(vGround * 0.16);');
        };
        this.add('surroundings', new THREE.Mesh(geometry, material));
        if (Number.isFinite(this.hole.seaLevel)) {
            const sea = this.add('sea', new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), this.waterMaterial()));
            sea.rotation.x = -Math.PI / 2;
            sea.position.set((bounds.minX + bounds.maxX) / 2, this.hole.seaLevel, (bounds.minZ + bounds.maxZ) / 2);
        }
    }

    waterMaterial() {
        return this.water ??= new THREE.MeshStandardMaterial({ color: 0x2b5f78, roughness: 0.18, metalness: 0.35 });
    }

    addWater() {
        for (const rings of this.hole.areas.water) {
            const toPoints = ring => Array.from({ length: ring.length / 2 }, (_, i) => new THREE.Vector2(ring[i * 2], -ring[i * 2 + 1]));
            const shape = new THREE.Shape(toPoints(rings[0]));
            shape.holes = rings.slice(1).map(ring => new THREE.Path(toPoints(ring)));
            const pond = this.add('water', new THREE.Mesh(new THREE.ShapeGeometry(shape), this.waterMaterial()));
            pond.rotation.x = -Math.PI / 2;
            pond.position.y = Math.max(...toPoints(rings[0]).map(p => this.hole.heightAt(p.x, -p.y))) + WATER_LIFT;
        }
    }

    addTrees() {
        const { trees } = this.hole;
        const count = trees.length / 3;
        if (!count) return;
        const variants = treeGeometries(this.theme.tree, this.low);
        const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true });
        // Thin out trees right in front of the camera, so they never hide the ball
        material.onBeforeCompile = shader => {
            shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
float nearFade = smoothstep(9.0, 15.0, length(vViewPosition));
if (nearFade < fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453)) discard;`);
        };
        const placed = variants.map(() => []);
        for (let i = 0; i < count; i++) placed[(i * 7 + Math.floor(Math.abs(trees[i * 3]) * 10)) % variants.length].push(i);
        const dummy = new THREE.Object3D(), tint = new THREE.Color();
        placed.forEach((members, v) => {
            if (!members.length) return;
            const mesh = this.add('trees', new THREE.InstancedMesh(variants[v], material, members.length));
            members.forEach((i, slot) => {
                const [x, z, height] = [trees[i * 3], trees[i * 3 + 1], trees[i * 3 + 2]];
                const spin = (x * 12.9898 + z * 78.233) % (Math.PI * 2);
                dummy.position.set(x, this.hole.heightAt(x, z) - 0.2, z);
                dummy.rotation.set(0, spin, 0);
                dummy.scale.set(height * (0.9 + 0.2 * Math.abs(Math.sin(spin * 3))), height, height * (0.9 + 0.2 * Math.abs(Math.cos(spin * 5))));
                dummy.updateMatrix();
                mesh.setMatrixAt(slot, dummy.matrix);
                mesh.setColorAt(slot, tint.setScalar(0.82 + 0.36 * Math.abs(Math.sin(i * 1.7))));
            });
            mesh.castShadow = !this.low;
            mesh.frustumCulled = false;
        });
    }

    addPin() {
        const { x, z } = this.hole.pin;
        const y = this.hole.heightAt(x, z);
        const cup = this.add('cup', new THREE.Mesh(new THREE.CircleGeometry(this.hole.cupRadius, 32), new THREE.MeshBasicMaterial({ color: 0x0a0a0a, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })));
        cup.position.set(x, y + CUP_LIFT, z);
        const slope = this.hole.normalAt?.(x, z);
        if (slope) cup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(slope.x, slope.y, slope.z));
        else cup.rotation.x = -Math.PI / 2;

        const pole = this.add('pole', new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, FLAG_HEIGHT, 8), new THREE.MeshStandardMaterial({ color: 0xf8f5e6 })));
        pole.position.set(x, y + FLAG_HEIGHT / 2, z);
        pole.castShadow = true;
        const cloth = new THREE.PlaneGeometry(1.5, 0.9, 8, 1);
        const waves = cloth.attributes.position;
        for (let i = 0; i < waves.count; i++) waves.setZ(i, Math.sin((waves.getX(i) + 0.75) * 3.2) * 0.09);
        cloth.computeVertexNormals();
        const flag = this.add('flag', new THREE.Mesh(cloth, new THREE.MeshStandardMaterial({ color: 0xe5342b, side: THREE.DoubleSide, emissive: 0x5a0f0b })));
        flag.position.set(x + 0.78, y + FLAG_HEIGHT - 0.5, z);
        flag.castShadow = true;
    }

    dispose() {
        this.scene.remove(this.group);
        const materials = new Set();
        this.group.traverse(object => {
            if (object.name !== 'trees') object.geometry?.dispose(); // Tree shapes are shared between holes
            if (object.material) materials.add(object.material);
            object.dispose?.();
        });
        materials.forEach(material => material.dispose());
        this.mask.dispose();
    }
}
