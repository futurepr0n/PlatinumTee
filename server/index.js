import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

import { MSG, PROTOCOL_VERSION, MAX_MESSAGE_BYTES, encode, decode } from '../js/net/protocol.js';
import { describeSwing, validateShotRequest, isValidId } from '../js/net/shotRequest.js';
import { validateNext } from '../js/courses/roundOptions.js';
import { describeTrace } from '../js/motion/swingTrace.js';
import { validateHole, validateBall, validateCamera, validateAim, validateUpdate } from '../js/net/watchMessages.js';
import { RoomRegistry } from './RoomRegistry.js';
import { WeatherDesk } from './weather.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Only what the four pages load: their HTML and CSS, the root ui.js module, js/, courses/ and three's build folder
const STATIC_FILES = new Set(['index.html', 'controller.html', 'watch.html', 'motion-test.html', 'style.css', 'menu.css', 'controller.css', 'trackball.css', 'watch.css', 'wind.css', 'tv.css', 'spin.css', 'scorecard.css', 'roundend.css', 'ui.js']);
const STATIC_FOLDERS = [['js'], ['courses'], ['node_modules', 'three', 'build']];
const SHOT_COOLDOWN_MS = 500;
const CLUB_COOLDOWN_MS = 50;
const RESULT_STATUSES = new Set(['accepted', 'rejected']);
const REASON_PATTERN = /^[A-Z_]{1,32}$/;
const JOIN_FAILURES = new Set(['ROOM_NOT_FOUND', 'INVALID_NAME', 'INVALID_TOKEN']);
const MAX_BUFFERED_BALL_BYTES = 64 * 1024;
const MAX_BUFFERED_BYTES = 1024 * 1024;
const MAX_TRACE_BYTES = 50 * 1024 * 1024; // Of swing recordings in the log, until the next restart
const CLOSE_POLICY_VIOLATION = 1008;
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
    if (!isServedPath(segments)) return null;

    const fullPath = path.resolve(root, ...segments);
    return fullPath.startsWith(root + path.sep) ? fullPath : null;
}

function isServedPath(segments) {
    if (segments.length === 1) return STATIC_FILES.has(segments[0]);
    return STATIC_FOLDERS.some(folder => segments.length > folder.length && folder.every((name, i) => segments[i] === name));
}

async function coursePlaces() {
    const { courses } = JSON.parse(await readFile(path.join(ROOT, 'courses', 'index.json'), 'utf8'));
    return new Map(courses.map(({ id, at }) => [id, at]));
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

/**
 * A client that stops reading must not grow server memory: past the limit its socket is dropped.
 */
export function sendIfWritable(socket, data, maxBufferedBytes = MAX_BUFFERED_BYTES) {
    if (!socket || socket.readyState !== socket.OPEN) return false;
    if (socket.bufferedAmount > maxBufferedBytes) {
        socket.terminate();
        return false;
    }
    socket.send(data);
    return true;
}

function takeToken(bucket, { perSecond, burst }, at) {
    bucket.tokens = Math.min(burst, bucket.tokens + (at - bucket.refilledAt) * perSecond / 1000);
    bucket.refilledAt = at;
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
}

export function createServer({
    port = 8000,
    registry = new RoomRegistry(),
    shotCooldownMs = SHOT_COOLDOWN_MS,
    log = console.log,
    joinConfig = { publicOrigin: DEFAULT_PUBLIC_ORIGIN, lanOnly: false },
    maxBufferedBytes = MAX_BUFFERED_BYTES,
    maxTraceBytes = process.env.SWING_TRACES === 'off' ? 0 : MAX_TRACE_BYTES,
    rateLimit = { perSecond: 30, burst: 60 },
    // The host streams ball samples at 15 a second and closing it would end the room, so it gets more room
    hostRateLimit = { perSecond: 60, burst: 120 },
    stateRequestIntervalMs = 1000,
    heartbeatMs = 30_000,
    maxRooms = 500,
    maxFailedJoins = 10,
    weather = new WeatherDesk(coursePlaces),
    now = Date.now
} = {}) {
    const server = http.createServer(async (req, res) => {
        const place = /^\/weather\/([a-z0-9-]{1,40})\.json(?:\?|$)/.exec(req.url)?.[1];
        if (place) {
            const reading = await weather.read(place).catch(() => null);
            if (!reading) return void res.writeHead(404).end();
            res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=60' });
            return void res.end(JSON.stringify(reading));
        }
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

    const send = (connId, type, payload) => sendIfWritable(sockets.get(connId), encode(type, payload), maxBufferedBytes);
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
            if (socket && shouldSendBall(socket, sample)) sendIfWritable(socket, data, maxBufferedBytes);
        }
    };
    const keepRestBall = (room, sample) => {
        for (const playerId of room.restBalls.keys()) {
            if (!room.players.has(playerId)) room.restBalls.delete(playerId);
        }
        room.restBalls.set(sample.playerId, sample);
        while (room.restBalls.size > registry.maxPlayers) room.restBalls.delete(room.restBalls.keys().next().value);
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
    const signatureOf = ({ id, signature }) => ({ playerId: id, signature });
    const sendState = (connId, context) => {
        const { room } = context;
        for (const player of room.players.values()) {
            if (player.signature) send(connId, MSG.PLAYER_SIGNATURE, signatureOf(player));
        }
        if (room.lastHole) send(connId, MSG.GAME_HOLE, room.lastHole);
        for (const sample of room.restBalls.values()) {
            if (room.players.has(sample.playerId)) send(connId, MSG.GAME_BALL, sample);
        }
        if (room.lastCamera) send(connId, MSG.GAME_CAMERA, room.lastCamera);
        if (context.room.lastUpdate) send(connId, MSG.GAME_UPDATE, context.room.lastUpdate);
        if (room.lastAim) send(connId, MSG.GAME_AIM, room.lastAim);
        const player = context.role === 'player' && context.room.players.get(context.playerId);
        if (player?.lastShotResult) send(connId, MSG.SHOT_RESULT, player.lastShotResult);
    };

    let traceBytes = 0;
    const handlers = {
        [MSG.HOST_CREATE]: (connId, payload, context) => {
            if (!versionMatches(connId, payload)) return;
            if (!context && registry.rooms.size >= maxRooms) {
                send(connId, MSG.ERROR, { code: 'SERVER_FULL' });
                return;
            }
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
        [MSG.PLAYER_JOIN]: (connId, payload, context, connection) => {
            if (!versionMatches(connId, payload)) return;
            if (context?.role === 'spectator') welcome(connId, registry.promote(connId, payload.name, payload.signature), connection);
            else welcome(connId, registry.joinRoom(payload.code, connId, payload.name, payload.signature), connection);
        },
        [MSG.SPECTATOR_JOIN]: (connId, payload, context, connection) => {
            if (versionMatches(connId, payload)) welcome(connId, registry.joinSpectator(payload.code, connId), connection);
        },
        [MSG.ROOM_START]: (connId) => {
            const result = registry.startRound(connId);
            if (result.error) {
                send(connId, MSG.ERROR, { code: result.error });
                return;
            }
            send(result.room.hostConnId, MSG.ROOM_START, {});
        },
        [MSG.ROOM_STARTED]: (connId) => {
            const result = registry.confirmStart(connId);
            if (result.error) return badMessage(connId);
            sendRoster(result.room);
        },
        [MSG.ROOM_START_FAILED]: (connId) => {
            const result = registry.failStart(connId);
            if (result.error) return badMessage(connId);
            send(result.requester, MSG.ERROR, { code: 'START_FAILED' });
        },
        [MSG.ROOM_NEXT]: (connId, payload, context) => {
            const next = context?.role === 'player' && validateNext(payload);
            if (!next) return badMessage(connId);
            const { room } = context;
            if (context.playerId !== room.captainId || room.lastUpdate?.phase !== 'round-complete') return;
            send(room.hostConnId, MSG.ROOM_NEXT, next);
        },
        [MSG.ROOM_REOPENED]: (connId) => {
            const room = registry.reopen(connId);
            if (!room) return badMessage(connId);
            sendRoster(room);
        },
        [MSG.PLAYER_MODE]: (connId, payload) => {
            const room = registry.setMode(connId, payload.mode);
            if (room) sendRoster(room);
            else badMessage(connId);
        },
        [MSG.PLAYER_AIM]: (connId, payload, context) => {
            const aim = context?.role === 'player' && validateAim({ ...payload, playerId: context.playerId });
            if (!aim) return badMessage(connId);
            const { lastUpdate, hostConnId } = context.room;
            if (lastUpdate?.turnPlayerId !== aim.playerId || lastUpdate.turnId !== aim.turnId) return;
            send(hostConnId, MSG.PLAYER_AIM, aim);
        },
        [MSG.PLAYER_LOOK]: (connId, payload, context) => {
            if (context?.role !== 'player' || !isValidId(payload.turnId) || typeof payload.held !== 'boolean') return badMessage(connId);
            const { lastUpdate, hostConnId } = context.room;
            if (lastUpdate?.turnPlayerId !== context.playerId || lastUpdate.turnId !== payload.turnId) return;
            send(hostConnId, MSG.PLAYER_LOOK, { playerId: context.playerId, turnId: payload.turnId, held: payload.held });
        },
        [MSG.PLAYER_FLAG]: (connId, payload, context, connection) => {
            if (context?.role !== 'player' || !isValidId(payload.turnId) || typeof payload.isIn !== 'boolean') return badMessage(connId);
            const { lastUpdate, hostConnId } = context.room;
            if (lastUpdate?.turnPlayerId !== context.playerId || lastUpdate.turnId !== payload.turnId) return;
            const at = now();
            if (at - connection.lastFlagAt < CLUB_COOLDOWN_MS) return;
            connection.lastFlagAt = at;
            send(hostConnId, MSG.PLAYER_FLAG, { playerId: context.playerId, turnId: payload.turnId, isIn: payload.isIn });
        },
        [MSG.PLAYER_CLUB]: (connId, payload, context, connection) => {
            if (context?.role !== 'player' || !isValidId(payload.turnId) || !isValidId(payload.club)) return badMessage(connId);
            const { turnId, club } = payload;
            const { lastUpdate, hostConnId } = context.room;
            if (lastUpdate?.turnPlayerId !== context.playerId || lastUpdate.turnId !== turnId) return;
            // Each change makes the host send two messages, so it must not outrun the host's own limit
            const at = now();
            if (at - connection.lastClubAt < CLUB_COOLDOWN_MS) return;
            connection.lastClubAt = at;
            send(hostConnId, MSG.PLAYER_CLUB, { playerId: context.playerId, turnId, club });
        },
        [MSG.PLAYER_REJOIN]: (connId, payload, context, connection) => {
            if (versionMatches(connId, payload)) welcome(connId, registry.rejoinRoom(payload.code, connId, payload.token), connection);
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

            const at = now();
            if (at - connection.lastShotAt < shotCooldownMs) {
                return reply({ turnId: request.turnId, shotId: request.shotId, status: 'rejected', reason: 'RATE_LIMITED', retryable: true });
            }
            connection.lastShotAt = at;
            const swing = describeSwing(payload.swing, request);
            if (swing) log(swing);
            send(context.room.hostConnId, MSG.PLAYER_SHOT, { playerId: context.playerId, ...request });
        },
        [MSG.SWING_TRACE]: (connId, payload, context) => {
            if (context?.role !== 'player') return badMessage(connId);
            const line = traceBytes < maxTraceBytes ? describeTrace(payload) : null;
            if (!line) return;
            traceBytes += line.length;
            log(line);
        },
        [MSG.SHOT_RESULT]: (connId, payload, context) => {
            if (context?.role !== 'host') return badMessage(connId);
            const player = context.room.players.get(payload.playerId);
            if (!player || !isValidId(payload.shotId) || !RESULT_STATUSES.has(payload.status)) return badMessage(connId);

            const result = {
                turnId: isValidId(payload.turnId) ? payload.turnId : null,
                shotId: payload.shotId,
                status: payload.status,
                ...(typeof payload.reason === 'string' && REASON_PATTERN.test(payload.reason) ? { reason: payload.reason } : {})
            };
            player.lastShotResult = result;
            if (player.connId) send(player.connId, MSG.SHOT_RESULT, result);
        },
        [MSG.STATE_REQUEST]: (connId, payload, context, connection) => {
            if (!context || context.role === 'host') return badMessage(connId);
            const at = now();
            if (at - connection.lastStateRequestAt < stateRequestIntervalMs) return;
            connection.lastStateRequestAt = at;
            sendState(connId, context);
        },
        [MSG.GAME_UPDATE]: (connId, payload, context) => {
            if (context?.role !== 'host') return;
            const update = validateUpdate(payload);
            if (!update) return badMessage(connId);
            context.room.lastUpdate = update;
            if (context.room.lastAim?.turnId !== update.turnId) context.room.lastAim = null;
            sendToWatchers(context.room, MSG.GAME_UPDATE, update);
        },
        [MSG.GAME_HOLE]: (connId, payload, context) => {
            const valid = context?.role === 'host' && validateHole(payload);
            if (!valid) return badMessage(connId);
            const hole = { ...valid, balls: valid.balls.filter(ball => context.room.players.has(ball.playerId)) };
            context.room.lastHole = hole;
            context.room.restBalls.clear();
            sendToWatchers(context.room, MSG.GAME_HOLE, hole);
        },
        [MSG.GAME_BALL]: (connId, payload, context) => {
            const sample = context?.role === 'host' && validateBall(payload);
            if (!sample || !context.room.players.has(sample.playerId)) return badMessage(connId);
            if (sample.rest) keepRestBall(context.room, sample);
            streamBall(context.room, sample);
        },
        [MSG.GAME_CAMERA]: (connId, payload, context) => {
            const camera = context?.role === 'host' && validateCamera(payload);
            if (!camera) return badMessage(connId);
            context.room.lastCamera = camera;
            sendToWatchers(context.room, MSG.GAME_CAMERA, camera);
        },
        [MSG.GAME_AIM]: (connId, payload, context) => {
            const aim = context?.role === 'host' && validateAim(payload);
            if (!aim || !context.room.players.has(aim.playerId)) return badMessage(connId);
            context.room.lastAim = aim;
            sendToWatchers(context.room, MSG.GAME_AIM, aim);
        }
    };

    function welcome(connId, result, connection) {
        if (result.error) {
            send(connId, MSG.ERROR, { code: result.error });
            if (JOIN_FAILURES.has(result.error) && ++connection.failedJoins >= maxFailedJoins) {
                sockets.get(connId)?.close(CLOSE_POLICY_VIOLATION, 'TOO_MANY_FAILED_JOINS');
            }
            return;
        }
        const { room, player } = result;
        if (player) send(connId, MSG.PLAYER_WELCOME, { playerId: player.id, token: player.token, code: room.code, name: player.name });
        else send(connId, MSG.SPECTATOR_WELCOME, { code: room.code, reason: result.reason ?? null });
        sendRoster(room);
        if (player?.signature) sendToWatchers(room, MSG.PLAYER_SIGNATURE, signatureOf(player));
        sendState(connId, registry.lookup(connId));
    }

    const heartbeat = setInterval(() => {
        for (const client of wss.clients) {
            if (!client.isAlive) {
                client.terminate();
                continue;
            }
            client.isAlive = false;
            client.ping();
        }
    }, heartbeatMs);
    heartbeat.unref?.();

    wss.on('connection', (socket) => {
        const connId = randomUUID();
        const connection = {
            lastShotAt: 0, lastClubAt: -Infinity, lastFlagAt: -Infinity,
            lastStateRequestAt: -Infinity,
            failedJoins: 0,
            tokens: rateLimit.burst,
            refilledAt: now()
        };
        sockets.set(connId, socket);
        socket.isAlive = true;

        socket.on('error', () => socket.terminate());
        socket.on('pong', () => { socket.isAlive = true; });

        socket.on('message', (raw) => {
            if (socket.readyState !== socket.OPEN) return;
            const limit = registry.lookup(connId)?.role === 'host' ? hostRateLimit : rateLimit;
            if (!takeToken(connection, limit, now())) {
                socket.close(CLOSE_POLICY_VIOLATION, 'RATE_LIMITED');
                return;
            }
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
            clearInterval(heartbeat);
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
