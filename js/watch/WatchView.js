// WatchView.js - Live 3D view of the host's hole, rebuilt from its seed; never runs physics
import * as THREE from 'three';
import * as Course from '../course.js';
import * as Camera from '../camera.js';
import { followShadowLight } from '../lighting.js';
import { addSky } from '../sky.js';
import { AdaptiveResolution } from '../adaptiveResolution.js';
import { Look } from '../looks/Look.js';
import { LookSwitch } from '../looks/LookSwitch.js';
import { loadHoleWhile } from '../courses/courseStore.js';
import { prefersLowDetail, createCamera, setupRenderer, addLights, createBallMesh, createAimArrow, pointAimArrow } from '../sceneSetup.js';
import { BallEffects } from '../effects/BallEffects.js';
import { Flyover } from '../flyover.js';
import { WindDial } from '../ui/WindDial.js';
import { renderOverlay } from './overlay.js';

const TOUCH_PIXEL_RATIO = 1.5;
const DESKTOP_PIXEL_RATIO = 2;

export function isTouchDevice() {
    return Boolean(globalThis.matchMedia?.('(pointer: coarse)').matches) || (globalThis.navigator?.maxTouchPoints ?? 0) > 0;
}

/**
 * Shot direction in degrees (0 = straight down the -z fairway) from a point toward the hole
 */
export function directionToward(from, to) {
    return Math.atan2(to.x - from.x, -(to.z - from.z)) * 180 / Math.PI;
}

export class WatchView {
    /**
     * @param {Object} options
     * @param {HTMLElement} options.container - Element to fill; its size drives the canvas
     * @param {WatchModel} options.model - Shared watch state
     * @throws When WebGL is unavailable, so the caller can fall back to WatchMap
     */
    constructor({ container, model }) {
        this.container = container;
        this.model = model;
        this.frame = null;
        this.paused = false;
        this.appliedCamera = null;
        this.followingId = null;
        this.showingResult = false;
        this.balls = new Map();
        this.overlay = null;

        const touch = isTouchDevice() || prefersLowDetail();
        this.renderer = new THREE.WebGLRenderer({ antialias: !touch, powerPreference: 'high-performance' });
        this.resolution = new AdaptiveResolution(this.renderer, Math.min(globalThis.devicePixelRatio || 1, touch ? TOUCH_PIXEL_RATIO : DESKTOP_PIXEL_RATIO), () => this.lookSwitch.tooSlow(), () => this.look?.pace ?? 'fast');
        setupRenderer(this.renderer, { shadows: !touch });
        this.renderer.domElement.className = 'watch-canvas';
        container.appendChild(this.renderer.domElement);

        this.scene = new THREE.Scene();
        addSky(this.scene);
        this.camera = createCamera();
        this.builtHole = null;
        this.aimArrow = createAimArrow({ guide: true });
        this.aimArrow.visible = false;
        this.scene.add(this.aimArrow);
        this.shadowLight = addLights(this.scene, { shadows: !touch });

        Camera.initCamera(this.camera);
        Camera.setGround(Course.getTerrainHeightAt);
        this.look = new Look({ scene: this.scene, renderer: this.renderer, light: this.shadowLight, low: touch });
        this.lookSwitch = new LookSwitch(container, { look: this.look, onChange: Course.redrawHole });
        Course.initCourse(this.scene, { low: touch, look: this.look });

        this.effects = new BallEffects(this.scene, { heightAt: Course.getTerrainHeightAt, waterLevelAt: Course.getWaterLevelAt });

        this.flyover = new Flyover({ scene: this.scene, camera: this.camera, heightAt: Course.getTerrainHeightAt, surfaceAt: Course.getSurfaceAt });

        this.windDial = new WindDial(container.appendChild(document.createElement('div')));
        this.windDial.element.hidden = true;

        this.resize = this.resize.bind(this);
        this.resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(this.resize) : null;
        if (this.resizeObserver) this.resizeObserver.observe(container);
        else window.addEventListener('resize', this.resize);
        this.resize();

        if (model.hole) this.changed('hole');
        this.changed('update');
        this.resume();
    }

    /**
     * Reacts to a model change reported by WatchModel.handle
     */
    changed(kind) {
        if (kind === 'update') Course.setFlag(this.model.update?.flag?.isIn ?? true);
        if (kind === 'hole') this.buildHole();
        if (kind === 'hole' || kind === 'update') this.overlay = renderOverlay(this.container, this.overlay, this.model);
    }

    buildHole() {
        const { hole } = this.model;
        this.builtHole = null;
        this.flyover.cut();
        Course.setSky(hole.sky);
        if (hole.wind) Course.setWind(hole.wind);
        this.windDial.element.hidden = !hole.wind;
        if (hole.wind) this.windDial.set(hole.wind);
        if (hole.course) {
            // The host may move on, or this view may close, while the file loads
            const isWanted = () => !this.destroyed && this.model.hole.course === hole.course && this.model.hole.hole === hole.hole;
            loadHoleWhile(isWanted, hole.course, hole.hole).then(real => {
                if (!real) return;
                Course.showRealHole(real);
                if (hole.wind) this.windDial.set(hole.wind, real.bearing);
                this.builtHole = hole;
                this.appliedCamera = null;
                this.lookSwitch.settle(this);
            }).catch(error => console.error('Could not show the hole', error));
        } else {
            Course.generateNewHole(hole.seed);
            this.builtHole = hole;
        }
        Camera.setHolePosition(hole.holePosition);
        Camera.setOverviewMode();
        this.appliedCamera = null;
        this.followingId = null;
        this.showingResult = false;
        this.effects.clear();
        for (const mesh of this.balls.values()) this.removeBall(mesh);
        this.balls.clear();
        if (this.builtHole) this.lookSwitch.settle(this);
    }

    ballMesh(playerId) {
        let mesh = this.balls.get(playerId);
        if (!mesh) {
            mesh = createBallMesh(new THREE.Color(this.model.colorOf(playerId)));
            this.scene.add(mesh);
            this.balls.set(playerId, mesh);
        }
        return mesh;
    }

    removeBall(mesh) {
        this.scene.remove(mesh);
        mesh.geometry.dispose();
        mesh.material.dispose();
    }

    render() {
        this.frame = requestAnimationFrame(() => this.render());
        const now = performance.now();
        const positions = this.model.positions(now);

        for (const [playerId, position] of positions) {
            const mesh = this.ballMesh(playerId);
            mesh.position.set(position.x, position.y, position.z);
            if (this.builtHole) this.effects.follow(playerId, mesh, this.camera.position);
        }
        this.effects.tick(now);
        this.updateCamera(positions, now);
        this.updateAim(positions);

        const focus = positions.get(this.followingId) ?? positions.get(this.model.update?.turnPlayerId) ?? { x: 0, y: 0, z: 0 };
        followShadowLight(this.shadowLight, focus);
        Course.setClearing(focus, positions);
        Course.tick(this.camera.position, focus);
        this.windDial.face(this.camera);
        this.resolution.tick(now);
        this.lookSwitch.tick(now);
        this.flyover.render(now, () => {
            if (this.flyover.progress) Course.seeFrom(this.camera.position, focus);
            this.look.render(this.scene, this.camera);
        });
    }

    setLook(held) {
        const { update, hole } = this.model;
        const from = held && this.builtHole && this.model.positions(performance.now()).get(update?.turnPlayerId);
        if (from) this.flyover.start({ from, pin: hole.holePosition, isPutt: update.swingKind === 'putt' });
        else this.flyover.stop();
    }

    updateAim(positions) {
        const current = this.model.currentAim();
        const position = current && positions.get(current.playerId);
        this.aimArrow.visible = Boolean(position && this.builtHole);
        if (this.aimArrow.visible) {
            pointAimArrow(this.aimArrow, position, this.directionFrom(position) + current.aim);
        }
    }

    directionFrom(position) {
        return directionToward(position, Course.getAimPoint(position, this.model.hole.holePosition));
    }

    updateCamera(positions, now) {
        const { hole } = this.model;
        if (!hole || !this.builtHole) return;

        const hint = this.model.dueCamera(now);
        if (hint && hint !== this.appliedCamera) {
            const position = positions.get(hint.playerId);
            if (position) {
                this.appliedCamera = hint;
                this.followingId = hint.playerId;
                this.showingResult = false;
                const direction = this.directionFrom(position);
                if (hint.mode === 'flight') Camera.setFollowMode(position, direction);
                else Camera.setShotSetupMode(position, direction, hint.mode === 'putting' ? 'putter' : 'driver', hole.holePosition);
            }
        }

        const followed = positions.get(this.followingId);
        if (!followed || this.appliedCamera?.mode !== 'flight' || this.showingResult) return;
        if (followed.rest) {
            this.showingResult = true;
            Camera.setResultMode(followed, hole.holePosition);
        } else {
            Camera.updateCamera(followed);
        }
    }

    resize() {
        const width = Math.max(1, this.container.clientWidth);
        const height = Math.max(1, this.container.clientHeight);
        this.camera.aspect = width / height;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(width, height);
    }

    /**
     * Stops rendering (for example while the player swings with motion); messages still arrive
     */
    pause() {
        this.paused = true;
        if (this.frame !== null) cancelAnimationFrame(this.frame);
        this.frame = null;
    }

    resume() {
        this.paused = false;
        if (this.frame === null) this.render();
    }

    destroy() {
        this.destroyed = true;
        this.pause();
        if (this.resizeObserver) this.resizeObserver.disconnect();
        else window.removeEventListener('resize', this.resize);
        for (const mesh of this.balls.values()) this.removeBall(mesh);
        this.balls.clear();
        this.effects.clear();
        this.flyover.cut();
        Course.clearCourse();
        this.look.dispose();
        this.lookSwitch.remove();
        this.renderer.dispose();
        this.renderer.domElement.remove();
        this.overlay?.remove();
        this.windDial.element.remove();
    }
}
