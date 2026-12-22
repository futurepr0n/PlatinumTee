// flyover.js - While held: a flight from the player's view to the hole, or lines showing how the green lies for a putt
import * as THREE from 'three';

const FLY_SPEED = 75; // Units a second
const MIN_SECONDS = 1.1, MAX_SECONDS = 3.4;
const RETURN_SECONDS = 0.35;
const STOP_SHORT = 11, ARRIVE_HEIGHT = 5; // Units from the hole at the end
const CLIMB = 0.14, MAX_CLIMB = 34;
const CLEARANCE = 3;
const LONGEST_HOLD_MS = 20000; // In case the word to stop never arrives

const PUTT_REACH = 60; // From farther away the putter gets the flight too
const SPACING = 0.75, HALF_WIDTH = 6, MAX_LENGTH = 48;
const BEYOND = 3;
const LIFT = 0.035;
const LINE_WIDTH = 0.055, DOT_SIZE = 0.13;
const STEEP = 0.05; // This slope is as red as it gets
const DOT_SPEED = 26; // Lengths of a square each second for a slope of 1
const LEVEL = 0.002; // Too flat to move a dot
const COLOURS = [new THREE.Color('#7CFF9B'), new THREE.Color('#FFE45C'), new THREE.Color('#FF4B3E')];

export const flyLabel = isPutt => isPutt ? 'Hold to read green' : 'Hold to fly';
const smooth = t => t * t * (3 - 2 * t);
const mix = (a, b, t) => a + (b - a) * t;

/** Green when level, through yellow, to red when steep */
export function slopeColour(slope, target = new THREE.Color()) {
    const t = Math.min(1, Math.abs(slope) / STEEP) * 2;
    return t < 1 ? target.copy(COLOURS[0]).lerp(COLOURS[1], t) : target.copy(COLOURS[1]).lerp(COLOURS[2], t - 1);
}

/** A soft round spot, as points are square by themselves */
function spotTexture() {
    const size = 32, data = new Uint8Array(size * size * 4).fill(255);
    for (let i = 0; i < size * size; i++) {
        const off = Math.hypot(i % size - size / 2 + 0.5, Math.floor(i / size) - size / 2 + 0.5) / (size / 2);
        data[i * 4 + 3] = 255 * Math.max(0, Math.min(1, (1 - off) * 5));
    }
    const texture = new THREE.DataTexture(data, size, size);
    texture.needsUpdate = true;
    return texture;
}

/**
 * The squares of the green around a putt, lined up with it
 * @returns {Array} Sides as { a, b, slope }: a and b are {x, y, z}, b the lower end; slope is the fall per unit
 */
export function greenLines({ from, pin, heightAt, surfaceAt }) {
    const distance = Math.hypot(pin.x - from.x, pin.z - from.z) || 1;
    const ahead = { x: (pin.x - from.x) / distance, z: (pin.z - from.z) / distance };
    const rows = Math.ceil((Math.min(distance, MAX_LENGTH) + BEYOND * 2) / SPACING);
    const columns = Math.round(HALF_WIDTH / SPACING);
    const points = new Map();
    for (let row = 0; row <= rows; row++) {
        for (let column = -columns; column <= columns; column++) {
            const along = row * SPACING - BEYOND, across = column * SPACING;
            const x = from.x + ahead.x * along - ahead.z * across, z = from.z + ahead.z * along + ahead.x * across;
            if (surfaceAt(x, z) === 'green') points.set(`${row},${column}`, { x, y: heightAt(x, z), z });
        }
    }
    const sides = [];
    for (const [key, point] of points) {
        const [row, column] = key.split(',').map(Number);
        for (const next of [points.get(`${row + 1},${column}`), points.get(`${row},${column + 1}`)]) {
            if (!next) continue;
            const [a, b] = point.y >= next.y ? [point, next] : [next, point];
            sides.push({ a, b, slope: (a.y - b.y) / SPACING });
        }
    }
    return sides;
}

export class Flyover {
    /** @param {Object} options - heightAt(x, z) and surfaceAt(x, z) describe the ground */
    constructor({ scene, camera, heightAt, surfaceAt }) {
        Object.assign(this, { scene, camera, heightAt, surfaceAt });
        this.held = false;
        this.progress = 0;
        this.lines = null;
        this.eye = new THREE.PerspectiveCamera();
        this.saved = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
    }

    /** @param {Object} look - from: the ball; pin: the hole; isPutt */
    start({ from, pin, isPutt }) {
        const distance = Math.hypot(pin.x - from.x, pin.z - from.z);
        this.stop();
        this.held = true;
        this.startedAt = null;
        if (isPutt && distance <= PUTT_REACH) {
            this.showLines(greenLines({ from, pin, heightAt: this.heightAt, surfaceAt: this.surfaceAt }));
            return;
        }
        this.progress = 0;
        this.pin = { ...pin };
        this.seconds = Math.max(MIN_SECONDS, Math.min(MAX_SECONDS, distance / FLY_SPEED));
    }

    stop() {
        this.held = false;
        this.hideLines();
    }

    /** Back to the player's view at once, as when the ball is struck */
    cut() {
        this.stop();
        this.progress = 0;
    }

    showLines(sides) {
        if (!sides.length) return;
        const at = [], colours = [], colour = new THREE.Color();
        for (const { a, b, slope } of sides) {
            slopeColour(slope, colour);
            const wide = LINE_WIDTH / 2 / (Math.hypot(b.x - a.x, b.z - a.z) || 1);
            const sx = (b.z - a.z) * wide, sz = (a.x - b.x) * wide;
            for (const [end, side] of [[a, -1], [a, 1], [b, 1], [a, -1], [b, 1], [b, -1]]) {
                at.push(end.x + sx * side, end.y + LIFT, end.z + sz * side);
                colours.push(colour.r, colour.g, colour.b);
            }
        }
        const grid = new THREE.BufferGeometry();
        grid.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
        grid.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
        this.moving = sides.filter(({ slope }) => slope > LEVEL).map((side, i) => ({ ...side, phase: (i * 0.618) % 1 }));
        const dots = new THREE.BufferGeometry();
        dots.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(this.moving.length * 3), 3));
        const paint = { transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false };
        this.lines = new THREE.Group();
        this.dots = new THREE.Points(dots, new THREE.PointsMaterial({ ...paint, color: '#ffffff', size: DOT_SIZE, map: spotTexture() }));
        this.lines.add(new THREE.Mesh(grid, new THREE.MeshBasicMaterial({ ...paint, vertexColors: true, opacity: 0.8, side: THREE.DoubleSide })), this.dots);
        for (const part of this.lines.children) {
            part.renderOrder = 5;
            part.frustumCulled = false;
        }
        this.scene.add(this.lines);
    }

    hideLines() {
        if (!this.lines) return;
        this.scene.remove(this.lines);
        for (const { geometry, material } of this.lines.children) {
            geometry.dispose();
            material.map?.dispose();
            material.dispose();
        }
        this.lines = null;
    }

    /** Draws one frame; the game's own camera is lent to the flight and handed back untouched */
    render(now, draw) {
        const seconds = Math.min(0.1, Math.max(0, now - (this.last ?? now)) / 1000);
        this.last = now;
        if (this.held) {
            this.startedAt ??= now;
            if (now - this.startedAt > LONGEST_HOLD_MS) this.stop();
        }
        if (this.lines) this.moveDots(now / 1000);
        const isFlying = this.held && !this.lines;
        if (this.pin) this.progress = Math.max(0, Math.min(1, this.progress + (isFlying ? seconds / this.seconds : -seconds / RETURN_SECONDS)));
        if (!this.progress) return draw();

        const { camera, saved } = this;
        saved.position.copy(camera.position);
        saved.quaternion.copy(camera.quaternion);
        this.place(smooth(this.progress));
        draw();
        camera.position.copy(saved.position);
        camera.quaternion.copy(saved.quaternion);
        camera.updateMatrixWorld();
    }

    place(t) {
        const { camera, pin, eye } = this, { x, y, z } = camera.position;
        const distance = Math.hypot(pin.x - x, pin.z - z);
        const share = Math.max(0, distance - STOP_SHORT) / (distance || 1) * t;
        const at = { x: mix(x, pin.x, share), z: mix(z, pin.z, share) };
        const arc = Math.sin(Math.PI * t) * Math.min(MAX_CLIMB, distance * CLIMB);
        const height = Math.max(mix(y, pin.y + ARRIVE_HEIGHT, t) + arc, this.heightAt(at.x, at.z) + CLEARANCE * t);
        eye.position.set(at.x, height, at.z);
        eye.up.copy(camera.up);
        eye.lookAt(pin.x, pin.y + 0.5, pin.z);
        camera.position.copy(eye.position);
        camera.quaternion.slerp(eye.quaternion, Math.min(1, t * 2.5));
        camera.updateMatrixWorld();
    }

    moveDots(seconds) {
        const { array } = this.dots.geometry.attributes.position;
        this.moving.forEach(({ a, b, slope, phase }, i) => {
            const t = (phase + seconds * DOT_SPEED * Math.min(slope, STEEP)) % 1;
            array[i * 3] = mix(a.x, b.x, t);
            array[i * 3 + 1] = mix(a.y, b.y, t) + LIFT;
            array[i * 3 + 2] = mix(a.z, b.z, t);
        });
        this.dots.geometry.attributes.position.needsUpdate = true;
    }
}
