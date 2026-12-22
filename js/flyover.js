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
const SPACING = 1, DETAIL = 3; // Units between lines, and points along each stretch of line
const HALF_WIDTH = 13, MAX_LENGTH = 48, BEYOND = 9; // Enough to take in the whole green
const LIFT = 0.04;
const LINE_WIDTH = 0.05, DOT_SIZE = 0.13;
const SHADED_SLOPE = 0.045, SUNLIT = 0.26, SHADOW = 0.42; // Slope at full light or shadow, and how strong each is
const STEEP = 0.08; // This slope is as red as it gets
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
 * The shape of the green around a putt, sampled finely enough to follow every rise
 * @returns {Object} lines: strips of { x, y, z, slope } along and across the putt, ending at the green's edge;
 *   skin: { points, columns, cells } for shading it, where a missing point is off the green
 */
export function greenShape({ from, pin, heightAt, surfaceAt }) {
    const distance = Math.hypot(pin.x - from.x, pin.z - from.z) || 1;
    const ahead = { x: (pin.x - from.x) / distance, z: (pin.z - from.z) / distance };
    const back = Math.round(BEYOND / SPACING) * DETAIL;
    const rows = back + Math.ceil((Math.min(distance, MAX_LENGTH) + BEYOND) / SPACING) * DETAIL;
    const half = Math.round(HALF_WIDTH / SPACING) * DETAIL, columns = half * 2 + 1;
    const step = SPACING / DETAIL;
    const place = (row, column) => {
        const along = (row - back) * step, across = (column - half) * step;
        return { x: from.x + ahead.x * along - ahead.z * across, z: from.z + ahead.z * along + ahead.x * across };
    };
    const isGreen = ({ x, z }) => surfaceAt(x, z) === 'green';
    const sample = ({ x, z }) => {
        const fallX = (heightAt(x + step, z) - heightAt(x - step, z)) / (2 * step), fallZ = (heightAt(x, z + step) - heightAt(x, z - step)) / (2 * step);
        return { x, y: heightAt(x, z), z, fallX, fallZ, slope: Math.hypot(fallX, fallZ) };
    };
    const points = [];
    for (let row = 0; row <= rows; row++) {
        for (let column = 0; column < columns; column++) {
            const spot = place(row, column);
            points.push(isGreen(spot) ? sample(spot) : null);
        }
    }
    const at = (row, column) => points[row * columns + column];
    /** Where a line leaves the green, between a point on it and one off it */
    const edge = (on, off) => {
        let [low, high] = [0, 1];
        for (let i = 0; i < 6; i++) {
            const middle = (low + high) / 2;
            if (isGreen({ x: mix(on.x, off.x, middle), z: mix(on.z, off.z, middle) })) low = middle;
            else high = middle;
        }
        return sample({ x: mix(on.x, off.x, low), z: mix(on.z, off.z, low) });
    };
    const lines = [];
    const trace = (count, spot) => {
        let line = null;
        for (let i = 0; i < count; i++) {
            const point = at(...spot(i));
            if (point) {
                if (!line) lines.push(line = i ? [edge(point, place(...spot(i - 1)))] : []);
                line.push(point);
            } else if (line) {
                line.push(edge(line[line.length - 1], place(...spot(i))));
                line = null;
            }
        }
    };
    for (let column = 0; column < columns; column += DETAIL) trace(rows + 1, i => [i, column]);
    for (let row = 0; row <= rows; row += DETAIL) trace(columns, i => [row, i]);
    const cells = [];
    for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns - 1; column++) {
            const a = row * columns + column, corners = [a, a + 1, a + columns, a + columns + 1];
            if (corners.every(corner => points[corner])) cells.push(corners);
        }
    }
    return { lines, skin: { points, columns, cells }, ahead };
}

/** Light from one side, exaggerated so gentle swells show: 1 faces the light, -1 faces away */
export function shadeOf({ fallX, fallZ }, light) {
    return Math.max(-1, Math.min(1, -(fallX * light.x + fallZ * light.z) / SHADED_SLOPE));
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
        this.pin = { ...pin };
        this.seconds = Math.max(MIN_SECONDS, Math.min(MAX_SECONDS, distance / FLY_SPEED));
        this.progress = 0;
        if (isPutt && distance <= PUTT_REACH) {
            this.showGreen(greenShape({ from, pin, heightAt: this.heightAt, surfaceAt: this.surfaceAt })); // Without any green to show, it flies
        }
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

    showGreen({ lines, skin, ahead }) {
        if (!lines.length) return;
        const at = [], colours = [], colour = new THREE.Color();
        this.moving = [];
        for (const line of lines) {
            for (let i = 1; i < line.length; i++) {
                const a = line[i - 1], b = line[i], length = Math.hypot(b.x - a.x, b.z - a.z);
                if (length < 1e-4) continue;
                const wide = LINE_WIDTH / 2 / length, sx = (b.z - a.z) * wide, sz = (a.x - b.x) * wide;
                for (const [end, side] of [[a, -1], [a, 1], [b, 1], [a, -1], [b, 1], [b, -1]]) {
                    slopeColour(end.slope, colour);
                    at.push(end.x + sx * side, end.y + LIFT, end.z + sz * side);
                    colours.push(colour.r, colour.g, colour.b);
                }
            }
            for (let i = 0; i + DETAIL < line.length; i += DETAIL) {
                const path = line.slice(i, i + DETAIL + 1);
                if (path[0].y < path[DETAIL].y) path.reverse();
                const slope = (path[0].y - path[DETAIL].y) / SPACING;
                if (slope > LEVEL) this.moving.push({ path, slope, phase: (this.moving.length * 0.618) % 1 });
            }
        }
        const grid = new THREE.BufferGeometry();
        grid.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
        grid.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
        const dots = new THREE.BufferGeometry();
        dots.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(this.moving.length * 3), 3));
        // Hidden by the ground in front of them, so a rise reads as a rise
        const paint = { transparent: true, depthWrite: false, toneMapped: false, fog: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 };
        this.dots = new THREE.Points(dots, new THREE.PointsMaterial({ ...paint, color: '#ffffff', size: DOT_SIZE, map: spotTexture() }));
        this.lines = new THREE.Group();
        this.lines.add(
            new THREE.Mesh(this.skinGeometry(skin, ahead), new THREE.MeshBasicMaterial({ ...paint, vertexColors: true, side: THREE.DoubleSide })),
            new THREE.Mesh(grid, new THREE.MeshBasicMaterial({ ...paint, vertexColors: true, opacity: 0.85, side: THREE.DoubleSide })),
            this.dots
        );
        this.lines.children.forEach((part, i) => {
            part.renderOrder = 5 + i;
            part.frustumCulled = false;
        });
        this.scene.add(this.lines);
    }

    /** Light and shadow laid over the green, fading out at its edge */
    skinGeometry({ points, columns, cells }, ahead) {
        const light = { x: ahead.z * 0.8 - ahead.x * 0.6, z: -ahead.x * 0.8 - ahead.z * 0.6 }; // From the player's left, a little behind
        const places = new Float32Array(points.length * 3), colours = new Float32Array(points.length * 4);
        // Against the green's overall tilt, which the line colours show, so what stands out is its humps and hollows
        const known = points.filter(Boolean), average = key => known.reduce((sum, point) => sum + point[key], 0) / known.length;
        const tilt = { fallX: average('fallX'), fallZ: average('fallZ') };
        points.forEach((point, i) => {
            if (!point) return;
            const shade = shadeOf({ fallX: point.fallX - tilt.fallX, fallZ: point.fallZ - tilt.fallZ }, light), isEdge = [1, -1, columns, -columns].some(next => !points[i + next]);
            places.set([point.x, point.y + LIFT / 2, point.z], i * 3);
            const tone = shade > 0 ? 1 : 0;
            colours.set([tone, tone, tone * 0.9, isEdge ? 0 : shade > 0 ? shade * SUNLIT : -shade * SHADOW], i * 4);
        });
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(places, 3));
        geometry.setAttribute('color', new THREE.BufferAttribute(colours, 4));
        geometry.setIndex(cells.flatMap(([a, b, c, d]) => [a, b, c, b, d, c]));
        return geometry;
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
        this.moving.forEach(({ path, slope, phase }, i) => {
            const along = ((phase + seconds * DOT_SPEED * Math.min(slope, STEEP)) % 1) * DETAIL;
            const a = path[Math.floor(along)], b = path[Math.floor(along) + 1], t = along % 1;
            array[i * 3] = mix(a.x, b.x, t);
            array[i * 3 + 1] = mix(a.y, b.y, t) + LIFT * 1.5;
            array[i * 3 + 2] = mix(a.z, b.z, t);
        });
        this.dots.geometry.attributes.position.needsUpdate = true;
    }
}
