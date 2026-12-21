import { MSG, PROTOCOL_VERSION, encode, decode } from './protocol.js';
import { TurnManager } from './TurnManager.js';
import { createAutoAdvance } from '../autoAdvance.js';
import { validateShotRequest, isValidId } from './shotRequest.js';
import { clubKind } from './clubKind.js';
import { normalizeShotIntent } from '../shotControls/ShotIntent.js';
import { CONTROL_MODES } from '../shotControls/controlModes.js';
import { YARDS_TO_UNITS } from '../physics.js';

const TEE_POSITION = Object.freeze({ x: 0, y: 0.1, z: 0 });

export class HostSession {
    constructor({ socket, game, bus, requestNewHole, onChange = () => {}, turns = new TurnManager(), setTimer, clearTimer }) {
        this.socket = socket;
        this.game = game;
        this.requestNewHole = requestNewHole;
        this.onChange = onChange;
        this.turns = turns;
        this.code = null;
        this.joinHosts = [];
        this.publicOrigin = null;
        this.lanOnly = false;
        this.captainName = null;
        this.spectators = 0;
        this.phase = 'lobby';
        this.holeInfo = null;
        this.turnId = null;
        this.turnCounter = 0;
        this.lastResults = new Map();
        this.autoAdvance = createAutoAdvance({
            onAdvance: () => this.nextHole(),
            ...(setTimer ? { setTimer } : {}),
            ...(clearTimer ? { clearTimer } : {})
        });

        bus.on('holeDataUpdated', ({ holeData }) => { this.holeInfo = holeData; });
        bus.on('shotComplete', () => this.handleShotFinished());
        bus.on('holeComplete', () => this.handleShotFinished());
    }

    open() {
        this.socket.send(encode(MSG.HOST_CREATE, { version: PROTOCOL_VERSION }));
    }

    handleMessage(raw) {
        const message = decode(raw);
        if (!message) return;

        const { payload } = message;
        if (message.type === MSG.ROOM_CREATED) {
            this.code = payload.code;
            this.joinHosts = Array.isArray(payload.joinHosts) ? payload.joinHosts : [];
            this.publicOrigin = typeof payload.publicOrigin === 'string' && payload.publicOrigin.startsWith('https://') ? payload.publicOrigin : null;
            this.lanOnly = payload.lanOnly === true;
        }
        if (message.type === MSG.ROOM_STATE) {
            this.captainName = typeof payload.captainName === 'string' ? payload.captainName : null;
            this.spectators = Number.isInteger(payload.spectators) ? payload.spectators : 0;
        }
        if (message.type === MSG.ROOM_START) this.startRound();
        if (message.type === MSG.ROOM_PLAYERS) this.handleRoster(message.payload.players);
        if (message.type === MSG.PLAYER_SHOT) this.handleShot(message.payload.playerId, message.payload);
        this.onChange(this.view());
    }

    handleRoster(players) {
        this.turns.syncRoster(Array.isArray(players) ? players : []);

        const current = this.turns.current();
        const lostShooter = this.phase === 'aiming' && !current?.connected;
        if (lostShooter || this.phase === 'waiting') this.beginTurn();
        else this.broadcast();
    }

    requestStart() {
        this.socket.send(encode(MSG.ROOM_START));
    }

    startRound() {
        if (this.phase !== 'lobby' || !this.turns.hasActivePlayers()) return false;

        this.game.setControlMode(CONTROL_MODES.REMOTE);
        this.startHole();
        return true;
    }

    startHole() {
        const { currentHole, par, position } = this.holeInfo;
        this.turns.startHole({ hole: currentHole, par, position, tee: TEE_POSITION });
        this.beginTurn();
    }

    beginTurn() {
        const player = this.turns.advance();
        if (!player) {
            if (this.turns.isHoleComplete()) this.finishHole();
            else this.setPhase('waiting');
            return;
        }

        this.game.loadBallSnapshot({ ...player.ball, strokes: player.strokes });
        this.turnId = `t${++this.turnCounter}`;
        this.setPhase('aiming');
    }

    handleShot(playerId, payload) {
        if (typeof playerId !== 'string' || !isValidId(payload?.shotId)) return;

        const cached = this.lastResults.get(playerId);
        if (cached?.shotId === payload.shotId) {
            this.socket.send(encode(MSG.SHOT_RESULT, cached));
            return;
        }

        const reject = reason => this.sendShotResult(playerId, payload.turnId, payload.shotId, 'rejected', reason);
        const validation = validateShotRequest(payload);
        if (!validation.ok) return reject(validation.reason);
        if (playerId !== this.turns.currentId) return reject('NOT_YOUR_TURN');
        if (validation.request.turnId !== this.turnId) return reject('STALE_TURN');
        if (this.phase !== 'aiming') return reject('NOT_AIMING');

        const fired = this.game.takeShotFromIntent({
            ...normalizeShotIntent(validation.request.intent),
            source: CONTROL_MODES.REMOTE
        });
        if (!fired) return reject('NOT_READY');

        this.sendShotResult(playerId, payload.turnId, payload.shotId, 'accepted');
        this.setPhase('in-flight');
    }

    sendShotResult(playerId, turnId, shotId, status, reason) {
        const result = {
            playerId,
            turnId: isValidId(turnId) ? turnId : null,
            shotId,
            status,
            ...(reason ? { reason } : {})
        };
        this.lastResults.set(playerId, result);
        this.socket.send(encode(MSG.SHOT_RESULT, result));
    }

    yardsRemaining(player) {
        if (!player?.ball || !this.turns.hole) return null;
        return Math.round(this.turns.distanceToHole(player) / YARDS_TO_UNITS);
    }

    handleShotFinished() {
        if (this.phase !== 'in-flight') return;

        const snapshot = this.game.getBallSnapshot();
        this.turns.recordShot(this.turns.currentId, {
            ball: snapshot,
            strokes: snapshot.strokes,
            holed: snapshot.holed
        });
        this.phase = 'settling';
        queueMicrotask(() => {
            try {
                this.beginTurn();
            } catch (error) {
                console.error('Failed to begin next turn', error);
                this.setPhase('waiting');
            }
        });
    }

    finishHole() {
        this.turns.finishHole();
        this.setPhase('hole-complete');
        this.autoAdvance.schedule();
    }

    nextHole() {
        if (this.phase !== 'hole-complete') return;
        this.autoAdvance.cancel();

        if (!this.game.nextHole()) {
            this.setPhase('round-complete');
            return;
        }
        this.requestNewHole();
        this.startHole();
    }

    setPhase(phase) {
        this.phase = phase;
        if (phase !== 'aiming' && phase !== 'in-flight') this.turnId = null;
        this.broadcast();
    }

    broadcast() {
        const current = this.turns.current();
        const club = current ? this.game.getCurrentClub() : null;
        this.socket.send(encode(MSG.GAME_UPDATE, {
            phase: this.phase,
            hole: this.holeInfo?.currentHole ?? null,
            par: this.holeInfo?.par ?? null,
            turnId: this.turnId,
            turnPlayerId: current?.id ?? null,
            turnPlayerName: current?.name ?? null,
            club,
            swingKind: clubKind(club),
            yardsRemaining: this.yardsRemaining(current),
            standings: this.turns.standings()
        }));
        this.onChange(this.view());
    }

    view() {
        return {
            code: this.code,
            joinHosts: this.joinHosts,
            publicOrigin: this.publicOrigin,
            lanOnly: this.lanOnly,
            captainName: this.captainName,
            spectators: this.spectators,
            phase: this.phase,
            players: this.turns.standings(),
            currentId: this.turns.currentId
        };
    }
}
