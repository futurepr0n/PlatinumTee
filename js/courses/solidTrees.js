// solidTrees.js - Solid, still trees for the light and original looks, one unit tall.
// No leaf pictures: see-through leaves drawn over each other are what slow weak graphics down most.
import * as THREE from 'three';
import { createRandom } from '../random.js';

const UP = new THREE.Vector3(0, 1, 0);
const vec = (x, y, z) => new THREE.Vector3(x, y, z);
const BARK = 0x6b5442;

/** Gathers coloured parts into one mesh, so a tree is a single thing to draw */
class Solid {
    constructor(random, isPlain) {
        Object.assign(this, { random, isPlain, position: [], normal: [], color: [] });
    }

    /** Darker underneath, as if the sky lit it */
    add(geometry, colour, { low = 0, high = 1, shade = 0 } = {}) {
        const flat = geometry.index ? geometry.toNonIndexed() : geometry;
        const { position, normal } = flat.attributes;
        const base = new THREE.Color(colour);
        for (let i = 0; i < position.count; i++) {
            const lit = 1 - shade * (1 - Math.min(1, Math.max(0, (position.getY(i) - low) / (high - low))));
            this.position.push(position.getX(i), position.getY(i), position.getZ(i));
            this.normal.push(normal.getX(i), normal.getY(i), normal.getZ(i));
            this.color.push(base.r * lit, base.g * lit, base.b * lit);
        }
    }

    limb(from, to, thick, thin, colour = BARK) {
        const span = to.clone().sub(from);
        const limb = new THREE.CylinderGeometry(thin, thick, span.length(), this.isPlain ? 5 : 3, 1, true);
        limb.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, span.normalize()));
        limb.translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
        this.add(limb, colour);
    }

    /** An uneven ball of leaves; round ones have 80 faces and the rest 20 */
    ball(centre, size, colour, { round = false } = {}) {
        const ball = new THREE.IcosahedronGeometry(1, round ? 1 : 0);
        const { position, normal } = ball.attributes;
        const [a, b] = [this.random() * 6, this.random() * 6];
        const point = vec();
        for (let i = 0; i < position.count; i++) {
            point.fromBufferAttribute(position, i);
            const out = 1 + 0.13 * Math.sin(point.x * 4 + a) * Math.cos(point.z * 4 + b) + 0.06 * Math.sin(point.y * 7 + a); // The same at shared corners
            if (this.isPlain) normal.setXYZ(i, point.x, point.y + 0.25, point.z);
            position.setXYZ(i, centre.x + point.x * out * size.x, centre.y + point.y * out * size.y, centre.z + point.z * out * size.z);
        }
        this.add(ball, colour, { low: centre.y - size.y, high: centre.y + size.y, shade: 0.35 });
    }

    cone(bottom, top, radius, sides, colour, turn) {
        const cone = new THREE.ConeGeometry(radius, top - bottom, sides, 1, true, turn);
        cone.translate(0, (bottom + top) / 2, 0);
        this.add(cone, colour, { low: bottom, high: top, shade: 0.35 });
    }

    geometry() {
        const geometry = new THREE.BufferGeometry();
        for (const name of ['position', 'normal', 'color']) geometry.setAttribute(name, new THREE.Float32BufferAttribute(this[name], 3));
        return geometry;
    }
}

// Heights and widths follow TreeColliders, so the ball meets what is seen
const MAKERS = {
    pine(tree) {
        const tiers = tree.isPlain ? 5 : 2, sides = tree.isPlain ? 8 : 5;
        tree.limb(vec(0, -0.04, 0), vec(0, tree.isPlain ? 0.4 : 0.3, 0), 0.022, 0.015);
        for (let i = 0; i < tiers; i++) {
            const up = i / tiers;
            tree.cone(0.12 + up * 0.72, Math.min(0.99, 0.12 + up * 0.72 + (tree.isPlain ? 0.32 : 0.55)), 0.245 * (1 - up * 0.78), sides, i % 2 ? 0x4f7a45 : 0x446d3e, i * 1.1);
        }
    },
    broadleaf(tree) {
        tree.limb(vec(0, -0.04, 0), vec(0, 0.5, 0), 0.034, 0.02);
        if (!tree.isPlain) return tree.ball(vec(0, 0.64, 0), vec(0.29, 0.31, 0.29), 0x6b9a48);
        tree.ball(vec(0.02, 0.68, 0), vec(0.24, 0.26, 0.24), 0x6f9f4b, { round: true });
        tree.ball(vec(-0.13, 0.53, 0.08), vec(0.17, 0.16, 0.17), 0x5f8d42);
        tree.ball(vec(0.13, 0.54, 0.1), vec(0.16, 0.15, 0.16), 0x689647);
        tree.ball(vec(0.02, 0.52, -0.14), vec(0.18, 0.16, 0.17), 0x5b883f);
    },
    cypress(tree) {
        const top = vec(0.06, 0.78, 0.03);
        tree.limb(vec(0, -0.04, 0), top, 0.034, 0.012);
        if (!tree.isPlain) return tree.ball(vec(0.04, 0.7, 0.02), vec(0.3, 0.19, 0.28), 0x5f8248);
        tree.ball(vec(0.08, 0.83, 0.03), vec(0.2, 0.1, 0.19), 0x6a8d4e, { round: true });
        tree.ball(vec(-0.12, 0.66, 0.05), vec(0.18, 0.08, 0.17), 0x597c44);
        tree.ball(vec(0.16, 0.6, -0.06), vec(0.16, 0.075, 0.17), 0x547640);
        tree.limb(vec(0.02, 0.36, 0.01), vec(-0.12, 0.64, 0.05), 0.013, 0.006);
        tree.limb(vec(0.02, 0.36, 0.01), vec(0.16, 0.58, -0.06), 0.013, 0.006);
    },
    tallPine(tree) {
        tree.limb(vec(0, -0.03, 0), vec(0, 0.9, 0), 0.02, 0.008, 0x7d5a45);
        if (!tree.isPlain) return tree.ball(vec(0, 0.78, 0), vec(0.15, 0.21, 0.15), 0x56803f);
        tree.ball(vec(0.01, 0.9, 0), vec(0.095, 0.09, 0.095), 0x5f8a47);
        tree.ball(vec(-0.05, 0.76, 0.03), vec(0.12, 0.08, 0.12), 0x557e40, { round: true });
        tree.ball(vec(0.07, 0.64, -0.03), vec(0.1, 0.06, 0.1), 0x4e753b);
    },
    palm(tree) {
        const joints = tree.isPlain ? 3 : 1, spine = t => vec(0.08 * t * t, t * 0.87, 0);
        for (let i = 0; i < joints; i++) tree.limb(spine(i ? i / joints : -0.03), spine((i + 1) / joints), 0.02 - i * 0.002, 0.018 - i * 0.002, 0x8a7a63);
        const top = spine(1), fronds = tree.isPlain ? 9 : 6;
        for (let i = 0; i < fronds; i++) {
            const angle = i / fronds * Math.PI * 2 + tree.random() * 0.4, lift = i % 2 ? 0.08 : 0.03;
            const at = (out, up, side) => vec(top.x + Math.cos(angle) * out - Math.sin(angle) * side, top.y + up, Math.sin(angle) * out + Math.cos(angle) * side);
            const tip = at(0.235, lift - 0.13, 0), left = at(0.12, lift, -0.045), right = at(0.12, lift, 0.045);
            const frond = new THREE.BufferGeometry().setFromPoints([top, left, right, left, tip, right]);
            frond.setAttribute('normal', new THREE.Float32BufferAttribute(Array.from({ length: 6 }, () => [0, 1, 0]).flat(), 3));
            tree.add(frond, i % 2 ? 0x7da64c : 0x6b9442);
        }
    },
    gorse(tree) {
        tree.ball(vec(0, 0.4, 0), vec(0.85, 0.58, 0.85), 0x5d7038);
        if (!tree.isPlain) return;
        for (let i = 0; i < 4; i++) tree.ball(vec(Math.cos(i * 1.7) * 0.45, 0.66, Math.sin(i * 1.7) * 0.45), vec(0.3, 0.22, 0.3), 0xc9ab38);
    }
};

/** @param {string} detail - 'plain' for the original look, 'light' for the light one */
export function solidTree(kind, detail) {
    const tree = new Solid(createRandom(31), detail === 'plain');
    MAKERS[kind](tree);
    return { leaves: tree.geometry(), wood: null, texture: 'solid', bark: null };
}

/** Trees between the camera and the ball sink away; fading them would cost every pixel */
export function solidMaterial() {
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    material.onBeforeCompile = shader => {
        shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
vec3 root = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
transformed *= smoothstep(8.0, 12.0, distance(root.xz, cameraPosition.xz));`);
        shader.fragmentShader = shader.fragmentShader // Fronds seen from below are lit as from above
            .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
    };
    return material;
}
