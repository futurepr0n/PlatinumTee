import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import NodeWebSocket from 'ws';

import { createServer, resolveStaticPath, resolveJoinConfig, shouldSendBall, sendIfWritable, DEFAULT_PUBLIC_ORIGIN } from '../../server/index.js';
import { RoomRegistry } from '../../server/RoomRegistry.js';
import { buildJoinUrl } from '../../js/net/joinUrl.js';
import { MSG, PROTOCOL_VERSION } from '../../js/net/protocol.js';

const V = { version: PROTOCOL_VERSION };

function connect(port) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://localhost:${port}/ws`);
        const inbox = [];
        const waiters = [];

        ws.addEventListener('message', (event) => {
            const message = JSON.parse(event.data);
            const index = waiters.findIndex(waiter => waiter.type === message.type);
            if (index >= 0) waiters.splice(index, 1)[0].resolve(message.payload);
            else inbox.push(message);
        });
        ws.addEventListener('error', reject);
        ws.addEventListener('open', () => resolve({
            send: (type, payload = {}) => ws.send(JSON.stringify({ type, payload })),
            next: (type) => {
                const index = inbox.findIndex(message => message.type === type);
                if (index >= 0) return Promise.resolve(inbox.splice(index, 1)[0].payload);
                return new Promise(done => waiters.push({ type, resolve: done }));
            },
            close: () => ws.close(),
            queued: type => inbox.filter(message => message.type === type).length,
            closed: new Promise(done => ws.addEventListener('close', event => done(event.code))),
            raw: ws
        }));
    });
}

async function withServer(run, options = {}) {
    const app = createServer({ port: 0, ...options });
    const port = await app.listen();
    try {
        await run(port);
    } finally {
        await app.close();
    }
}

test('resolveStaticPath blocks dotfiles, traversal and server/test folders', () => {
    const root = path.resolve('/srv/app');
    assert.equal(resolveStaticPath(root, '/'), path.join(root, 'index.html'));
    assert.equal(resolveStaticPath(root, '/js/main.js?v=1'), path.join(root, 'js/main.js'));
    assert.equal(resolveStaticPath(root, '/.git/config'), null);
    assert.equal(resolveStaticPath(root, '/../package.json'), null);
    assert.equal(resolveStaticPath(root, '/%2e%2e/package.json'), null);
    assert.equal(resolveStaticPath(root, '/server/index.js'), null);
    assert.equal(resolveStaticPath(root, '/%E0%A4%A'), null);
});

test('serves index.html and refuses .git over HTTP', async () => {
    await withServer(async (port) => {
        const ok = await fetch(`http://localhost:${port}/index.html`);
        assert.equal(ok.status, 200);
        assert.match(ok.headers.get('content-type'), /text\/html/);
        assert.equal((await fetch(`http://localhost:${port}/.git/config`)).status, 404);
    });
});

test('host creates a room, player joins, shots are relayed with a server-assigned id', async () => {
    await withServer(async (port) => {
        const host = await connect(port);
        host.send(MSG.HOST_CREATE, V);
        const created = await host.next(MSG.ROOM_CREATED);
        const { code } = created;
        assert.ok(Array.isArray(created.joinHosts));
        for (const entry of created.joinHosts) assert.match(entry, new RegExp(`:${port}$`));

        const phone = await connect(port);
        phone.send(MSG.PLAYER_JOIN, { ...V, code, name: 'Ann' });
        const welcome = await phone.next(MSG.PLAYER_WELCOME);
        const roster = await host.next(MSG.ROOM_PLAYERS);
        assert.deepEqual(roster.players, [{ id: welcome.playerId, name: 'Ann', connected: true, captain: true, mode: 'trackball' }]);

        phone.send(MSG.PLAYER_SHOT, { playerId: 'spoofed', turnId: 't1', shotId: 's1', mode: 'trackball', intent: { power: 0.7, source: 'x' } });
        const shot = await host.next(MSG.PLAYER_SHOT);
        assert.deepEqual(shot, { playerId: welcome.playerId, turnId: 't1', shotId: 's1', mode: 'trackball', intent: { power: 0.7 } });

        host.send(MSG.GAME_UPDATE, { phase: 'aiming', turnPlayerId: welcome.playerId });
        assert.equal((await phone.next(MSG.GAME_UPDATE)).turnPlayerId, welcome.playerId);

        phone.close();
        host.close();
    });
});

test('bad room code yields an error and host disconnect closes the room for players', async () => {
    await withServer(async (port) => {
        const stray = await connect(port);
        stray.send(MSG.PLAYER_JOIN, { ...V, code: 'ZZZZ', name: 'Bob' });
        assert.equal((await stray.next(MSG.ERROR)).code, 'ROOM_NOT_FOUND');

        const host = await connect(port);
        host.send(MSG.HOST_CREATE, V);
        const { code } = await host.next(MSG.ROOM_CREATED);
        stray.send(MSG.PLAYER_JOIN, { ...V, code, name: 'Bob' });
        await stray.next(MSG.PLAYER_WELCOME);

        host.close();
        await stray.next(MSG.ROOM_CLOSED);
        stray.close();
    });
});

test('players cannot forge game updates', async () => {
    await withServer(async (port) => {
        const host = await connect(port);
        host.send(MSG.HOST_CREATE, V);
        const { code } = await host.next(MSG.ROOM_CREATED);
        const a = await connect(port);
        const b = await connect(port);
        a.send(MSG.PLAYER_JOIN, { ...V, code, name: 'A' });
        b.send(MSG.PLAYER_JOIN, { ...V, code, name: 'B' });
        await a.next(MSG.PLAYER_WELCOME);
        await b.next(MSG.PLAYER_WELCOME);

        a.send(MSG.GAME_UPDATE, { phase: 'round-complete' });
        host.send(MSG.GAME_UPDATE, { phase: 'waiting' });
        assert.equal((await b.next(MSG.GAME_UPDATE)).phase, 'waiting');

        [a, b, host].forEach(client => client.close());
    });
});

test('resolveStaticPath blocks blocked folders regardless of case', () => {
    const root = path.resolve('/srv/app');
    assert.equal(resolveStaticPath(root, '/SERVER/index.js'), null);
    assert.equal(resolveStaticPath(root, '/Tests/x'), null);
});

test('resolveStaticPath serves only the pages and the folders they load from', () => {
    const root = path.resolve('/srv/app');
    for (const allowed of ['/index.html', '/controller.html', '/watch.html', '/motion-test.html', '/style.css', '/controller.css', '/watch.css', '/ui.js', '/js/net/protocol.js', '/node_modules/three/build/three.module.js']) {
        assert.equal(resolveStaticPath(root, allowed), path.join(root, allowed), allowed);
    }
    for (const blocked of ['/package.json', '/package-lock.json', '/CLAUDE.md', '/index_orig.html', '/script.js', '/docs/plan.md', '/node_modules/ws/index.js', '/node_modules/three/package.json', '/JS/main.js', '/js']) {
        assert.equal(resolveStaticPath(root, blocked), null, blocked);
    }
});

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PAGES = ['index.html', 'controller.html', 'watch.html', 'motion-test.html'];

function localRefs(html) {
    const refs = [
        ...[...html.matchAll(/(?:src|href)="([^"#][^"]*)"/g)].map(match => match[1]),
        ...[...html.matchAll(/"[\w@/-]+":\s*"(\.\/[^"]+)"/g)].map(match => match[1]),
        ...[...html.matchAll(/from\s+['"](\.\/[^'"]+)['"]/g)].map(match => match[1])
    ];
    return refs.filter(ref => !/^[a-z]+:/i.test(ref)).map(ref => ref.replace(/^\.\//, '').split('?')[0]);
}

async function jsFiles(dir) {
    const entries = await readdir(path.join(ROOT, dir), { withFileTypes: true });
    const nested = await Promise.all(entries.map(entry => {
        const relative = `${dir}/${entry.name}`;
        if (entry.isDirectory()) return jsFiles(relative);
        return entry.name.endsWith('.js') ? [relative] : [];
    }));
    return nested.flat();
}

test('every page asset and every relative module import is served', async () => {
    await withServer(async (port) => {
        const refs = new Set();
        for (const page of PAGES) {
            refs.add(page);
            for (const ref of localRefs(await readFile(path.join(ROOT, page), 'utf8'))) refs.add(ref);
        }
        for (const file of ['ui.js', ...await jsFiles('js')]) {
            const source = await readFile(path.join(ROOT, file), 'utf8');
            for (const [, specifier] of source.matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
                refs.add(path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)));
            }
        }
        refs.add('node_modules/three/build/three.core.js');
        for (const ref of refs) {
            assert.equal((await fetch(`http://localhost:${port}/${ref}`)).status, 200, ref);
        }
        assert.equal((await fetch(`http://localhost:${port}/package.json`)).status, 404);
    });
});

test('oversize frame disconnects that client and server keeps serving', async () => {
    await withServer(async (port) => {
        const flood = await connect(port);
        const closed = new Promise(resolve => flood.raw.addEventListener('close', resolve));
        flood.raw.send('x'.repeat(5000));
        await closed;

        const host = await connect(port);
        host.send(MSG.HOST_CREATE, V);
        assert.match((await host.next(MSG.ROOM_CREATED)).code, /^[A-Z]{4}$/);
        host.close();
    });
});

async function roomWithPlayers(port, names) {
    const host = await connect(port);
    host.send(MSG.HOST_CREATE, V);
    const { code } = await host.next(MSG.ROOM_CREATED);
    const phones = [];
    for (const name of names) {
        const phone = await connect(port);
        phone.send(MSG.PLAYER_JOIN, { ...V, code, name });
        phone.welcome = await phone.next(MSG.PLAYER_WELCOME);
        phones.push(phone);
    }
    return { host, code, phones };
}

const shotPayload = (shotId, intent = { power: 0.5 }) => ({ turnId: 't1', shotId, mode: 'classic', intent });

test('a mismatched protocol version is refused with a reload hint', async () => {
    await withServer(async (port) => {
        const host = await connect(port);
        host.send(MSG.HOST_CREATE, { version: 1 });
        assert.equal((await host.next(MSG.ERROR)).code, 'VERSION_MISMATCH');
        host.send(MSG.HOST_CREATE, V);
        const { code } = await host.next(MSG.ROOM_CREATED);

        const phone = await connect(port);
        phone.send(MSG.PLAYER_JOIN, { code, name: 'Old' });
        assert.equal((await phone.next(MSG.ERROR)).code, 'VERSION_MISMATCH');
        [host, phone].forEach(client => client.close());
    });
});

test('invalid shots are rejected at the relay and never reach the host', async () => {
    await withServer(async (port) => {
        const { host, phones: [phone] } = await roomWithPlayers(port, ['Ann']);
        phone.send(MSG.PLAYER_SHOT, shotPayload('bad', null));
        assert.deepEqual(await phone.next(MSG.SHOT_RESULT), { turnId: 't1', shotId: 'bad', status: 'rejected', reason: 'INVALID_SHOT' });

        phone.send(MSG.PLAYER_SHOT, { intent: { power: 0.5 } });
        assert.equal((await phone.next(MSG.ERROR)).code, 'BAD_MESSAGE');

        phone.send(MSG.PLAYER_SHOT, shotPayload('good'));
        assert.equal((await host.next(MSG.PLAYER_SHOT)).shotId, 'good');
        [host, phone].forEach(client => client.close());
    }, { shotCooldownMs: 0 });
});

test('shot results are delivered only to the shooter and duplicates are answered from cache', async () => {
    await withServer(async (port) => {
        const { host, phones: [ann, bob] } = await roomWithPlayers(port, ['Ann', 'Bob']);
        ann.send(MSG.PLAYER_SHOT, shotPayload('s1'));
        await host.next(MSG.PLAYER_SHOT);
        host.send(MSG.SHOT_RESULT, { playerId: ann.welcome.playerId, turnId: 't1', shotId: 's1', status: 'accepted' });
        assert.deepEqual(await ann.next(MSG.SHOT_RESULT), { turnId: 't1', shotId: 's1', status: 'accepted' });

        ann.send(MSG.PLAYER_SHOT, shotPayload('s1'));
        assert.deepEqual(await ann.next(MSG.SHOT_RESULT), { turnId: 't1', shotId: 's1', status: 'accepted' });

        bob.send(MSG.PLAYER_SHOT, shotPayload('b1'));
        assert.equal((await host.next(MSG.PLAYER_SHOT)).shotId, 'b1');

        bob.send(MSG.STATE_REQUEST);
        host.send(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 't2' });
        assert.equal((await bob.next(MSG.GAME_UPDATE)).turnId, 't2');
        assert.equal(bob.raw.readyState, WebSocket.OPEN);
        [host, ann, bob].forEach(client => client.close());
    }, { shotCooldownMs: 0 });
});

test('rate-limited shots get a recoverable rejection', async () => {
    await withServer(async (port) => {
        const { host, phones: [phone] } = await roomWithPlayers(port, ['Ann']);
        phone.send(MSG.PLAYER_SHOT, shotPayload('s1'));
        phone.send(MSG.PLAYER_SHOT, shotPayload('s2'));
        assert.equal((await host.next(MSG.PLAYER_SHOT)).shotId, 's1');
        assert.deepEqual(await phone.next(MSG.SHOT_RESULT), { turnId: 't1', shotId: 's2', status: 'rejected', reason: 'RATE_LIMITED', retryable: true });
        [host, phone].forEach(client => client.close());
    }, { shotCooldownMs: 60_000 });
});

test('a state request returns the cached game update and the last shot result', async () => {
    await withServer(async (port) => {
        const { host, phones: [phone] } = await roomWithPlayers(port, ['Ann']);
        host.send(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 't1' });
        await phone.next(MSG.GAME_UPDATE);
        host.send(MSG.SHOT_RESULT, { playerId: phone.welcome.playerId, turnId: 't1', shotId: 's9', status: 'rejected', reason: 'STALE_TURN' });
        await phone.next(MSG.SHOT_RESULT);

        phone.send(MSG.STATE_REQUEST);
        assert.equal((await phone.next(MSG.GAME_UPDATE)).turnId, 't1');
        assert.deepEqual(await phone.next(MSG.SHOT_RESULT), { turnId: 't1', shotId: 's9', status: 'rejected', reason: 'STALE_TURN' });
        [host, phone].forEach(client => client.close());
    });
});

test('only the host can send shot results and players cannot shoot as the host', async () => {
    await withServer(async (port) => {
        const { host, phones: [ann, bob] } = await roomWithPlayers(port, ['Ann', 'Bob']);
        bob.send(MSG.SHOT_RESULT, { playerId: ann.welcome.playerId, turnId: 't1', shotId: 'x', status: 'accepted' });
        assert.equal((await bob.next(MSG.ERROR)).code, 'BAD_MESSAGE');
        host.send(MSG.PLAYER_SHOT, shotPayload('h1'));
        assert.equal((await host.next(MSG.ERROR)).code, 'BAD_MESSAGE');
        [host, ann, bob].forEach(client => client.close());
    });
});

test('the QR for room ABCD points at the production origin by default', async () => {
    assert.equal(DEFAULT_PUBLIC_ORIGIN, 'https://platinumtee.futurepr0n.com');
    await withServer(async (port) => {
        const host = await connect(port);
        host.send(MSG.HOST_CREATE, V);
        const created = await host.next(MSG.ROOM_CREATED);
        assert.equal(created.publicOrigin, 'https://platinumtee.futurepr0n.com');
        assert.equal(created.lanOnly, false);
        assert.equal(buildJoinUrl({ ...created, code: 'ABCD' }).url, 'https://platinumtee.futurepr0n.com/controller.html?room=ABCD');
        host.close();
    });
});

test('PUBLIC_ORIGIN accepts only an https origin without a path; LAN QR needs an explicit flag', () => {
    assert.deepEqual(resolveJoinConfig({}), { publicOrigin: 'https://platinumtee.futurepr0n.com', lanOnly: false });
    assert.deepEqual(resolveJoinConfig({ PUBLIC_ORIGIN: 'https://staging.example.com' }), { publicOrigin: 'https://staging.example.com', lanOnly: false });
    assert.deepEqual(resolveJoinConfig({ PUBLIC_ORIGIN: 'https://staging.example.com:8443/' }), { publicOrigin: 'https://staging.example.com:8443', lanOnly: false });
    for (const bad of ['http://example.com', 'https://example.com/play', 'https://example.com?x=1', 'https://user:pw@example.com', 'example.com', '']) {
        assert.throws(() => resolveJoinConfig({ PUBLIC_ORIGIN: bad }), /PUBLIC_ORIGIN/, bad);
    }
    assert.deepEqual(resolveJoinConfig({ PLATINUMTEE_LAN_QR: '1' }), { publicOrigin: null, lanOnly: true });
});

test('a LAN-only server labels its join link and sends LAN hosts', async () => {
    await withServer(async (port) => {
        const host = await connect(port);
        host.send(MSG.HOST_CREATE, V);
        const created = await host.next(MSG.ROOM_CREATED);
        assert.equal(created.publicOrigin, null);
        assert.equal(created.lanOnly, true);
        host.close();
    }, { joinConfig: { publicOrigin: null, lanOnly: true } });
});

test('spectators watch, cannot shoot or start, and a fifth named joiner spectates', async () => {
    await withServer(async (port) => {
        const { host, code, phones } = await roomWithPlayers(port, ['Ann', 'Bob', 'Cy', 'Di']);
        const watcher = await connect(port);
        watcher.send(MSG.SPECTATOR_JOIN, { ...V, code });
        assert.deepEqual(await watcher.next(MSG.SPECTATOR_WELCOME), { code, reason: null });
        const state = await watcher.next(MSG.ROOM_STATE);
        assert.equal(state.players.length, 4);
        assert.equal(state.spectators, 1);
        assert.equal(state.captainName, 'Ann');

        const fifth = await connect(port);
        fifth.send(MSG.PLAYER_JOIN, { ...V, code, name: 'Ed' });
        assert.deepEqual(await fifth.next(MSG.SPECTATOR_WELCOME), { code, reason: 'ROOM_FULL' });

        watcher.send(MSG.PLAYER_SHOT, shotPayload('w1'));
        assert.equal((await watcher.next(MSG.ERROR)).code, 'BAD_MESSAGE');
        watcher.send(MSG.ROOM_START);
        assert.equal((await watcher.next(MSG.ERROR)).code, 'NOT_CAPTAIN');

        host.send(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 't1' });
        assert.equal((await watcher.next(MSG.GAME_UPDATE)).turnId, 't1');

        host.close();
        await watcher.next(MSG.ROOM_CLOSED);
        [watcher, fifth, ...phones].forEach(client => client.close());
    });
});

test('only the captain starts the round, once, and late named joins spectate', async () => {
    await withServer(async (port) => {
        const { host, code, phones: [ann, bob] } = await roomWithPlayers(port, ['Ann', 'Bob']);
        bob.send(MSG.ROOM_START);
        assert.equal((await bob.next(MSG.ERROR)).code, 'NOT_CAPTAIN');

        ann.send(MSG.ROOM_START);
        await host.next(MSG.ROOM_START);
        host.send(MSG.ROOM_STARTED);
        let state = await bob.next(MSG.ROOM_STATE);
        while (state.phase !== 'playing') state = await bob.next(MSG.ROOM_STATE);

        host.send(MSG.ROOM_START);
        assert.equal((await host.next(MSG.ERROR)).code, 'ALREADY_STARTED');

        const late = await connect(port);
        late.send(MSG.PLAYER_JOIN, { ...V, code, name: 'Cy' });
        assert.deepEqual(await late.next(MSG.SPECTATOR_WELCOME), { code, reason: 'ROUND_STARTED' });
        [host, ann, bob, late].forEach(client => client.close());
    });
});

test('the host-screen start goes through the same server check', async () => {
    await withServer(async (port) => {
        const host = await connect(port);
        host.send(MSG.HOST_CREATE, V);
        const { code } = await host.next(MSG.ROOM_CREATED);
        host.send(MSG.ROOM_START);
        assert.equal((await host.next(MSG.ERROR)).code, 'NO_PLAYERS');

        const phone = await connect(port);
        phone.send(MSG.PLAYER_JOIN, { ...V, code, name: 'Ann' });
        await phone.next(MSG.PLAYER_WELCOME);
        host.send(MSG.ROOM_START);
        await host.next(MSG.ROOM_START);
        host.send(MSG.ROOM_STARTED);
        let state = await phone.next(MSG.ROOM_STATE);
        while (state.phase !== 'playing') state = await phone.next(MSG.ROOM_STATE);
        [host, phone].forEach(client => client.close());
    });
});

test('a spectator who registers a name in the lobby is promoted, and modes reach the host roster', async () => {
    await withServer(async (port) => {
        const host = await connect(port);
        host.send(MSG.HOST_CREATE, V);
        const { code } = await host.next(MSG.ROOM_CREATED);
        const phone = await connect(port);
        phone.send(MSG.SPECTATOR_JOIN, { ...V, code });
        await phone.next(MSG.SPECTATOR_WELCOME);

        phone.send(MSG.PLAYER_JOIN, { ...V, code, name: 'Ann' });
        const welcome = await phone.next(MSG.PLAYER_WELCOME);
        phone.send(MSG.PLAYER_MODE, { mode: 'classic' });
        let roster = await host.next(MSG.ROOM_PLAYERS);
        while (roster.players[0]?.mode !== 'classic') roster = await host.next(MSG.ROOM_PLAYERS);
        assert.deepEqual(roster.players, [{ id: welcome.playerId, name: 'Ann', connected: true, captain: true, mode: 'classic' }]);

        phone.send(MSG.PLAYER_MODE, { mode: 'cheat' });
        assert.equal((await phone.next(MSG.ERROR)).code, 'BAD_MESSAGE');
        [host, phone].forEach(client => client.close());
    });
});

const holePayload = (seed, balls = []) => ({
    seed,
    hole: 1,
    par: 4,
    yards: 320,
    tee: { x: 0, y: 0.1, z: 0 },
    holePosition: { x: 2, y: 0, z: -160 },
    balls
});
const ballPayload = (seq, playerId, extra = {}) => ({ seq, t: seq * 66, playerId, x: 1, y: 2, z: -seq, ...extra });

test('watchers receive the host hole, ball and camera stream; late joiners get the cached hole and rests', async () => {
    await withServer(async (port) => {
        const { host, code, phones: [ann, bob] } = await roomWithPlayers(port, ['Ann', 'Bob']);
        const annId = ann.welcome.playerId;
        const bobId = bob.welcome.playerId;
        const tee = { x: 0, y: 0.1, z: 0 };

        host.send(MSG.GAME_HOLE, holePayload(1234, [{ playerId: annId, ...tee }, { playerId: bobId, ...tee }]));
        assert.equal((await bob.next(MSG.GAME_HOLE)).seed, 1234);
        host.send(MSG.GAME_CAMERA, { mode: 'flight', playerId: annId });
        assert.deepEqual(await bob.next(MSG.GAME_CAMERA), { mode: 'flight', playerId: annId });
        host.send(MSG.GAME_BALL, ballPayload(1, annId));
        assert.deepEqual(await bob.next(MSG.GAME_BALL), ballPayload(1, annId));
        host.send(MSG.GAME_BALL, ballPayload(2, annId, { rest: true }));
        assert.equal((await ann.next(MSG.GAME_BALL)).seq, 1);
        assert.equal((await ann.next(MSG.GAME_BALL)).rest, true);

        const watcher = await connect(port);
        watcher.send(MSG.SPECTATOR_JOIN, { ...V, code });
        await watcher.next(MSG.SPECTATOR_WELCOME);
        const cachedHole = await watcher.next(MSG.GAME_HOLE);
        assert.equal(cachedHole.seed, 1234);
        assert.equal(cachedHole.balls.length, 2);
        assert.deepEqual(await watcher.next(MSG.GAME_BALL), ballPayload(2, annId, { rest: true }));
        assert.equal((await watcher.next(MSG.GAME_CAMERA)).mode, 'flight');

        bob.close();
        const rejoin = await connect(port);
        rejoin.send(MSG.PLAYER_REJOIN, { ...V, code, token: bob.welcome.token });
        await rejoin.next(MSG.PLAYER_WELCOME);
        assert.equal((await rejoin.next(MSG.GAME_HOLE)).seed, 1234);
        assert.equal((await rejoin.next(MSG.GAME_BALL)).playerId, annId);

        host.send(MSG.GAME_HOLE, { ...holePayload(99), hole: 2 });
        await watcher.next(MSG.GAME_HOLE);
        const nextJoiner = await connect(port);
        nextJoiner.send(MSG.SPECTATOR_JOIN, { ...V, code });
        assert.equal((await nextJoiner.next(MSG.GAME_HOLE)).hole, 2);
        nextJoiner.send(MSG.STATE_REQUEST);
        assert.equal((await nextJoiner.next(MSG.GAME_HOLE)).seed, 99);
        assert.equal(nextJoiner.raw.readyState, WebSocket.OPEN);
        await new Promise(resolve => setTimeout(resolve, 50));
        assert.equal((await Promise.race([nextJoiner.next(MSG.GAME_BALL), Promise.resolve('none')])), 'none');

        [host, ann, rejoin, watcher, nextJoiner].forEach(client => client.close());
    });
});

test('only the host may send game:hole, game:ball and game:camera, and only valid ones are relayed', async () => {
    await withServer(async (port) => {
        const { host, code, phones: [ann, bob] } = await roomWithPlayers(port, ['Ann', 'Bob']);
        const annId = ann.welcome.playerId;
        const watcher = await connect(port);
        watcher.send(MSG.SPECTATOR_JOIN, { ...V, code });
        await watcher.next(MSG.SPECTATOR_WELCOME);

        ann.send(MSG.GAME_HOLE, holePayload(666));
        assert.equal((await ann.next(MSG.ERROR)).code, 'BAD_MESSAGE');
        ann.send(MSG.GAME_BALL, ballPayload(1, annId));
        assert.equal((await ann.next(MSG.ERROR)).code, 'BAD_MESSAGE');
        watcher.send(MSG.GAME_CAMERA, { mode: 'tee' });
        assert.equal((await watcher.next(MSG.ERROR)).code, 'BAD_MESSAGE');
        watcher.send(MSG.PLAYER_SHOT, shotPayload('w1'));
        assert.equal((await watcher.next(MSG.ERROR)).code, 'BAD_MESSAGE');

        for (const bad of [
            { ...holePayload(1), seed: -1 },
            { ...holePayload(1), tee: { x: 'a', y: 0, z: 0 } },
            holePayload(1, Array.from({ length: 9 }, (_, i) => ({ playerId: `p${i}`, x: 0, y: 0, z: 0 })))
        ]) {
            host.send(MSG.GAME_HOLE, bad);
            assert.equal((await host.next(MSG.ERROR)).code, 'BAD_MESSAGE');
        }
        host.send(MSG.GAME_BALL, { ...ballPayload(1, annId), x: 1e9 });
        assert.equal((await host.next(MSG.ERROR)).code, 'BAD_MESSAGE');
        host.send(MSG.GAME_CAMERA, { mode: 'orbit' });
        assert.equal((await host.next(MSG.ERROR)).code, 'BAD_MESSAGE');

        host.send(MSG.GAME_HOLE, { ...holePayload(7), extra: 'x'.repeat(100) });
        const relayed = await bob.next(MSG.GAME_HOLE);
        assert.equal(relayed.seed, 7);
        assert.equal(relayed.extra, undefined);
        assert.equal((await watcher.next(MSG.GAME_HOLE)).seed, 7);

        [host, ann, bob, watcher].forEach(client => client.close());
    });
});

test('ball samples are dropped for a backed-up socket but rest samples are always sent', () => {
    assert.equal(shouldSendBall({ bufferedAmount: 0 }, { rest: false }), true);
    assert.equal(shouldSendBall({ bufferedAmount: 1 << 20 }, {}), false);
    assert.equal(shouldSendBall({ bufferedAmount: 1 << 20 }, { rest: true }), true);
});

test('a socket backed up past the outbound limit is terminated instead of queueing more', () => {
    const socket = { OPEN: 1, readyState: 1, bufferedAmount: 0, sent: [], terminated: false };
    socket.send = data => socket.sent.push(data);
    socket.terminate = () => { socket.terminated = true; };

    assert.equal(sendIfWritable(socket, 'a', 1024), true);
    socket.bufferedAmount = 2048;
    assert.equal(sendIfWritable(socket, 'b', 1024), false);
    assert.deepEqual(socket.sent, ['a']);
    assert.equal(socket.terminated, true);
});

test('a connection that exceeds its message budget is closed with 1008; the budget refills over time', async () => {
    let clock = 0;
    await withServer(async (port) => {
        const steady = await connect(port);
        for (let i = 0; i < 3; i++) steady.send(MSG.STATE_REQUEST);
        for (let i = 0; i < 3; i++) await steady.next(MSG.ERROR);
        clock += 1000;
        steady.send(MSG.PLAYER_MODE, { mode: 'classic' });
        assert.equal((await steady.next(MSG.ERROR)).code, 'BAD_MESSAGE');

        const flood = await connect(port);
        for (let i = 0; i < 4; i++) flood.send(MSG.STATE_REQUEST);
        assert.equal(await flood.closed, 1008);
        assert.equal(steady.raw.readyState, WebSocket.OPEN);
        steady.close();
    }, { rateLimit: { perSecond: 1, burst: 3 }, now: () => clock });
});

test('state requests are answered at most once a second per connection', async () => {
    let clock = 10_000;
    await withServer(async (port) => {
        const { host, phones: [phone] } = await roomWithPlayers(port, ['Ann']);
        host.send(MSG.GAME_UPDATE, { phase: 'waiting' });
        await phone.next(MSG.GAME_UPDATE);

        phone.send(MSG.STATE_REQUEST);
        phone.send(MSG.STATE_REQUEST);
        phone.send(MSG.PLAYER_MODE, { mode: 'cheat' });
        await phone.next(MSG.ERROR);
        assert.equal(phone.queued(MSG.GAME_UPDATE), 1);

        clock += 1000;
        phone.send(MSG.STATE_REQUEST);
        phone.send(MSG.PLAYER_MODE, { mode: 'cheat' });
        await phone.next(MSG.ERROR);
        assert.equal(phone.queued(MSG.GAME_UPDATE), 2);
        [host, phone].forEach(client => client.close());
    }, { now: () => clock });
});

test('ball samples are accepted only for players in the room and rest balls stay capped at the player limit', async () => {
    const registry = new RoomRegistry({ maxPlayers: 1 });
    await withServer(async (port) => {
        const { host, code, phones: [ann] } = await roomWithPlayers(port, ['Ann']);
        const annId = ann.welcome.playerId;

        host.send(MSG.GAME_BALL, ballPayload(1, 'stranger', { rest: true }));
        assert.equal((await host.next(MSG.ERROR)).code, 'BAD_MESSAGE');
        host.send(MSG.GAME_BALL, ballPayload(2, annId, { rest: true }));
        await ann.next(MSG.GAME_BALL);

        ann.close();
        let roster = await host.next(MSG.ROOM_PLAYERS);
        while (roster.players[0]?.connected) roster = await host.next(MSG.ROOM_PLAYERS);
        const bob = await connect(port);
        bob.send(MSG.PLAYER_JOIN, { ...V, code, name: 'Bob' });
        const bobId = (await bob.next(MSG.PLAYER_WELCOME)).playerId;
        host.send(MSG.GAME_BALL, ballPayload(3, bobId, { rest: true }));
        await bob.next(MSG.GAME_BALL);
        assert.deepEqual([...registry.findRoom(code).restBalls.keys()], [bobId]);

        host.send(MSG.GAME_HOLE, holePayload(5, [{ playerId: bobId, x: 0, y: 0, z: 0 }, { playerId: 'ghost', x: 1, y: 0, z: 0 }]));
        assert.deepEqual((await bob.next(MSG.GAME_HOLE)).balls.map(ball => ball.playerId), [bobId]);
        host.send(MSG.GAME_BALL, ballPayload(4, bobId, { rest: true }));
        await bob.next(MSG.GAME_BALL);

        const watcher = await connect(port);
        watcher.send(MSG.SPECTATOR_JOIN, { ...V, code });
        await watcher.next(MSG.GAME_HOLE);
        assert.equal((await watcher.next(MSG.GAME_BALL)).playerId, bobId);
        watcher.send(MSG.PLAYER_MODE, { mode: 'cheat' });
        await watcher.next(MSG.ERROR);
        assert.equal(watcher.queued(MSG.GAME_BALL), 0);
        assert.equal(registry.findRoom(code).restBalls.size, 1);
        [host, bob, watcher].forEach(client => client.close());
    }, { registry });
});

test('heartbeat terminates sockets that stop answering pings and keeps live ones', async () => {
    await withServer(async (port) => {
        const live = await connect(port);
        const silent = new NodeWebSocket(`ws://localhost:${port}/ws`, { autoPong: false });
        await new Promise(resolve => silent.on('open', resolve));
        const silentClosed = new Promise(resolve => silent.on('close', resolve));

        await silentClosed;
        await new Promise(resolve => setTimeout(resolve, 60));
        assert.equal(live.raw.readyState, WebSocket.OPEN);
        live.close();
    }, { heartbeatMs: 20 });
});

test('room creation stops at the server cap', async () => {
    await withServer(async (port) => {
        const first = await connect(port);
        first.send(MSG.HOST_CREATE, V);
        await first.next(MSG.ROOM_CREATED);
        const second = await connect(port);
        second.send(MSG.HOST_CREATE, V);
        assert.equal((await second.next(MSG.ERROR)).code, 'SERVER_FULL');
        [first, second].forEach(client => client.close());
    }, { maxRooms: 1 });
});

test('a connection that keeps guessing room codes is closed', async () => {
    await withServer(async (port) => {
        const guesser = await connect(port);
        guesser.send(MSG.PLAYER_JOIN, { ...V, code: 'ZZZZ', name: 'Eve' });
        guesser.send(MSG.SPECTATOR_JOIN, { ...V, code: 'ZZZY' });
        assert.equal((await guesser.next(MSG.ERROR)).code, 'ROOM_NOT_FOUND');
        assert.equal((await guesser.next(MSG.ERROR)).code, 'ROOM_NOT_FOUND');
        assert.equal(guesser.raw.readyState, WebSocket.OPEN);
        guesser.send(MSG.PLAYER_REJOIN, { ...V, code: 'ZZZX', token: 'x' });
        assert.equal(await guesser.closed, 1008);
    }, { maxFailedJoins: 3 });
});

test('the room stays in the lobby until the host confirms the start', async () => {
    await withServer(async (port) => {
        const { host, code, phones: [ann, bob] } = await roomWithPlayers(port, ['Ann', 'Bob']);
        ann.send(MSG.ROOM_START);
        await host.next(MSG.ROOM_START);
        ann.send(MSG.ROOM_START);
        assert.equal((await ann.next(MSG.ERROR)).code, 'START_PENDING');
        bob.send(MSG.ROOM_STARTED);
        assert.equal((await bob.next(MSG.ERROR)).code, 'BAD_MESSAGE');

        host.send(MSG.ROOM_START_FAILED);
        assert.equal((await ann.next(MSG.ERROR)).code, 'START_FAILED');
        const cy = await connect(port);
        cy.send(MSG.PLAYER_JOIN, { ...V, code, name: 'Cy' });
        await cy.next(MSG.PLAYER_WELCOME);

        ann.send(MSG.ROOM_START);
        await host.next(MSG.ROOM_START);
        host.send(MSG.ROOM_STARTED);
        let state = await cy.next(MSG.ROOM_STATE);
        while (state.phase !== 'playing') state = await cy.next(MSG.ROOM_STATE);
        host.send(MSG.ROOM_STARTED);
        assert.equal((await host.next(MSG.ERROR)).code, 'BAD_MESSAGE');
        [host, ann, bob, cy].forEach(client => client.close());
    });
});

test('host game updates are cleaned before they are relayed or cached; invalid ones are refused', async () => {
    await withServer(async (port) => {
        const { host, phones: [ann] } = await roomWithPlayers(port, ['Ann']);
        const standing = { id: 'a1', name: 'Ann', connected: true, mode: 'classic', strokes: 2, total: 5, toPar: 1 };
        for (const bad of [
            { phase: 'forged' },
            { phase: 'aiming', hole: 'x' },
            { phase: 'aiming', standings: 'nope' },
            { phase: 'aiming', standings: Array.from({ length: 9 }, () => standing) },
            { phase: 'aiming', standings: [{ ...standing, name: 7 }] },
            { phase: 'aiming', turnPlayerName: { evil: true } }
        ]) {
            host.send(MSG.GAME_UPDATE, bad);
            assert.equal((await host.next(MSG.ERROR)).code, 'BAD_MESSAGE', JSON.stringify(bad));
        }

        host.send(MSG.GAME_UPDATE, {
            phase: 'aiming',
            hole: 1,
            par: 4,
            turnId: 't1',
            turnPlayerId: 'a1',
            turnPlayerName: 'N'.repeat(100),
            club: 'driver',
            swingKind: 'driver',
            yardsRemaining: null,
            standings: [{ ...standing, extra: 'x' }],
            pad: 'x'.repeat(2000)
        });
        const relayed = await ann.next(MSG.GAME_UPDATE);
        assert.equal(relayed.pad, undefined);
        assert.equal(relayed.turnPlayerName.length, 32);
        assert.deepEqual(relayed.standings, [standing]);
        assert.equal(relayed.yardsRemaining, null);

        ann.send(MSG.STATE_REQUEST);
        assert.deepEqual(await ann.next(MSG.GAME_UPDATE), relayed);
        [host, ann].forEach(client => client.close());
    });
});

test('a shot result reason must be a string to be relayed', async () => {
    await withServer(async (port) => {
        const { host, phones: [ann] } = await roomWithPlayers(port, ['Ann']);
        host.send(MSG.SHOT_RESULT, { playerId: ann.welcome.playerId, turnId: 't1', shotId: 's1', status: 'rejected', reason: ['STALE_TURN'] });
        assert.deepEqual(await ann.next(MSG.SHOT_RESULT), { turnId: 't1', shotId: 's1', status: 'rejected' });
        [host, ann].forEach(client => client.close());
    });
});

test('only the current shooter can preview an aim; watchers and late joiners see it until the turn changes', async () => {
    await withServer(async (port) => {
        const { host, code, phones: [ann, bob] } = await roomWithPlayers(port, ['Ann', 'Bob']);
        const annId = ann.welcome.playerId;
        const update = turnId => ({ phase: 'aiming', turnId, turnPlayerId: annId, standings: [] });
        host.send(MSG.GAME_UPDATE, update('t1'));
        await ann.next(MSG.GAME_UPDATE);

        bob.send(MSG.PLAYER_AIM, { turnId: 't1', aim: 9 });
        bob.send(MSG.PLAYER_AIM, { turnId: 't1', aim: 'left' });
        assert.equal((await bob.next(MSG.ERROR)).code, 'BAD_MESSAGE');
        ann.send(MSG.PLAYER_AIM, { turnId: 't1', aim: -8, playerId: 'forged' });
        const aim = { turnId: 't1', playerId: annId, aim: -8 };
        assert.deepEqual(await host.next(MSG.PLAYER_AIM), aim);

        bob.send(MSG.GAME_AIM, aim);
        assert.equal((await bob.next(MSG.ERROR)).code, 'BAD_MESSAGE');
        host.send(MSG.GAME_AIM, aim);
        assert.deepEqual(await bob.next(MSG.GAME_AIM), aim);

        const watcher = await connect(port);
        watcher.send(MSG.SPECTATOR_JOIN, { ...V, code });
        assert.deepEqual(await watcher.next(MSG.GAME_AIM), aim);

        host.send(MSG.GAME_UPDATE, update('t2'));
        await watcher.next(MSG.GAME_UPDATE);
        await watcher.next(MSG.GAME_UPDATE);
        const late = await connect(port);
        late.send(MSG.SPECTATOR_JOIN, { ...V, code });
        await late.next(MSG.GAME_UPDATE);
        host.send(MSG.GAME_AIM, { ...aim, turnId: 't2', aim: 3 });
        assert.equal((await late.next(MSG.GAME_AIM)).aim, 3, 'the old turn\'s aim was not replayed');
    });
});

test('club choices reach the host only from the current shooter, with the server-known player id', async () => {
    await withServer(async (port) => {
        const { host, phones: [ann, bob] } = await roomWithPlayers(port, ['Ann', 'Bob']);
        const annId = ann.welcome.playerId;
        host.send(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 't1', turnPlayerId: annId, standings: [] });
        await ann.next(MSG.GAME_UPDATE);
        bob.send(MSG.PLAYER_CLUB, { turnId: 't1', club: 'putter' });
        bob.send(MSG.PLAYER_CLUB, { turnId: 't1', club: 7 });
        assert.equal((await bob.next(MSG.ERROR)).code, 'BAD_MESSAGE');
        ann.send(MSG.PLAYER_CLUB, { turnId: 't1', club: 'iron7', playerId: 'forged' });
        assert.deepEqual(await host.next(MSG.PLAYER_CLUB), { playerId: annId, turnId: 't1', club: 'iron7' });

        ann.send(MSG.PLAYER_CLUB, { turnId: 't1', club: 'iron9' });
        await new Promise(resolve => setTimeout(resolve, 80));
        ann.send(MSG.PLAYER_CLUB, { turnId: 't1', club: 'putter' });
        assert.equal((await host.next(MSG.PLAYER_CLUB)).club, 'putter', 'a change inside the cooldown is dropped');
    });
});

test('a signature reaches everyone, latecomers too, and a broken one is dropped', async () => {
    await withServer(async (port) => {
        const { host, code, phones: [ann] } = await roomWithPlayers(port, ['Ann']);
        const bob = await connect(port);
        bob.send(MSG.PLAYER_JOIN, { ...V, code, name: 'Bob', signature: '0A00F9.1zz' });
        const { playerId } = await bob.next(MSG.PLAYER_WELCOME);
        assert.deepEqual(await ann.next(MSG.PLAYER_SIGNATURE), { playerId, signature: '0A00F9.1zz' });
        const eve = await connect(port);
        eve.send(MSG.PLAYER_JOIN, { ...V, code, name: 'Eve', signature: '<svg onload=x>' });
        await eve.next(MSG.PLAYER_WELCOME);
        assert.equal((await eve.next(MSG.PLAYER_SIGNATURE)).playerId, playerId, 'only the good one');
        assert.ok(host);
    });
});

test('the fly button reaches the host only from the current shooter', async () => {
    await withServer(async (port) => {
        const { host, phones: [ann, bob] } = await roomWithPlayers(port, ['Ann', 'Bob']);
        const annId = ann.welcome.playerId;
        host.send(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 't1', turnPlayerId: annId, standings: [] });
        await ann.next(MSG.GAME_UPDATE);
        bob.send(MSG.PLAYER_LOOK, { turnId: 't1', held: true });
        bob.send(MSG.PLAYER_LOOK, { turnId: 't1', held: 'yes' });
        assert.equal((await bob.next(MSG.ERROR)).code, 'BAD_MESSAGE');
        ann.send(MSG.PLAYER_LOOK, { turnId: 't1', held: true });
        assert.deepEqual(await host.next(MSG.PLAYER_LOOK), { playerId: annId, turnId: 't1', held: true });
    });
});

test('the flag choice reaches the host only from the current shooter', async () => {
    await withServer(async (port) => {
        const { host, phones: [ann, bob] } = await roomWithPlayers(port, ['Ann', 'Bob']);
        const annId = ann.welcome.playerId;
        host.send(MSG.GAME_UPDATE, { phase: 'aiming', turnId: 't1', turnPlayerId: annId, flag: { isIn: false, canChoose: true }, standings: [] });
        assert.deepEqual((await ann.next(MSG.GAME_UPDATE)).flag, { isIn: false, canChoose: true });
        bob.send(MSG.PLAYER_FLAG, { turnId: 't1', isIn: false });
        ann.send(MSG.PLAYER_FLAG, { turnId: 't1', isIn: true });
        assert.deepEqual(await host.next(MSG.PLAYER_FLAG), { playerId: annId, turnId: 't1', isIn: true });
    });
});

test('swing recordings from players reach the log until it is full, and nobody else sees them', async () => {
    const lines = [];
    const trace = (id, extra = {}) => ({ id, part: 1, parts: 1, kind: 'iron', outcome: 'hit', rows: [[0, 1, 2, 3, 4, 5, 6]], ...extra });
    await withServer(async (port) => {
        const { host, phones: [phone] } = await roomWithPlayers(port, ['Ann']);
        phone.send(MSG.SWING_TRACE, trace('a'));
        phone.send(MSG.SWING_TRACE, trace('b', { rows: 'x' }));
        phone.send(MSG.SWING_TRACE, trace('c'));
        phone.send(MSG.SWING_TRACE, trace('d'));
        phone.send(MSG.PLAYER_SHOT, shotPayload('s'));
        await host.next(MSG.PLAYER_SHOT);
        host.send(MSG.SWING_TRACE, trace('e'));
        assert.equal((await host.next(MSG.ERROR)).code, 'BAD_MESSAGE');
        assert.equal(host.queued(MSG.SWING_TRACE), 0);
        [host, phone].forEach(client => client.close());
    }, { log: line => lines.push(line), maxTraceBytes: 120 });
    const traces = lines.filter(line => line.startsWith('Trace'));
    assert.deepEqual(traces.map(line => JSON.parse(line.slice(6)).id), ['a', 'c']);
});

test('after a round only the captain can choose what is next, and a reopened room takes new players', async () => {
    await withServer(async (port) => {
        const { host, phones: [ann, bob], code } = await roomWithPlayers(port, ['Ann', 'Bob']);
        ann.send(MSG.ROOM_START);
        await host.next(MSG.ROOM_START);
        host.send(MSG.ROOM_STARTED);
        const next = { action: 'course', courseId: 'old-cape', holes: 3 };
        ann.send(MSG.ROOM_NEXT, next); // Too early
        const update = phase => ({ phase, hole: 1, par: 4, turnId: null, turnPlayerId: null, turnPlayerName: null, club: null, swingKind: null, yardsRemaining: null, standings: [] });
        host.send(MSG.GAME_UPDATE, update('round-complete'));
        await ann.next(MSG.GAME_UPDATE);
        await bob.next(MSG.GAME_UPDATE);
        bob.send(MSG.ROOM_NEXT, { action: 'more', holes: 3 });
        bob.send(MSG.PLAYER_MODE, { mode: 'classic' });
        await host.next(MSG.ROOM_PLAYERS);
        ann.send(MSG.ROOM_NEXT, next);
        assert.deepEqual(await host.next(MSG.ROOM_NEXT), next);
        assert.equal(host.queued(MSG.ROOM_NEXT), 0);
        ann.send(MSG.ROOM_REOPENED);
        assert.equal((await ann.next(MSG.ERROR)).code, 'BAD_MESSAGE');
        host.send(MSG.ROOM_REOPENED);
        host.send(MSG.GAME_UPDATE, update('lobby'));
        await ann.next(MSG.GAME_UPDATE);
        const late = await connect(port);
        late.send(MSG.PLAYER_JOIN, { ...V, code, name: 'Cat' });
        assert.equal((await late.next(MSG.PLAYER_WELCOME)).name, 'Cat');
        ann.send(MSG.ROOM_START);
        await host.next(MSG.ROOM_START);
        [host, ann, bob, late].forEach(client => client.close());
    });
});
