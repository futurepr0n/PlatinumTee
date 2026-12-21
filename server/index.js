import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

import { MSG, PROTOCOL_VERSION, MAX_MESSAGE_BYTES, encode, decode } from '../js/net/protocol.js';
import { validateShotRequest, isValidId } from '../js/net/shotRequest.js';
import { RoomRegistry } from './RoomRegistry.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BLOCKED_TOP_LEVEL = new Set(['server', 'tests', 'docs']);
const SHOT_COOLDOWN_MS = 500;
const RESULT_STATUSES = new Set(['accepted', 'rejected']);
const REASON_PATTERN = /^[A-Z_]{1,32}$/;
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

export function createServer({ port = 8000, registry = new RoomRegistry(), shotCooldownMs = SHOT_COOLDOWN_MS } = {}) {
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
    const sendRoster = room => send(room.hostConnId, MSG.ROOM_PLAYERS, { players: registry.publicPlayers(room) });
    const sendToPlayers = (room, type, payload) => {
        for (const player of room.players.values()) {
            if (player.connId) send(player.connId, type, payload);
        }
    };

    const badMessage = connId => send(connId, MSG.ERROR, { code: 'BAD_MESSAGE' });
    const versionMatches = (connId, payload) => {
        if (payload.version === PROTOCOL_VERSION) return true;
        send(connId, MSG.ERROR, { code: 'VERSION_MISMATCH', version: PROTOCOL_VERSION });
        return false;
    };
    const sendState = (connId, context) => {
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
                send(connId, MSG.ROOM_CREATED, { code, joinHosts: lanAddresses().map(address => `${address}:${listeningPort}`) });
            }
            else send(connId, MSG.ERROR, { code: 'ALREADY_IN_ROOM' });
        },
        [MSG.PLAYER_JOIN]: (connId, payload) => {
            if (versionMatches(connId, payload)) welcome(connId, registry.joinRoom(payload.code, connId, payload.name));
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
            sendToPlayers(context.room, MSG.GAME_UPDATE, payload);
        }
    };

    function welcome(connId, result) {
        if (result.error) {
            send(connId, MSG.ERROR, { code: result.error });
            return;
        }
        const { room, player } = result;
        send(connId, MSG.PLAYER_WELCOME, { playerId: player.id, token: player.token, code: room.code, name: player.name });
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
            if (left.role === 'host') sendToPlayers(left.room, MSG.ROOM_CLOSED, {});
            else sendRoster(left.room);
        });
    });

    return {
        server,
        wss,
        registry,
        listen: () => new Promise(resolve => server.listen(port, () => resolve(server.address().port))),
        close: () => new Promise(resolve => {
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
    const app = createServer({ port: Number(process.env.PORT) || 8000 });
    app.listen().then((port) => {
        console.log(`PlatinumTee host screen: http://localhost:${port}/index.html?host`);
        for (const address of lanAddresses()) {
            console.log(`Host screen (LAN): http://${address}:${port}/index.html?host`);
        }
        for (const address of lanAddresses()) {
            console.log(`Phones on this network: http://${address}:${port}/controller.html`);
        }
    });
}
