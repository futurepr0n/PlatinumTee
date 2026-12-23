import { MSG, PROTOCOL_VERSION, INPUT_MODE_IDS, encode, decode } from '../net/protocol.js';

const SESSION_KEY = 'platinumtee:session';
export const SHOT_ACK_TIMEOUT_MS = 2000;
const CLUB_SETTLE_MS = 150;
const JOINED_NOTICES = new Set(['START_FAILED', 'START_PENDING', 'NO_PLAYERS', 'ALREADY_STARTED', 'NOT_CAPTAIN']);

function randomId() {
    const bytes = new Uint8Array(12);
    globalThis.crypto.getRandomValues(bytes);
    return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export class ControllerClient {
    constructor({
        storage,
        onChange = () => {},
        setTimer = (fn, ms) => setTimeout(fn, ms),
        clearTimer = id => clearTimeout(id),
        createId = randomId,
        mode = 'trackball'
    }) {
        this.storage = storage;
        this.onChange = onChange;
        this.setTimer = setTimer;
        this.clearTimer = clearTimer;
        this.createId = createId;
        this.mode = INPUT_MODE_IDS.includes(mode) ? mode : 'trackball';
        this.ackTimer = null;
        this.clubTimer = null;
        this.sentClub = null; // Asked for but not yet confirmed by the host
        this.socket = null;
        this.state = {
            status: 'connecting',
            role: null,
            playerId: null,
            name: null,
            code: null,
            room: null,
            update: null,
            club: null,
            shot: null,
            spectatorReason: null,
            error: null,
            notice: null,
            signatures: {} // Player id to a packed signature
        };
    }

    clearAckTimer() {
        if (this.ackTimer === null) return;
        this.clearTimer(this.ackTimer);
        this.ackTimer = null;
    }

    attach(socket) {
        this.socket = socket;
    }

    set(patch) {
        this.state = { ...this.state, ...patch };
        this.onChange(this.state);
    }

    readSession() {
        try {
            const saved = JSON.parse(this.storage?.getItem(SESSION_KEY) ?? 'null');
            return saved?.code && (saved.token || saved.spectator === true) ? saved : null;
        } catch {
            return null;
        }
    }

    writeSession(session) {
        try {
            if (session) this.storage?.setItem(SESSION_KEY, JSON.stringify(session));
            else this.storage?.removeItem(SESSION_KEY);
        } catch {
            return;
        }
    }

    handleOpen() {
        const saved = this.readSession();
        if (saved?.token) this.socket.send(encode(MSG.PLAYER_REJOIN, { code: saved.code, token: saved.token, version: PROTOCOL_VERSION }));
        else if (saved) this.watch(saved.code);
        else this.set({ status: 'joining' });
    }

    handleDisconnect() {
        this.clearAckTimer();
        if (this.state.status === 'closed' || this.state.status === 'outdated') return;
        this.set({ status: 'reconnecting', update: null });
    }

    join(code, name, signature = null) {
        this.socket.send(encode(MSG.PLAYER_JOIN, { code, name, version: PROTOCOL_VERSION, ...(signature ? { signature } : {}) }));
    }

    watch(code) {
        this.socket.send(encode(MSG.SPECTATOR_JOIN, { code, version: PROTOCOL_VERSION }));
    }

    setMode(mode) {
        if (!INPUT_MODE_IDS.includes(mode)) return false;
        this.mode = mode;
        return this.sendMode();
    }

    sendMode() {
        if (this.state.status !== 'joined' || this.state.role !== 'player') return false;
        this.socket.send(encode(MSG.PLAYER_MODE, { mode: this.mode }));
        return true;
    }

    isCaptain() {
        const { role, room, playerId } = this.state;
        return role === 'player' && Boolean(playerId) && room?.captainId === playerId;
    }

    startRound() {
        if (!this.isCaptain() || this.state.room.phase !== 'lobby') return false;
        this.set({ notice: null });
        this.socket.send(encode(MSG.ROOM_START));
        return true;
    }

    /** A watcher may take a seat while the room waits in its lobby */
    canTakeSeat() {
        const { status, role, room } = this.state;
        return status === 'joined' && role === 'spectator' && room?.phase === 'lobby';
    }

    /** After a round, the captain picks what comes next; see validateNext */
    chooseNext(choice) {
        if (!this.isCaptain() || this.state.update?.phase !== 'round-complete') return false;
        this.socket.send(encode(MSG.ROOM_NEXT, choice));
        return true;
    }

    handleMessage(raw) {
        const message = decode(raw);
        if (!message) return;
        const { payload } = message;

        if (message.type === MSG.PLAYER_WELCOME) {
            this.writeSession({ code: payload.code, token: payload.token });
            this.set({ status: 'joined', role: 'player', playerId: payload.playerId, name: payload.name, code: payload.code, spectatorReason: null, error: null });
            this.sendMode();
        } else if (message.type === MSG.SPECTATOR_WELCOME) {
            this.writeSession({ code: payload.code, spectator: true });
            this.set({
                status: 'joined',
                role: 'spectator',
                playerId: null,
                code: payload.code,
                spectatorReason: typeof payload.reason === 'string' ? payload.reason : null,
                error: null
            });
        } else if (message.type === MSG.ROOM_STATE) {
            this.set({ room: payload, notice: payload.phase === 'lobby' ? this.state.notice : null });
        } else if (message.type === MSG.PLAYER_SIGNATURE) {
            this.set({ signatures: { ...this.state.signatures, [payload.playerId]: payload.signature } });
        } else if (message.type === MSG.GAME_UPDATE) {
            this.handleUpdate(payload);
        } else if (message.type === MSG.SHOT_RESULT) {
            this.handleShotResult(payload);
        } else if (message.type === MSG.ROOM_CLOSED) {
            this.clearAckTimer();
            this.writeSession(null);
            this.set({ status: 'closed', update: null, shot: null });
        } else if (message.type === MSG.ERROR && payload.code === 'VERSION_MISMATCH') {
            this.clearAckTimer();
            this.set({ status: 'outdated', update: null, shot: null });
        } else if (message.type === MSG.ERROR && this.state.status === 'joined') {
            if (JOINED_NOTICES.has(payload.code)) this.set({ notice: payload.code });
            else if (this.state.role === 'spectator') this.set({ error: payload.code ?? 'UNKNOWN' }); // No seat after all
        } else if (message.type === MSG.ERROR) {
            this.writeSession(null);
            this.set({ status: 'joining', error: payload.code ?? 'UNKNOWN' });
        }
    }

    handleUpdate(update) {
        if (update.phase !== 'aiming' || update.turnId !== this.state.update?.turnId) {
            this.clearClubTimer();
            this.sentClub = null;
            this.state.club = null;
        } else if (this.sentClub && update.club === this.sentClub) {
            this.sentClub = null;
            if (this.state.club === update.club) {
                this.clearClubTimer();
                this.state.club = null;
            }
        }
        const { shot } = this.state;
        if (shot && update.turnId !== shot.turnId) {
            this.clearAckTimer();
            this.set({ update, shot: null });
            return;
        }
        this.set({ update });
    }

    handleShotResult(result) {
        const { shot } = this.state;
        if (!shot || result.shotId !== shot.shotId) return;
        if (result.status !== 'accepted' && result.status !== 'rejected') return;

        this.clearAckTimer();
        this.set({ shot: { ...shot, status: result.status, reason: typeof result.reason === 'string' ? result.reason : null } });
    }

    hasLiveShot() {
        const { shot, update } = this.state;
        return Boolean(shot && shot.turnId === update?.turnId && shot.status !== 'rejected');
    }

    isMyTurn() {
        const { update, playerId } = this.state;
        return this.state.status === 'joined'
            && this.state.role === 'player'
            && update?.phase === 'aiming'
            && update.turnPlayerId === playerId
            && !this.hasLiveShot();
    }

    // Quick taps settle on one club before it is sent; `club` stays pending until the host confirms it.
    chooseClub(club) {
        if (typeof club !== 'string' || !this.isMyTurn()) return false;
        this.clearClubTimer();
        this.clubTimer = this.setTimer(() => this.flushClub(), CLUB_SETTLE_MS);
        this.set({ club });
        return true;
    }

    flushClub() {
        this.clearClubTimer();
        const { club, update } = this.state;
        if (!club) return;
        if (!this.isMyTurn() || (!this.sentClub && club === update.club)) {
            this.dropClub();
            return;
        }
        if (club !== this.sentClub) {
            this.sentClub = club;
            this.socket.send(encode(MSG.PLAYER_CLUB, { turnId: update.turnId, club }));
        }
        this.clubTimer = this.setTimer(() => this.dropClub(), SHOT_ACK_TIMEOUT_MS);
    }

    dropClub() {
        this.clearClubTimer();
        this.sentClub = null;
        this.set({ club: null });
    }

    clearClubTimer() {
        if (this.clubTimer !== null) this.clearTimer(this.clubTimer);
        this.clubTimer = null;
    }

    // Shows the current aim on the host and to watchers; the shot itself carries its own direction.
    sendAim(aim) {
        if (!Number.isFinite(aim) || !this.isMyTurn()) return false;
        this.socket.send(encode(MSG.PLAYER_AIM, { turnId: this.state.update.turnId, aim }));
        return true;
    }

    sendFlag(isIn) {
        const { update } = this.state;
        if (!this.isMyTurn() || !update.flag?.canChoose) return false;
        this.socket.send(encode(MSG.PLAYER_FLAG, { turnId: update.turnId, isIn }));
        return true;
    }

    /** The fly button; letting go counts even when the turn has just ended */
    sendLook(held) {
        const turnId = this.state.update?.turnId;
        if (!turnId || (held && !this.isMyTurn())) return false;
        this.socket.send(encode(MSG.PLAYER_LOOK, { turnId, held }));
        return true;
    }

    /** Records a whole swing in the server's log; payloads come from swingTrace.js */
    sendTrace(payloads) {
        if (this.state.status !== 'joined' || this.state.role !== 'player') return;
        for (const payload of payloads) this.socket.send(encode(MSG.SWING_TRACE, payload));
    }

    sendShot(intent, mode, swing) {
        if (!intent || typeof intent !== 'object' || !this.isMyTurn()) return false;

        this.flushClub();
        const shot = { turnId: this.state.update.turnId, shotId: this.createId(), status: 'pending', reason: null };
        this.clearAckTimer();
        this.socket.send(encode(MSG.PLAYER_SHOT, { turnId: shot.turnId, shotId: shot.shotId, mode, intent, swing }));
        this.set({ shot });
        this.ackTimer = this.setTimer(() => {
            this.ackTimer = null;
            if (this.state.shot?.shotId === shot.shotId && this.state.shot.status === 'pending') {
                this.socket.send(encode(MSG.STATE_REQUEST));
            }
        }, SHOT_ACK_TIMEOUT_MS);
        return true;
    }
}
