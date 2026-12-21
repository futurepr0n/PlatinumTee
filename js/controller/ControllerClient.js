import { MSG, PROTOCOL_VERSION, encode, decode } from '../net/protocol.js';

const SESSION_KEY = 'platinumtee:session';
export const SHOT_ACK_TIMEOUT_MS = 2000;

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
        createId = randomId
    }) {
        this.storage = storage;
        this.onChange = onChange;
        this.setTimer = setTimer;
        this.clearTimer = clearTimer;
        this.createId = createId;
        this.ackTimer = null;
        this.socket = null;
        this.state = { status: 'connecting', playerId: null, name: null, code: null, update: null, shot: null, error: null };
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
            return saved?.code && saved?.token ? saved : null;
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
        if (saved) this.socket.send(encode(MSG.PLAYER_REJOIN, { code: saved.code, token: saved.token, version: PROTOCOL_VERSION }));
        else this.set({ status: 'joining' });
    }

    handleDisconnect() {
        this.clearAckTimer();
        if (this.state.status === 'closed' || this.state.status === 'outdated') return;
        this.set({ status: 'reconnecting', update: null });
    }

    join(code, name) {
        this.socket.send(encode(MSG.PLAYER_JOIN, { code, name, version: PROTOCOL_VERSION }));
    }

    handleMessage(raw) {
        const message = decode(raw);
        if (!message) return;
        const { payload } = message;

        if (message.type === MSG.PLAYER_WELCOME) {
            this.writeSession({ code: payload.code, token: payload.token });
            this.set({ status: 'joined', playerId: payload.playerId, name: payload.name, code: payload.code, error: null });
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
        } else if (message.type === MSG.ERROR && this.state.status !== 'joined') {
            this.writeSession(null);
            this.set({ status: 'joining', error: payload.code ?? 'UNKNOWN' });
        }
    }

    handleUpdate(update) {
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
            && update?.phase === 'aiming'
            && update.turnPlayerId === playerId
            && !this.hasLiveShot();
    }

    sendShot(intent, mode) {
        if (!intent || typeof intent !== 'object' || !this.isMyTurn()) return false;

        const shot = { turnId: this.state.update.turnId, shotId: this.createId(), status: 'pending', reason: null };
        this.clearAckTimer();
        this.socket.send(encode(MSG.PLAYER_SHOT, { turnId: shot.turnId, shotId: shot.shotId, mode, intent }));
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
