// WatchMap.js - Top-down 2D fallback when WebGL is unavailable; same seed layout and samples
import { generateHoleLayout } from '../course.js';
import { fairwayRing } from '../courses/generatedHole.js';
import { loadHoleWhile } from '../courses/courseStore.js';
import { renderOverlay } from './overlay.js';

const VIEW_HALF_WIDTH = 50;
const MARGIN_UNITS = 25;
const AIM_LINE_UNITS = 30;
const COLORS = {
    rough: '#2f7d32',
    fairway: '#4caf50',
    hill: 'rgba(255, 255, 255, 0.08)',
    tree: '#14532d',
    bunker: '#f5deb3',
    green: '#2e7d32',
    water: '#2b6a8a',
    cup: '#000000',
    tee: '#e5e7eb',
    aim: '#ff0000'
};

export class WatchMap {
    /**
     * @param {Object} options
     * @param {HTMLElement} options.container - Element to fill
     * @param {WatchModel} options.model - Shared watch state
     */
    constructor({ container, model }) {
        this.container = container;
        this.model = model;
        this.frame = null;
        this.layout = null;
        this.overlay = null;
        this.canvas = document.createElement('canvas');
        this.canvas.className = 'watch-canvas';
        this.context = this.canvas.getContext('2d');
        container.appendChild(this.canvas);

        if (model.hole) this.changed('hole');
        this.changed('update');
        this.resume();
    }

    changed(kind) {
        if (kind === 'hole') this.loadLayout();
        if (kind === 'hole' || kind === 'update') this.overlay = renderOverlay(this.container, this.overlay, this.model);
    }

    loadLayout() {
        const { hole } = this.model;
        this.layout = null;
        this.real = null;
        if (!hole.course) {
            this.layout = generateHoleLayout(hole.seed);
            return;
        }
        const isWanted = () => !this.destroyed && this.model.hole.course === hole.course && this.model.hole.hole === hole.hole;
        loadHoleWhile(isWanted, hole.course, hole.hole).then(real => {
            if (real) this.real = real;
        });
    }

    /**
     * Maps course x/z to canvas pixels with the tee at the bottom and the hole at the top
     */
    projection(width, height) {
        const holeZ = this.model.hole?.holePosition.z ?? -100;
        const spanZ = -holeZ + MARGIN_UNITS * 2;
        const scale = Math.min(height / spanZ, width / (VIEW_HALF_WIDTH * 2));
        return {
            scale,
            x: x => width / 2 + x * scale,
            y: z => height - (MARGIN_UNITS - z) * scale
        };
    }

    render() {
        this.frame = requestAnimationFrame(() => this.render());
        const ratio = Math.min(globalThis.devicePixelRatio || 1, 2);
        const width = Math.max(1, this.container.clientWidth);
        const height = Math.max(1, this.container.clientHeight);
        if (this.canvas.width !== Math.round(width * ratio) || this.canvas.height !== Math.round(height * ratio)) {
            this.canvas.width = Math.round(width * ratio);
            this.canvas.height = Math.round(height * ratio);
        }

        const ctx = this.context;
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        ctx.fillStyle = COLORS.rough;
        ctx.fillRect(0, 0, width, height);
        if (!this.layout && !this.real) return;

        const map = this.projection(width, height);
        const circle = (x, z, radius, color) => {
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(map.x(x), map.y(z), Math.max(1.5, radius * map.scale), 0, Math.PI * 2);
            ctx.fill();
        };

        const area = (rings, color) => {
            ctx.fillStyle = color;
            ctx.beginPath();
            for (const ring of rings) {
                for (let i = 0; i < ring.length; i += 2) ctx[i ? 'lineTo' : 'moveTo'](map.x(ring[i]), map.y(ring[i + 1]));
                ctx.closePath();
            }
            ctx.fill('evenodd');
        };
        const cup = this.real?.pin ?? this.layout.holePosition;
        if (this.real) {
            for (const kind of ['water', 'fairway', 'bunker', 'green']) this.real.areas[kind].forEach(rings => area(rings, COLORS[kind]));
            for (let i = 0; i < this.real.trees.length; i += 3) circle(this.real.trees[i], this.real.trees[i + 1], 2, COLORS.tree);
        } else {
            area([fairwayRing(cup, this.model.hole.seed)], COLORS.fairway);
            this.layout.hills.forEach(hill => circle(hill.position.x, hill.position.z, hill.radius * 0.6, COLORS.hill));
            this.layout.bunkers.forEach(bunker => circle(bunker.x, bunker.z, bunker.size, COLORS.bunker));
            circle(cup.x, cup.z, 14, COLORS.green);
            this.layout.trees.forEach(tree => circle(tree.x, tree.z, 1.5, COLORS.tree));
        }
        circle(cup.x, cup.z, 0.6, COLORS.cup);
        circle(0, 0, 1.2, COLORS.tee);

        const positions = this.model.positions(performance.now());
        const aim = this.model.currentAim();
        const from = aim && positions.get(aim.playerId);
        if (from) {
            const holePosition = this.real ? this.real.aimPointFrom(from) : this.model.hole.holePosition;
            const angle = Math.atan2(holePosition.x - from.x, from.z - holePosition.z) + aim.aim * Math.PI / 180;
            ctx.strokeStyle = COLORS.aim;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(map.x(from.x), map.y(from.z));
            ctx.lineTo(map.x(from.x + Math.sin(angle) * AIM_LINE_UNITS), map.y(from.z - Math.cos(angle) * AIM_LINE_UNITS));
            ctx.stroke();
        }

        for (const [playerId, position] of positions) {
            if (position.holed) continue;
            circle(position.x, position.z, 0.9, this.model.colorOf(playerId));
            ctx.strokeStyle = '#000000';
            ctx.lineWidth = 1;
            ctx.stroke();
        }
    }

    pause() {
        if (this.frame !== null) cancelAnimationFrame(this.frame);
        this.frame = null;
    }

    resume() {
        if (this.frame === null) this.render();
    }

    destroy() {
        this.destroyed = true;
        this.pause();
        this.canvas.remove();
        this.overlay?.remove();
    }
}
