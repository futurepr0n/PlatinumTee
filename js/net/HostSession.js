import { MSG, PROTOCOL_VERSION, encode, decode } from './protocol.js';
import { TurnManager } from './TurnManager.js';
import { createAutoAdvance } from '../autoAdvance.js';
import { validateShotRequest, isValidId } from './shotRequest.js';
import { clubKind } from './clubKind.js';
import { normalizeShotIntent } from '../shotControls/ShotIntent.js';
import { CONTROL_MODES } from '../shotControls/controlModes.js';
import { YARDS_TO_UNITS } from '../physics.js';
import { getAllClubs } from '../clubs.js';
import { validateNext } from '../courses/roundOptions.js';
import { validateHole, validateAim } from './watchMessages.js';

const TEE_POSITION = Object.freeze({ x: 0, y: 0.1, z: 0 });
const FLIGHT_SAMPLE_INTERVAL_MS = 1000 / 15;
const SAMPLE_JITTER_MS = 1;

export class HostSession {
    constructor({
        socket,
        game,
        bus,
        requestNewHole,
        onNext = () => {},
        onChange = () => {},
        turns = new TurnManager(),
        setTimer,
        clearTimer,
        now = () => globalThis.performance?.now() ?? Date.now()
    }) {
        this.socket = socket;
        this.game = game;
        this.requestNewHole = requestNewHole;
        this.onNext = onNext; // The captain chose what follows the round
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
        this.now = now;
        this.ballSeq = 0;
        this.lastSampleAt = null;
        this.autoAdvance = createAutoAdvance({
            onAdvance: () => this.nextHole(),
            ...(setTimer ? { setTimer } : {}),
            ...(clearTimer ? { clearTimer } : {})
        });

        this.bus = bus;
        bus.on('holeDataUpdated', ({ holeData }) => { this.holeInfo = holeData; });
        this.wind = null;
        bus.on('windDataUpdated', ({ windData }) => { this.wind = windData; });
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
            this.sendHole();
        }
        if (message.type === MSG.ROOM_STATE) {
            this.captainName = typeof payload.captainName === 'string' ? payload.captainName : null;
            this.spectators = Number.isInteger(payload.spectators) ? payload.spectators : 0;
        }
        if (message.type === MSG.ROOM_START) this.answerStart();
        if (message.type === MSG.ROOM_NEXT) {
            const next = this.phase === 'round-complete' && validateNext(payload);
            if (next) this.onNext(next);
            return;
        }
        if (message.type === MSG.ROOM_PLAYERS) this.handleRoster(message.payload.players);
        if (message.type === MSG.PLAYER_AIM) {
            this.handleAim(payload);
            return;
        }
        if (message.type === MSG.PLAYER_LOOK) {
            this.handleLook(payload);
            return;
        }
        if (message.type === MSG.PLAYER_FLAG) this.handleFlag(payload);
        if (message.type === MSG.PLAYER_CLUB) this.handleClub(payload);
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

    /**
     * The server holds the room in its lobby until the host says whether the round really began
     */
    answerStart() {
        let started = false;
        try {
            started = this.startRound();
        } catch (error) {
            console.error('Failed to start the round', error);
        }
        this.socket.send(encode(started ? MSG.ROOM_STARTED : MSG.ROOM_START_FAILED));
    }

    startRound() {
        if (this.phase !== 'lobby' || !this.turns.hasActivePlayers() || !this.holeInfo) return false;

        this.game.setControlMode(CONTROL_MODES.REMOTE);
        return this.startHole();
    }

    startHole() {
        if (!this.holeInfo) return false;
        const { currentHole, par, position } = this.holeInfo;
        this.turns.startHole({ hole: currentHole, par, position, tee: TEE_POSITION });
        this.sendHole();
        this.beginTurn();
        return true;
    }

    beginTurn() {
        this.bus.emit('lookRequested', { held: false });
        const player = this.turns.advance();
        if (!player) {
            if (this.turns.isHoleComplete()) this.finishHole();
            else this.setPhase('waiting');
            return;
        }

        this.game.loadBallSnapshot({ ...player.ball, strokes: player.strokes });
        this.turnId = `t${++this.turnCounter}`;
        this.setPhase('aiming');
        this.sendCamera(this.game.getCurrentClub() === 'putter' ? 'putting' : 'tee', player.id);
    }

    /** The shooter holds or lets go of the fly button */
    handleLook({ playerId, turnId, held }) {
        if (this.phase !== 'aiming' || playerId !== this.turns.currentId || turnId !== this.turnId) return;
        this.bus.emit('lookRequested', { held: held === true });
    }

    /** The shooter, on the green, wants the flag in or out */
    handleFlag({ playerId, turnId, isIn }) {
        if (this.phase !== 'aiming' || playerId !== this.turns.currentId || turnId !== this.turnId) return;
        if (this.game.setFlagIn(isIn === true)) this.broadcast();
    }

    /**
     * The shooter picked another club; the update tells every screen the club and its swing kind
     */
    handleClub({ playerId, turnId, club }) {
        if (this.phase !== 'aiming' || playerId !== this.turns.currentId || turnId !== this.turnId) return;
        if (!Object.hasOwn(getAllClubs(), club) || club === this.game.getCurrentClub()) return;

        this.bus.emit('lookRequested', { held: false });
        this.game.setCurrentClub(club);
        this.broadcast();
        this.sendCamera(club === 'putter' ? 'putting' : 'tee', playerId);
    }

    /**
     * Shows the shooter's aim on the host and passes it to watchers. It is only a preview:
     * the shot carries its own direction.
     */
    handleAim(payload) {
        const aim = validateAim(payload);
        if (!aim || this.phase !== 'aiming') return;
        if (aim.playerId !== this.turns.currentId || aim.turnId !== this.turnId) return;

        this.game.setDirection(aim.aim);
        this.socket.send(encode(MSG.GAME_AIM, aim));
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

        // The intent already includes the previewed aim, and the game adds its own direction to it
        this.game.setDirection(0);
        const fired = this.game.takeShotFromIntent({
            ...normalizeShotIntent(validation.request.intent),
            source: CONTROL_MODES.REMOTE
        });
        if (!fired) return reject('NOT_READY');

        this.sendShotResult(playerId, payload.turnId, payload.shotId, 'accepted');
        this.lastSampleAt = null;
        this.setPhase('in-flight');
        this.sendCamera('flight', playerId);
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
        if (this.turns.currentId) this.sendBall(snapshot, this.now(), { rest: true, ...(snapshot.holed ? { holed: true } : {}) });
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

    /**
     * Called from the host's animation loop while the ball flies; sends about 15 samples a second
     * @param {Object} position - Ball position {x, y, z}
     * @param {number} now - Animation clock in ms
     */
    sampleFlight(position, now) {
        if (this.phase !== 'in-flight' || !this.turns.currentId) return;
        if (this.lastSampleAt !== null && now - this.lastSampleAt < FLIGHT_SAMPLE_INTERVAL_MS - SAMPLE_JITTER_MS) return;

        this.lastSampleAt = now;
        this.sendBall(position, now);
    }

    sendBall(position, now, flags = {}) {
        this.socket.send(encode(MSG.GAME_BALL, {
            seq: ++this.ballSeq,
            t: Math.round(now),
            playerId: this.turns.currentId,
            x: position.x,
            y: position.y,
            z: position.z,
            ...flags
        }));
    }

    sendCamera(mode, playerId) {
        this.socket.send(encode(MSG.GAME_CAMERA, { mode, playerId }));
    }

    /**
     * Tells watchers which hole to build from its seed and where every ball lies
     */
    sendHole() {
        const info = this.holeInfo;
        if (!info) return;

        const hole = validateHole({
            seed: info.seed,
            course: info.course,
            hole: info.currentHole,
            par: info.par,
            yards: info.distance,
            tee: TEE_POSITION,
            holePosition: info.position,
            sky: info.sky,
            wind: this.wind,
            balls: this.turns.players.filter(player => player.ball).map(player => ({
                playerId: player.id,
                x: player.ball.x,
                y: player.ball.y,
                z: player.ball.z,
                ...(player.holed ? { holed: true } : {})
            }))
        });
        if (hole) this.socket.send(encode(MSG.GAME_HOLE, hole));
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

    /** Carries on after a finished round that the game has just made longer */
    keepPlaying() {
        if (this.phase !== 'round-complete' || !this.game.nextHole()) return false;
        this.requestNewHole();
        return this.startHole();
    }

    /** Back to the lobby for a round the game has just set up; the same players stay, and others may join */
    reopen() {
        if (this.phase !== 'round-complete') return false;
        this.turns.reset();
        this.socket.send(encode(MSG.ROOM_REOPENED));
        this.sendHole();
        this.setPhase('lobby');
        return true;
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
            flag: this.game.getFlag?.() ?? null,
            round: this.round(),
            standings: this.turns.standings()
        }));
        this.onChange(this.view());
    }

    /** The holes on the scorecard; generated holes have no printed pars, so those known so far go along */
    round() {
        const { first, count } = this.game.getRound?.() ?? {};
        if (!count) return null;
        const pars = this.turns.played.map(({ par }) => par);
        const at = (this.holeInfo?.currentHole ?? 0) - first;
        if (at === pars.length) pars.push(this.holeInfo.par);
        return { first, count, pars };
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
            round: this.round(),
            players: this.turns.standings(),
            currentId: this.turns.currentId
        };
    }
}
