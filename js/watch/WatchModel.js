// WatchModel.js - What a watcher knows about the host's round: hole, balls, camera hint, standings
import { MSG } from '../net/protocol.js';
import { validateHole, validateBall, validateCamera, validateAim } from '../net/watchMessages.js';
import { SampleBuffer } from './sampleBuffer.js';

export const PLAYER_COLORS = Object.freeze(['#ffffff', '#facc15', '#38bdf8', '#f472b6', '#a3e635', '#fb923c', '#c084fc', '#f87171']);

export class WatchModel {
    constructor({ delayMs = 100 } = {}) {
        this.delayMs = delayMs;
        this.hole = null;
        this.update = null;
        this.room = null;
        this.camera = null;
        this.aim = null;
        this.buffers = new Map();
        this.colors = new Map();
    }

    buffer(playerId) {
        if (!this.buffers.has(playerId)) {
            this.buffers.set(playerId, new SampleBuffer({ delayMs: this.delayMs }));
            if (!this.colors.has(playerId)) this.colors.set(playerId, PLAYER_COLORS[this.colors.size % PLAYER_COLORS.length]);
        }
        return this.buffers.get(playerId);
    }

    colorOf(playerId) {
        return this.colors.get(playerId) ?? PLAYER_COLORS[0];
    }

    /**
     * @param {string} type - Message type
     * @param {Object} payload - Message payload as received
     * @param {number} nowMs - Local clock
     * @returns {string|null} What changed: 'hole', 'ball', 'camera', 'aim', 'update', or null when ignored
     */
    handle(type, payload, nowMs) {
        if (type === MSG.GAME_HOLE) return this.handleHole(validateHole(payload));
        if (type === MSG.GAME_BALL) {
            const sample = validateBall(payload);
            return sample && this.buffer(sample.playerId).push(sample, nowMs) ? 'ball' : null;
        }
        if (type === MSG.GAME_CAMERA) {
            const camera = validateCamera(payload);
            if (!camera) return null;
            this.camera = { ...camera, receivedAt: nowMs, dueAt: nowMs + this.delayMs };
            return 'camera';
        }
        if (type === MSG.GAME_AIM) {
            const aim = validateAim(payload);
            if (!aim) return null;
            this.aim = aim;
            return 'aim';
        }
        if (type === MSG.GAME_UPDATE && payload && typeof payload === 'object') {
            this.update = payload;
            return 'update';
        }
        if (type === MSG.ROOM_STATE && payload && typeof payload === 'object') {
            this.room = payload;
            return 'update';
        }
        return null;
    }

    handleHole(hole) {
        if (!hole) return null;
        const isNew = !this.hole || this.hole.seed !== hole.seed || this.hole.course !== hole.course || this.hole.hole !== hole.hole;
        if (isNew) {
            this.buffers.clear();
            this.camera = null;
        }
        this.hole = hole;
        for (const ball of hole.balls) {
            if (isNew || !this.buffers.has(ball.playerId)) this.buffer(ball.playerId).place(ball, ball.holed === true);
        }
        return isNew ? 'hole' : null;
    }

    /**
     * @param {number} nowMs - Local clock
     * @returns {Map} playerId -> {x, y, z, rest, holed}
     */
    positions(nowMs) {
        const positions = new Map();
        for (const [playerId, buffer] of this.buffers) {
            const position = buffer.positionAt(nowMs);
            if (position) positions.set(playerId, position);
        }
        return positions;
    }

    /**
     * @returns {Object|null} {playerId, aim} for whoever is aiming now, aim in degrees right of the hole
     */
    currentAim() {
        const { phase, turnId, turnPlayerId } = this.update ?? {};
        if (phase !== 'aiming' || !turnPlayerId) return null;
        return { playerId: turnPlayerId, aim: this.aim && this.aim.turnId === turnId ? this.aim.aim : 0 };
    }

    /**
     * Camera hint once it is due, so cuts line up with the delayed ball playback
     */
    dueCamera(nowMs) {
        return this.camera && nowMs >= this.camera.dueAt ? this.camera : null;
    }
}
