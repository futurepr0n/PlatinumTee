// CourseStage.js - Flies over a hole behind the menu; drag and scroll to look around
import * as THREE from 'three';
import * as Course from '../course.js';
import { prefersLowDetail, createCamera, setupRenderer, addLights } from '../sceneSetup.js';
import { followShadowLight } from '../lighting.js';
import { addSky } from '../sky.js';
import { AdaptiveResolution } from '../adaptiveResolution.js';
import { Look } from '../looks/Look.js';
import { LookSwitch } from '../looks/LookSwitch.js';

const FLIGHT_SPEED = 9; // units per second
const IDLE_BEFORE_FLIGHT_MS = 7000;
const MIN_ZOOM = 14;
const MAX_ZOOM = 260;

export class CourseStage {
    constructor(container) {
        this.container = container;
        this.low = prefersLowDetail();
        this.still = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
        this.renderer = new THREE.WebGLRenderer({ antialias: !this.low, powerPreference: 'high-performance' });
        this.resolution = new AdaptiveResolution(this.renderer, Math.min(window.devicePixelRatio || 1, this.low ? 1.5 : 2), () => this.lookSwitch.tooSlow(), () => this.look?.pace ?? 'fast');
        setupRenderer(this.renderer, { shadows: !this.low });
        container.appendChild(this.renderer.domElement);
        this.scene = new THREE.Scene();
        addSky(this.scene);
        this.camera = createCamera();
        this.light = addLights(this.scene, { shadows: !this.low });
        this.look = new Look({ scene: this.scene, renderer: this.renderer, light: this.light, low: this.low });
        this.lookSwitch = new LookSwitch(container.parentElement, { look: this.look, onChange: Course.redrawHole, atBottom: true });
        Course.initCourse(this.scene, { low: this.low, look: this.look });
        this.line = [[0, 0], [0, -100]];
        this.travelled = 0;
        this.orbit = null;
        this.listen();
        this.resize();
        this.last = performance.now();
        this.renderer.setAnimationLoop(now => this.render(now));
    }

    /**
     * @param {HoleModel|null} hole - Real hole, or null for a generated one
     * @param {Object} [conditions] - {sky, wind} from conditionsOnHole
     */
    show(hole, { sky = null, wind = null } = {}) {
        Course.setSky(sky);
        Course.setWind(wind ?? { direction: 90, speed: 9 });
        const info = hole ? Course.showRealHole(hole) : Course.generateNewHole();
        this.line = hole ? hole.line : [[0, 0], [info.position.x, info.position.z]];
        this.travelled = 0;
        this.orbit = null;
        this.camera.lookAt(this.placeFlight(0, performance.now())); // So the look is measured with the hole in view
        this.lookSwitch.settle(this);
        return info;
    }

    /** Shows the same hole in other weather, without moving the camera */
    changeWeather({ sky, wind }) {
        Course.setSky(sky);
        Course.setWind(wind ?? { direction: 90, speed: 9 });
        Course.redrawHole();
    }

    listen() {
        const canvas = this.renderer.domElement;
        canvas.style.touchAction = 'none';
        let from = null;
        canvas.addEventListener('pointerdown', event => {
            from = { x: event.clientX, y: event.clientY };
            canvas.setPointerCapture(event.pointerId);
        });
        canvas.addEventListener('pointermove', event => {
            if (!from) return;
            const orbit = this.takeOver();
            orbit.turn -= (event.clientX - from.x) * 0.005;
            orbit.tilt = Math.min(1.45, Math.max(0.12, orbit.tilt + (event.clientY - from.y) * 0.004));
            from = { x: event.clientX, y: event.clientY };
        });
        const release = () => { from = null; };
        canvas.addEventListener('pointerup', release);
        canvas.addEventListener('pointercancel', release);
        canvas.addEventListener('wheel', event => {
            event.preventDefault();
            const orbit = this.takeOver();
            orbit.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, orbit.zoom * Math.exp(event.deltaY * 0.001)));
        }, { passive: false });
        window.addEventListener('resize', () => this.resize());
    }

    /** Switches from the flight to an orbit around what the camera was looking at */
    takeOver() {
        if (!this.orbit) {
            const { x, z } = this.pointAt(this.travelled + 40);
            const offset = this.camera.position.clone().sub(new THREE.Vector3(x, Course.getTerrainHeightAt(x, z), z));
            const zoom = offset.length();
            this.orbit = { x, z, zoom, turn: Math.atan2(offset.x, offset.z), tilt: Math.asin(Math.min(1, Math.max(0.12, offset.y / zoom))) };
        }
        this.orbit.at = performance.now();
        return this.orbit;
    }

    get length() {
        return this.line.slice(1).reduce((sum, [x, z], i) => sum + Math.hypot(x - this.line[i][0], z - this.line[i][1]), 0);
    }

    pointAt(distance) {
        let left = distance;
        for (let i = 1; i < this.line.length; i++) {
            const [ax, az] = this.line[i - 1], [bx, bz] = this.line[i];
            const step = Math.hypot(bx - ax, bz - az);
            if (left <= step || i === this.line.length - 1) return { x: ax + (bx - ax) * left / step, z: az + (bz - az) * left / step };
            left -= step;
        }
        return { x: 0, z: 0 };
    }

    render(now) {
        const seconds = Math.min(0.1, (now - this.last) / 1000);
        this.last = now;
        if (this.orbit && !this.still && now - this.orbit.at > IDLE_BEFORE_FLIGHT_MS) this.orbit = null;
        const focus = this.orbit ? this.placeOrbit() : this.placeFlight(seconds, now);
        const ground = Course.getTerrainHeightAt(this.camera.position.x, this.camera.position.z);
        this.camera.position.y = Math.max(this.camera.position.y, ground + 2);
        this.camera.lookAt(focus);
        followShadowLight(this.light, focus);
        this.resolution.tick(now);
        this.lookSwitch.tick(now);
        Course.tick(this.camera.position);
        this.look.render(this.scene, this.camera);
    }

    placeOrbit() {
        const { x, z, zoom, turn, tilt } = this.orbit;
        const focus = new THREE.Vector3(x, Course.getTerrainHeightAt(x, z), z);
        this.camera.position.set(x + Math.sin(turn) * Math.cos(tilt) * zoom, focus.y + Math.sin(tilt) * zoom, z + Math.cos(turn) * Math.cos(tilt) * zoom);
        return focus;
    }

    placeFlight(seconds, now) {
        if (!this.still) this.travelled = (this.travelled + seconds * FLIGHT_SPEED) % Math.max(60, this.length - 25);
        const behind = this.pointAt(this.travelled - 22), ahead = this.pointAt(this.travelled + 40);
        const sway = Math.sin(now * 0.00012) * 9;
        const height = Math.max(Course.getTerrainHeightAt(behind.x, behind.z), Course.getTerrainHeightAt(ahead.x, ahead.z));
        const target = new THREE.Vector3(behind.x + sway, height + 19, behind.z);
        if (this.travelled <= seconds * FLIGHT_SPEED * 2) this.camera.position.copy(target);
        else this.camera.position.lerp(target, Math.min(1, seconds * 1.5));
        return new THREE.Vector3(ahead.x, Course.getTerrainHeightAt(ahead.x, ahead.z) + 2, ahead.z);
    }

    resize() {
        const width = Math.max(1, this.container.clientWidth), height = Math.max(1, this.container.clientHeight);
        this.camera.aspect = width / height;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(width, height);
    }
}
