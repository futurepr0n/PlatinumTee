import * as THREE from 'three';
import { createRandom } from '../random.js';

// Keep sparse variants together. Split large forests so both cameras can reject whole blocks.
export function treeBlocks(trees, near) {
    const block = near ? 28 : 78;
    if (!trees.length) return [];
    if (trees.length <= block) return [{ members: trees }];
    let left = Infinity, right = -Infinity, front = Infinity, back = -Infinity;
    for (const { x, z } of trees) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        front = Math.min(front, z);
        back = Math.max(back, z);
    }
    trees.sort(right - left > back - front ? (a, b) => a.x - b.x : (a, b) => a.z - b.z);
    const mid = trees.length >> 1;
    return [...treeBlocks(trees.slice(0, mid), near), ...treeBlocks(trees.slice(mid), near)];
}

export function shadeTree(material) {
    const before = material.onBeforeCompile, key = material.customProgramCacheKey();
    material.customProgramCacheKey = () => 'super:' + key;
    material.onBeforeCompile = (shader, renderer) => {
        before.call(material, shader, renderer);
        // The lower branches and trunk see less sky than the crown.
        shader.vertexShader = shader.vertexShader
            .replace('void main() {', 'varying float vOpenSky;\nvoid main() {')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOpenSky = smoothstep(0.18, 0.97, position.y);');
        shader.fragmentShader = shader.fragmentShader
            .replace('void main() {', 'varying float vOpenSky;\nvoid main() {')
            .replace('#include <aomap_fragment>', `#include <aomap_fragment>
reflectedLight.indirectDiffuse *= mix(0.82, 1.24, vOpenSky);
#if defined(USE_MAP) && NUM_DIR_LIGHTS > 0
// A leaf cluster transmits some sun even behind another layer of leaves.
vec3 sun = directionalLights[0].color;
float facingSun = max(dot(-directionalLights[0].direction, normalize(vViewPosition)), 0.0);
float warmth = mix(0.17, 0.56, vOpenSky) * (0.76 + 0.44 * facingSun);
reflectedLight.directDiffuse *= 0.68;
reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.05, 1.04, 0.58) * sun * RECIPROCAL_PI * warmth;
#else
reflectedLight.indirectDiffuse *= 1.65;
#endif`);
    };
}

// Keep the same branch centres across detail changes. Split each spray into three
// smaller fans nearby, and let broader sprays cover alternate cards at distance.
function sprays(source, close) {
    const random = createRandom(42), geometry = new THREE.BufferGeometry();
    const { position, normal, color, uv } = source.attributes;
    const count = close ? position.count * 3 : Math.ceil(position.count / 12) * 6;
    const xyz = new Float32Array(count * 3), rgb = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3), coords = new Float32Array(count * 2);
    const centre = new THREE.Vector3(), corner = new THREE.Vector3(), axis = new THREE.Vector3();
    const offset = new THREE.Vector3(), corners = [0, 1, 5];
    let at = 0;
    for (let i = 0; i < position.count; i += close ? 6 : 12) {
        centre.fromBufferAttribute(position, i).lerp(corner.fromBufferAttribute(position, i + 2), 0.5);
        axis.fromBufferAttribute(normal, i);
        for (let j = 0; j < (close ? 3 : 1); j++) {
            const angle = close ? (random() - 0.5) * 1.8 : 0;
            const tint = close ? 0.73 + random() * 0.58 : 1;
            const reach = close ? 0.55 + random() * 0.13 : 1.34;
            offset.fromBufferAttribute(position, i + corners[j]).sub(centre).multiplyScalar(close ? 0.36 : 0);
            for (let k = i; k < i + 6; k++, at++) {
                corner.fromBufferAttribute(position, k).sub(centre).multiplyScalar(reach).applyAxisAngle(axis, angle).add(centre).add(offset).toArray(xyz, at * 3);
                axis.toArray(normals, at * 3);
                corner.fromBufferAttribute(color, k).multiplyScalar(tint).toArray(rgb, at * 3);
                coords[at * 2] = uv.getX(k);
                coords[at * 2 + 1] = uv.getY(k);
            }
        }
    }
    for (const [name, data] of Object.entries({ position: xyz, normal: normals, color: rgb, uv: coords })) {
        geometry.setAttribute(name, new THREE.BufferAttribute(data, name === 'uv' ? 2 : 3));
    }
    return geometry;
}

export class Crowns {
    shapes = new Map();
    stands = [];

    add(mesh, members) {
        const base = mesh.geometry;
        if (!this.shapes.has(base)) this.shapes.set(base, { base, close: sprays(base, true), far: sprays(base, false) });
        this.stands.push({ mesh, members, shapes: this.shapes.get(base) });
    }

    update(eye) {
        for (let i = 0; i < this.stands.length; i++) {
            const { mesh, members, shapes } = this.stands[i];
            let nearest = Infinity;
            for (let j = 0; j < members.length; j++) {
                const tree = members[j];
                nearest = Math.min(nearest, (tree.x - eye.x) ** 2 + (tree.z - eye.z) ** 2);
            }
            const near = mesh.geometry === shapes.close ? 43 : 37;
            const far = mesh.geometry === shapes.far ? 82 : 94;
            mesh.geometry = nearest < near * near ? shapes.close : nearest > far * far ? shapes.far : shapes.base;
        }
    }

    dispose() {
        for (const { close, far } of this.shapes.values()) {
            close.dispose();
            far.dispose();
        }
    }
}
