import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

import { MSG, PROTOCOL_VERSION, MAX_MESSAGE_BYTES, encode, decode } from '../js/net/protocol.js';
import { validateShotRequest, isValidId } from '../js/net/shotRequest.js';
import { validateHole, validateBall, validateCamera } from '../js/net/watchMessages.js';
import { RoomRegistry } from './RoomRegistry.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BLOCKED_TOP_LEVEL = new Set(['server', 'tests', 'docs']);
const SHOT_COOLDOWN_MS = 500;
const RESULT_STATUSES = new Set(['accepted', 'rejected']);
const REASON_PATTERN = /^[A-Z_]{1,32}$/;
const MAX_BUFFERED_BALL_BYTES = 64 * 1024;
export const DEFAULT_PUBLIC_ORIGIN = 'https://platinumtee.futurepr0n.com';
const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json',
    '.png': 'image/png',
    '.svg': 'image/svg+xml'
};

export function resolveStaticPath(root, urlPath) {
    let decoded;
    try {
        decoded = decodeURIComponent(urlPath.split('?')[0]);
    } catch {
        return null;
    }
    if (decoded.endsWith('/')) decoded += 'index.html';

    const segments = decoded.split('/').filter(Boolean);
    if (segments.some(segment => segment.startsWith('.'))) return null;
    if (BLOCKED_TOP_LEVEL.has(segments[0]?.toLowerCase())) return null;

    const fullPath = path.resolve(root, ...segments);
    return fullPath.startsWith(root + path.sep) ? fullPath : null;
}

export function resolveJoinConfig(env = {}) {
    if (env.PLATINUMTEE_LAN_QR === '1') return { publicOrigin: null, lanOnly: true };

    const raw = env.PUBLIC_ORIGIN ?? DEFAULT_PUBLIC_ORIGIN;
    let url = null;
    try {
        url = new URL(raw);
    } catch {
        url = null;
    }
    const isBareOrigin = url && (raw === url.origin || raw === `${url.origin}/`);
    if (!isBareOrigin || url.protocol !== 'https:') {
        throw new Error(`PUBLIC_ORIGIN must be an https:// origin without a path, got "${raw}"`);
    }
    return { publicOrigin: url.origin, lanOnly: false };
}

/**
 * Flight samples are only worth sending live; skip a backed-up socket rather than queueing.
 * Rest samples are always sent because they decide where the ball stays.
 */
export function shouldSendBall(socket, sample) {
    return sample?.rest === true || socket.bufferedAmount <= MAX_BUFFERED_BALL_BYTES;
}

export function createServer({
    port = 8000,
    registry = new RoomRegistry(),
    shotCooldownMs = SHOT_COOLDOWN_MS,
    joinConfig = { publicOrigin: DEFAULT_PUBLIC_ORIGIN, lanOnly: false }
} = {}) {
    const server = http.createServer(async (req, res) => {
        const filePath = resolveStaticPath(ROOT, req.url);
        if (!filePath) {
            res.writeHead(404).end();
            return;
        }
        try {
            const body = await readFile(filePath);
            res.writeHead(200, { 'Content-Type': MIME_TYPES[path.extname(filePath)] ?? 'application/octet-stream' });
            res.end(body);
        } catch {
            res.writeHead(404).end();
        }
    });

    const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_MESSAGE_BYTES });
    const sockets = new Map();

    const send = (connId, type, payload) => {
        const socket = sockets.get(connId);
        if (socket && socket.readyState === socket.OPEN) socket.send(encode(type, payload));
    };
    const captainTimers = new Set();
    const watcherIds = room => [
        ...[...room.players.values()].map(player => player.connId).filter(Boolean),
        ...room.spectators
    ];
    const sendToWatchers = (room, type, payload) => {
        for (const watcherConnId of watcherIds(room)) send(watcherConnId, type, payload);
    };
    const streamBall = (room, sample) => {
        const data = encode(MSG.GAME_BALL, sample);
        for (const watcherConnId of watcherIds(room)) {
            const socket = sockets.get(watcherConnId);
            if (socket && socket.readyState === socket.OPEN && shouldSendBall(socket, sample)) socket.send(data);
        }
    };
    const sendRoster = (room) => {
        send(room.hostConnId, MSG.ROOM_PLAYERS, { players: registry.publicPlayers(room) });
        const state = registry.roomState(room);
        send(room.hostConnId, MSG.ROOM_STATE, state);
        sendToWatchers(room, MSG.ROOM_STATE, state);
    };
    const scheduleCaptainCheck = (room) => {
        const timer = setTimeout(() => {
            captainTimers.delete(timer);
            if (registry.rooms.get(room.code) === room && registry.refreshCaptain(room)) sendRoster(room);
        }, registry.captainGraceMs);
        timer.unref?.();
        captainTimers.add(timer);
    };

    const badMessage = connId => send(connId, MSG.ERROR, { code: 'BAD_MESSAGE' });
    const versionMatches = (connId, payload) => {
        if (payload.version === PROTOCOL_VERSION) return true;
        send(connId, MSG.ERROR, { code: 'VERSION_MISMATCH', version: PROTOCOL_VERSION });
        return false;
    };
    const sendState = (connId, context) => {
        const { room } = context;
        if (room.lastHole) send(connId, MSG.GAME_HOLE, room.lastHole);
        for (const sample of room.restBalls.values()) send(connId, MSG.GAME_BALL, sample);
        if (room.lastCamera) send(connId, MSG.GAME_CAMERA, room.lastCamera);
        if (context.room.lastUpdate) send(connId, MSG.GAME_UPDATE, context.room.lastUpdate);
        const player = context.role === 'player' && context.room.players.get(context.playerId);
        if (player?.lastShotResult) send(connId, MSG.SHOT_RESULT, player.lastShotResult);
    };

    const handlers = {
        [MSG.HOST_CREATE]: (connId, payload) => {
            if (!versionMatches(connId, payload)) return;
            const code = registry.createRoom(connId);
            if (code) {
                const { port: listeningPort } = server.address() ?? { port };
                send(connId, MSG.ROOM_CREATED, {
                    code,
                    publicOrigin: joinConfig.publicOrigin,
                    lanOnly: joinConfig.lanOnly,
                    joinHosts: lanAddresses().map(address => `${address}:${listeningPort}`)
                });
            }
            else send(connId, MSG.ERROR, { code: 'ALREADY_IN_ROOM' });
        },
        [MSG.PLAYER_JOIN]: (connId, payload, context) => {
            if (!versionMatches(connId, payload)) return;
            if (context?.role === 'spectator') welcome(connId, registry.promote(connId, payload.name));
            else welcome(connId, registry.joinRoom(payload.code, connId, payload.name));
        },
        [MSG.SPECTATOR_JOIN]: (connId, payload) => {
            if (versionMatches(connId, payload)) welcome(connId, registry.joinSpectator(payload.code, connId));
        },
        [MSG.ROOM_START]: (connId) => {
            const result = registry.startRound(connId);
            if (result.error) {
                send(connId, MSG.ERROR, { code: result.error });
                return;
            }
            send(result.room.hostConnId, MSG.ROOM_START, {});
            sendRoster(result.room);
        },
        [MSG.PLAYER_MODE]: (connId, payload) => {
            const room = registry.setMode(connId, payload.mode);
            if (room) sendRoster(room);
            else badMessage(connId);
        },
        [MSG.PLAYER_REJOIN]: (connId, payload) => {
            if (versionMatches(connId, payload)) welcome(connId, registry.rejoinRoom(payload.code, connId, payload.token));
        },
        [MSG.PLAYER_SHOT]: (connId, payload, context, connection) => {
            if (context?.role !== 'player') return badMessage(connId);

            const validation = validateShotRequest(payload);
            if (!validation.shotId && !validation.ok) return badMessage(connId);
            const reply = result => send(connId, MSG.SHOT_RESULT, result);
            if (!validation.ok) {
                return reply({ turnId: validation.turnId, shotId: validation.shotId, status: 'rejected', reason: validation.reason });
            }

            const { request } = validation;
            const player = context.room.players.get(context.playerId);
            if (player.lastShotResult?.shotId === request.shotId) return reply(player.lastShotResult);

            const now = Date.now();
            if (now - connection.lastShotAt < shotCooldownMs) {
                return reply({ turnId: request.turnId, shotId: request.shotId, status: 'rejected', reason: 'RATE_LIMITED', retryable: true });
            }
            connection.lastShotAt = now;
            send(context.room.hostConnId, MSG.PLAYER_SHOT, { playerId: context.playerId, ...request });
        },
        [MSG.SHOT_RESULT]: (connId, payload, context) => {
            if (context?.role !== 'host') return badMessage(connId);
            const player = context.room.players.get(payload.playerId);
            if (!player || !isValidId(payload.shotId) || !RESULT_STATUSES.has(payload.status)) return badMessage(connId);

            const result = {
                turnId: isValidId(payload.turnId) ? payload.turnId : null,
                shotId: payload.shotId,
                status: payload.status,
                ...(REASON_PATTERN.test(payload.reason ?? '') ? { reason: payload.reason } : {})
            };
            player.lastShotResult = result;
            if (player.connId) send(player.connId, MSG.SHOT_RESULT, result);
        },
        [MSG.STATE_REQUEST]: (connId, payload, context) => {
            if (!context || context.role === 'host') return badMessage(connId);
            sendState(connId, context);
        },
        [MSG.GAME_UPDATE]: (connId, payload, context) => {
            if (context?.role !== 'host') return;
            context.room.lastUpdate = payload;
            sendToWatchers(context.room, MSG.GAME_UPDATE, payload);
        },
        [MSG.GAME_HOLE]: (connId, payload, context) => {
            const hole = context?.role === 'host' && validateHole(payload);
            if (!hole) return badMessage(connId);
            context.room.lastHole = hole;
            context.room.restBalls.clear();
            sendToWatchers(context.room, MSG.GAME_HOLE, hole);
        },
        [MSG.GAME_BALL]: (connId, payload, context) => {
            const sample = context?.role === 'host' && validateBall(payload);
            if (!sample) return badMessage(connId);
            if (sample.rest) context.room.restBalls.set(sample.playerId, sample);
            streamBall(context.room, sample);
        },
        [MSG.GAME_CAMERA]: (connId, payload, context) => {
            const camera = context?.role === 'host' && validateCamera(payload);
            if (!camera) return badMessage(connId);
            context.room.lastCamera = camera;
            sendToWatchers(context.room, MSG.GAME_CAMERA, camera);
        }
    };

    function welcome(connId, result) {
        if (result.error) {
            send(connId, MSG.ERROR, { code: result.error });
            return;
        }
        const { room, player } = result;
        if (player) send(connId, MSG.PLAYER_WELCOME, { playerId: player.id, token: player.token, code: room.code, name: player.name });
        else send(connId, MSG.SPECTATOR_WELCOME, { code: room.code, reason: result.reason ?? null });
        sendRoster(room);
        sendState(connId, registry.lookup(connId));
    }

    wss.on('connection', (socket) => {
        const connId = randomUUID();
        const connection = { lastShotAt: 0 };
        sockets.set(connId, socket);

        socket.on('error', () => socket.terminate());

        socket.on('message', (raw) => {
            try {
                const message = decode(raw);
                const handler = message && handlers[message.type];
                if (!handler) {
                    send(connId, MSG.ERROR, { code: 'BAD_MESSAGE' });
                    return;
                }
                handler(connId, message.payload, registry.lookup(connId), connection);
            } catch {
                send(connId, MSG.ERROR, { code: 'BAD_MESSAGE' });
            }
        });

        socket.on('close', () => {
            sockets.delete(connId);
            const left = registry.leave(connId);
            if (!left) return;
            if (left.role === 'host') {
                sendToWatchers(left.room, MSG.ROOM_CLOSED, {});
                return;
            }
            if (left.role === 'player' && left.room.captainId === left.player.id) scheduleCaptainCheck(left.room);
            sendRoster(left.room);
        });
    });

    return {
        server,
        wss,
        registry,
        listen: () => new Promise(resolve => server.listen(port, () => resolve(server.address().port))),
        close: () => new Promise(resolve => {
            for (const timer of captainTimers) clearTimeout(timer);
            captainTimers.clear();
            for (const client of wss.clients) client.terminate();
            wss.close();
            server.close(() => resolve());
        })
    };
}

function lanAddresses() {
    return Object.values(os.networkInterfaces())
        .flat()
        .filter(entry => entry && entry.family === 'IPv4' && !entry.internal)
        .map(entry => entry.address);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const joinConfig = resolveJoinConfig(process.env);
    const app = createServer({ port: Number(process.env.PORT) || 8000, joinConfig });
    app.listen().then((port) => {
        console.log(`PlatinumTee host screen: http://localhost:${port}/index.html?host`);
        console.log(joinConfig.lanOnly
            ? 'Phone join links use this LAN address (Classic and Trackball only)'
            : `Phone join links and QR codes use ${joinConfig.publicOrigin}`);
        for (const address of lanAddresses()) {
            console.log(`Host screen (LAN): http://${address}:${port}/index.html?host`);
        }
        for (const address of lanAddresses()) {
            console.log(`Phones on this network: http://${address}:${port}/controller.html`);
        }
    });
}
