import { randomUUID } from 'node:crypto';
import { unpackSignature } from '../js/net/signature.js';
import { INPUT_MODE_IDS, generateRoomCode, normalizeRoomCode, sanitizeName } from '../js/net/protocol.js';

const DEFAULT_MODE = 'trackball';

export class RoomRegistry {
    constructor({ maxPlayers = 4, maxSpectators = 16, captainGraceMs = 30_000, startTimeoutMs = 10_000, random = Math.random, now = Date.now } = {}) {
        this.maxPlayers = maxPlayers;
        this.maxSpectators = maxSpectators;
        this.captainGraceMs = captainGraceMs;
        this.startTimeoutMs = startTimeoutMs;
        this.random = random;
        this.now = now;
        this.rooms = new Map();
        this.connections = new Map();
    }

    createRoom(hostConnId) {
        if (this.connections.has(hostConnId)) return null;

        const code = generateRoomCode(candidate => this.rooms.has(candidate), this.random);
        this.rooms.set(code, {
            code,
            hostConnId,
            players: new Map(),
            spectators: new Set(),
            phase: 'lobby',
            pendingStart: null,
            captainId: null,
            captainLostAt: null,
            lastUpdate: null,
            lastHole: null,
            restBalls: new Map(),
            lastCamera: null,
            lastAim: null
        });
        this.connections.set(hostConnId, { code, role: 'host' });
        return code;
    }

    findRoom(rawCode) {
        const code = normalizeRoomCode(rawCode);
        return code ? this.rooms.get(code) ?? null : null;
    }

    joinRoom(rawCode, connId, rawName, signature = null) {
        const room = this.findRoom(rawCode);
        if (!room) return { error: 'ROOM_NOT_FOUND' };

        const name = sanitizeName(rawName);
        if (!name) return { error: 'INVALID_NAME' };
        if (this.connections.has(connId)) return { error: 'ALREADY_IN_ROOM' };

        if (room.phase !== 'lobby') return this.spectate(room, connId, 'ROUND_STARTED');
        if (!this.freeSlot(room)) return this.spectate(room, connId, 'ROOM_FULL');
        return { room, player: this.addPlayer(room, connId, name, signature) };
    }

    joinSpectator(rawCode, connId) {
        const room = this.findRoom(rawCode);
        if (!room) return { error: 'ROOM_NOT_FOUND' };
        if (this.connections.has(connId)) return { error: 'ALREADY_IN_ROOM' };

        const result = this.spectate(room, connId, null);
        return result.error ? result : { room };
    }

    promote(connId, rawName, signature = null) {
        const connection = this.connections.get(connId);
        if (connection?.role !== 'spectator') return { error: 'NOT_SPECTATOR' };

        const room = this.rooms.get(connection.code);
        const name = sanitizeName(rawName);
        if (!name) return { error: 'INVALID_NAME' };
        if (room.phase !== 'lobby') return { error: 'ROUND_STARTED' };
        if (!this.freeSlot(room)) return { error: 'ROOM_FULL' };

        room.spectators.delete(connId);
        return { room, player: this.addPlayer(room, connId, name, signature) };
    }

    spectate(room, connId, reason) {
        if (room.spectators.size >= this.maxSpectators) return { error: 'SPECTATORS_FULL' };

        room.spectators.add(connId);
        this.connections.set(connId, { code: room.code, role: 'spectator' });
        return { room, spectator: true, reason };
    }

    freeSlot(room) {
        if (room.players.size < this.maxPlayers) return true;

        const ghost = [...room.players.values()].find(candidate => !candidate.connected);
        if (!ghost) return false;
        room.players.delete(ghost.id);
        return true;
    }

    /** @param {string|null} signature - The name as the player drew it; anything malformed is dropped */
    addPlayer(room, connId, name, signature) {
        const player = { id: randomUUID(), token: randomUUID(), name, connId, connected: true, mode: DEFAULT_MODE, signature: unpackSignature(signature) ? signature : null, lastShotResult: null };
        room.players.set(player.id, player);
        this.connections.set(connId, { code: room.code, role: 'player', playerId: player.id });
        this.refreshCaptain(room);
        return player;
    }

    rejoinRoom(rawCode, connId, token) {
        const room = this.findRoom(rawCode);
        if (!room) return { error: 'ROOM_NOT_FOUND' };

        if (typeof token !== 'string') return { error: 'INVALID_TOKEN' };
        const player = [...room.players.values()].find(candidate => candidate.token === token);
        if (!player) return { error: 'INVALID_TOKEN' };

        const existing = this.connections.get(connId);
        const isSameSlot = existing?.role === 'player' && existing.playerId === player.id && existing.code === room.code;
        if (existing && !isSameSlot) return { error: 'ALREADY_IN_ROOM' };

        if (player.connId) this.connections.delete(player.connId);
        player.connId = connId;
        player.connected = true;
        if (room.captainId === player.id) room.captainLostAt = null;
        this.connections.set(connId, { code: room.code, role: 'player', playerId: player.id });
        return { room, player };
    }

    startRound(connId) {
        const connection = this.connections.get(connId);
        const room = connection && this.rooms.get(connection.code);
        if (!room) return { error: 'NOT_IN_ROOM' };

        const isCaptain = connection.role === 'player' && connection.playerId === room.captainId;
        if (connection.role !== 'host' && !isCaptain) return { error: 'NOT_CAPTAIN' };
        if (room.phase !== 'lobby') return { error: 'ALREADY_STARTED' };
        if (room.pendingStart && this.now() - room.pendingStart.at < this.startTimeoutMs) return { error: 'START_PENDING' };
        if (![...room.players.values()].some(player => player.connected)) return { error: 'NO_PLAYERS' };

        room.pendingStart = { connId, at: this.now() };
        return { room };
    }

    /**
     * The host answers a pending start; the room only leaves the lobby once the host has begun the round
     * @returns {Object} {room, requester} or {error}
     */
    answerStart(hostConnId, started) {
        const connection = this.connections.get(hostConnId);
        const room = connection && this.rooms.get(connection.code);
        if (connection?.role !== 'host' || !room) return { error: 'NOT_HOST' };
        if (!room.pendingStart) return { error: 'NO_PENDING_START' };

        const requester = room.pendingStart.connId;
        room.pendingStart = null;
        if (started) room.phase = 'playing';
        return { room, requester };
    }

    confirmStart(hostConnId) {
        return this.answerStart(hostConnId, true);
    }

    failStart(hostConnId) {
        return this.answerStart(hostConnId, false);
    }

    /** The host set up another round, so the room waits in its lobby again */
    reopen(hostConnId) {
        const connection = this.connections.get(hostConnId);
        const room = connection && this.rooms.get(connection.code);
        if (connection?.role !== 'host' || !room) return null;
        room.phase = 'lobby';
        room.pendingStart = null;
        room.restBalls.clear();
        return room;
    }

    setMode(connId, mode) {
        const connection = this.connections.get(connId);
        if (connection?.role !== 'player' || !INPUT_MODE_IDS.includes(mode)) return null;

        const room = this.rooms.get(connection.code);
        room.players.get(connection.playerId).mode = mode;
        return room;
    }

    refreshCaptain(room) {
        const captain = room.players.get(room.captainId);
        const players = [...room.players.values()];
        const firstConnected = players.find(player => player.connected && player !== captain);

        let next = captain ?? null;
        if (!captain) {
            next = firstConnected ?? players[0] ?? null;
        } else if (!captain.connected) {
            room.captainLostAt ??= this.now();
            const graceOver = this.now() - room.captainLostAt >= this.captainGraceMs;
            if (graceOver && firstConnected) next = firstConnected;
        }

        const nextId = next?.id ?? null;
        if (nextId === room.captainId) return false;
        room.captainId = nextId;
        room.captainLostAt = next && !next.connected ? this.now() : null;
        return true;
    }

    leave(connId) {
        const connection = this.connections.get(connId);
        if (!connection) return null;
        this.connections.delete(connId);

        const room = this.rooms.get(connection.code);
        if (!room) return null;

        if (connection.role === 'host') {
            this.rooms.delete(room.code);
            for (const player of room.players.values()) {
                if (player.connId) this.connections.delete(player.connId);
            }
            for (const spectatorConnId of room.spectators) this.connections.delete(spectatorConnId);
            return { room, role: 'host' };
        }

        if (connection.role === 'spectator') {
            room.spectators.delete(connId);
            return { room, role: 'spectator' };
        }

        const player = room.players.get(connection.playerId);
        player.connected = false;
        player.connId = null;
        if (room.captainId === player.id) room.captainLostAt = this.now();
        return { room, role: 'player', player };
    }

    lookup(connId) {
        const connection = this.connections.get(connId);
        const room = connection && this.rooms.get(connection.code);
        return room ? { ...connection, room } : null;
    }

    publicPlayers(room) {
        return [...room.players.values()].map(({ id, name, connected, mode }) => ({
            id,
            name,
            connected,
            captain: id === room.captainId,
            mode
        }));
    }

    roomState(room) {
        return {
            phase: room.phase,
            captainId: room.captainId,
            captainName: room.players.get(room.captainId)?.name ?? null,
            players: this.publicPlayers(room),
            spectators: room.spectators.size
        };
    }
}
