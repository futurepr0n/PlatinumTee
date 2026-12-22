// BallEffects.js - Rolling, tracer and splashes, worked out from where a ball is, so host and watchers match
import * as THREE from 'three';

const RADIUS = 0.1;
const TRAIL_POINTS = 44;
const TRAIL_WIDTH = 0.045;
const TRAIL_MIN_HEIGHT = 0.5; // No tracer for putts and rolling balls
const JUMP = 6; // units in one frame; a new turn or a drop, not a flight
const AIR_SPIN = 0.35; // radians a frame of backspin
const MAX_TURN = 0.9; // Faster than this looks like flicker
const DROPS = 46;
const SPLASH_SECONDS = 3.2;
const DROP_GRAVITY = 9;

const UP = new THREE.Vector3(0, 1, 0);

class Trail {
    constructor(scene) {
        this.points = [];
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL_POINTS * 6), 3).setUsage(THREE.DynamicDrawUsage));
        geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(TRAIL_POINTS * 8).fill(1), 4).setUsage(THREE.DynamicDrawUsage));
        const index = [];
        for (let i = 0; i < TRAIL_POINTS - 1; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
        geometry.setIndex(index);
        this.mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
        this.mesh.frustumCulled = false;
        this.mesh.visible = false;
        scene.add(this.mesh);
    }

    update(position, flying, eye) {
        if (flying) this.points.push(position.clone());
        else this.points.shift();
        if (this.points.length > TRAIL_POINTS) this.points.shift();
        const { points } = this;
        this.mesh.visible = points.length > 2;
        if (!this.mesh.visible) return;

        const { position: places, color } = this.mesh.geometry.attributes;
        const along = new THREE.Vector3(), side = new THREE.Vector3();
        points.forEach((point, i) => {
            along.subVectors(points[Math.min(i + 1, points.length - 1)], points[Math.max(i - 1, 0)]);
            side.subVectors(point, eye).cross(along).normalize().multiplyScalar(TRAIL_WIDTH * (i / points.length));
            places.setXYZ(i * 2, point.x + side.x, point.y + side.y, point.z + side.z);
            places.setXYZ(i * 2 + 1, point.x - side.x, point.y - side.y, point.z - side.z);
            const alpha = 0.5 * (i / points.length) ** 1.5;
            color.setW(i * 2, alpha);
            color.setW(i * 2 + 1, alpha);
        });
        places.needsUpdate = color.needsUpdate = true;
        this.mesh.geometry.setDrawRange(0, (points.length - 1) * 6);
    }

    dispose(scene) {
        scene.remove(this.mesh);
        this.mesh.geometry.dispose();
        this.mesh.material.dispose();
    }
}

/** A crown of drops and widening rings */
class Splash {
    constructor(scene, { x, z }, level, force) {
        this.level = level;
        this.age = 0;
        this.group = new THREE.Group();
        this.group.name = 'splash';
        this.group.position.set(x, level, z);
        this.drops = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.045, 0), new THREE.MeshStandardMaterial({ color: 0xf2f9ff, roughness: 0.15, transparent: true, opacity: 0.9 }), DROPS);
        this.drops.frustumCulled = false;
        this.flights = Array.from({ length: DROPS }, () => {
            const angle = Math.random() * Math.PI * 2, out = (0.35 + Math.random() * 1.3) * force;
            return { x: Math.cos(angle) * out, y: (2 + Math.random() * 3.2) * force, z: Math.sin(angle) * out, size: 0.5 + Math.random() };
        });
        const rings = new THREE.ShaderMaterial({
            transparent: true,
            depthWrite: false,
            uniforms: { uAge: { value: 0 } },
            vertexShader: 'varying vec2 vAt; void main() { vAt = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
            fragmentShader: `varying vec2 vAt; uniform float uAge;
void main() {
    float r = length(vAt), reach = 0.25 + uAge * 1.15;
    float waves = pow(0.5 + 0.5 * sin((r - reach) * 13.0), 3.0) * smoothstep(reach, reach - 0.12, r) * smoothstep(reach - 1.5, reach - 0.2, r);
    float foam = (1.0 - smoothstep(0.1, 0.5, r)) * (1.0 - smoothstep(0.2, 1.1, uAge));
    gl_FragColor = vec4(vec3(0.93, 0.97, 1.0), max(waves * 0.55, foam * 0.8) * (1.0 - smoothstep(1.2, ${SPLASH_SECONDS.toFixed(1)}, uAge)));
}`
        });
        this.rings = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), rings);
        this.rings.rotation.x = -Math.PI / 2;
        this.rings.position.y = 0.03;
        this.group.add(this.drops, this.rings);
        scene.add(this.group);
        this.update(0);
    }

    update(seconds) {
        this.age += seconds;
        const matrix = new THREE.Matrix4(), { age } = this;
        this.flights.forEach(({ x, y, z, size }, i) => {
            const height = y * age - DROP_GRAVITY * age * age / 2;
            const scale = height < -0.05 ? 0 : size * Math.max(0.3, 1 - age * 0.5);
            matrix.makeScale(scale, scale, scale).setPosition(x * age, height, z * age);
            this.drops.setMatrixAt(i, matrix);
        });
        this.drops.instanceMatrix.needsUpdate = true;
        this.rings.material.uniforms.uAge.value = age;
        return age < SPLASH_SECONDS;
    }

    dispose(scene) {
        scene.remove(this.group);
        this.drops.dispose();
        for (const mesh of [this.drops, this.rings]) {
            mesh.geometry.dispose();
            mesh.material.dispose();
        }
    }
}

export class BallEffects {
    /**
     * @param {Object} scene - Three.js scene
     * @param {Object} ground - { heightAt(x, z), waterLevelAt(x, z) } for the hole on screen
     */
    constructor(scene, { heightAt, waterLevelAt }) {
        Object.assign(this, { scene, heightAt, waterLevelAt });
        this.balls = new Map();
        this.splashes = [];
        this.last = null;
    }

    /** Turns one ball the way it travels, draws its tracer, and splashes when it goes under */
    follow(id, mesh, eye) {
        const position = mesh.position;
        let ball = this.balls.get(id);
        if (!ball) this.balls.set(id, ball = { at: position.clone(), trail: new Trail(this.scene) });

        const move = position.clone().sub(ball.at), distance = move.length();
        const jumped = distance > JUMP;
        const above = position.y - RADIUS - this.heightAt(position.x, position.z);
        if (distance > 1e-5 && !jumped) {
            const heading = move.clone().setY(0);
            if (heading.lengthSq() > 1e-10) {
                const axis = new THREE.Vector3().crossVectors(UP, heading).normalize();
                const angle = above < 0.05 ? Math.min(MAX_TURN, heading.length() / RADIUS) : -AIR_SPIN;
                mesh.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, angle));
            }
            const level = this.waterLevelAt(position.x, position.z);
            if (level !== null && position.y < level && ball.at.y >= level) {
                this.splashes.push(new Splash(this.scene, position, level, Math.min(1.25, 0.8 + (ball.speed ?? 0) * 0.8)));
            }
        }
        if (jumped) ball.trail.points.length = 0;
        ball.trail.update(position, !jumped && distance > 1e-5 && above > TRAIL_MIN_HEIGHT, eye);
        ball.speed = jumped ? 0 : Math.max(distance, (ball.speed ?? 0) * 0.8);
        ball.at.copy(position);
    }

    /** @param {number} now - Animation clock in ms */
    tick(now) {
        const seconds = this.last === null ? 0 : Math.min(0.1, (now - this.last) / 1000);
        this.last = now;
        this.splashes = this.splashes.filter(splash => splash.update(seconds) || splash.dispose(this.scene));
    }

    clear() {
        for (const { trail } of this.balls.values()) trail.dispose(this.scene);
        for (const splash of this.splashes) splash.dispose(this.scene);
        this.balls.clear();
        this.splashes = [];
    }
}
