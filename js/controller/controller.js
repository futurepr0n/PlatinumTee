import { ControllerClient } from './ControllerClient.js';
import { interpretTrackballGesture } from '../shotControls/TrackballGesture.js';

const RECONNECT_DELAY_MS = 1500;
const ERROR_TEXT = {
    ROOM_NOT_FOUND: 'No room with that code.',
    ROOM_FULL: 'That room is full.',
    INVALID_NAME: 'Please enter a name.',
    INVALID_TOKEN: 'Your previous seat expired. Join again.'
};
const SHOT_TEXT = {
    NOT_YOUR_TURN: 'Not your turn.',
    STALE_TURN: 'That swing was for an earlier turn.',
    NOT_AIMING: 'The ball is not ready yet.',
    NOT_READY: 'The ball is not ready yet.',
    RATE_LIMITED: 'Too fast. Swing again.',
    INVALID_SHOT: 'Swing not recognized. Try again.'
};
const PHASE_TEXT = {
    lobby: 'Waiting for the host to start…',
    waiting: 'Waiting for players to reconnect…',
    'hole-complete': 'Hole complete!',
    'round-complete': 'Round complete!'
};

const els = {
    form: document.getElementById('join-form'),
    room: document.getElementById('room-input'),
    name: document.getElementById('name-input'),
    error: document.getElementById('join-error'),
    play: document.getElementById('play'),
    turn: document.getElementById('turn-status'),
    pad: document.getElementById('swipe-pad'),
    standings: document.getElementById('standings'),
    connection: document.getElementById('connection-status'),
    reload: document.getElementById('reload-button')
};

function safeStorage() {
    try {
        return window.localStorage;
    } catch {
        return null;
    }
}

const client = new ControllerClient({ storage: safeStorage(), onChange: render });
els.room.value = new URLSearchParams(window.location.search).get('room') ?? '';

function turnText(state) {
    const { update, shot } = state;
    if (shot?.status === 'rejected' && client.isMyTurn()) return `${SHOT_TEXT[shot.reason] ?? 'Shot not taken.'} Your shot!`;
    if (client.isMyTurn()) return 'Your shot!';
    if (shot?.status === 'pending' && shot.turnId === update?.turnId) return 'Sending shot…';
    if (!update) return PHASE_TEXT.lobby;
    if (update.phase === 'in-flight') return `${update.turnPlayerName ?? 'Ball'} in flight…`;
    if (update.phase === 'aiming') return `Waiting for ${update.turnPlayerName}`;
    return PHASE_TEXT[update.phase] ?? '';
}

function render(state) {
    els.form.hidden = state.status !== 'joining';
    els.play.hidden = state.status !== 'joined';
    els.error.textContent = state.error ? ERROR_TEXT[state.error] ?? 'Could not join.' : '';
    els.connection.textContent = {
        connecting: 'Connecting…',
        reconnecting: 'Reconnecting…',
        closed: 'The host closed the room.',
        outdated: 'PlatinumTee was updated. Reload to keep playing.'
    }[state.status] ?? '';
    els.reload.hidden = state.status !== 'outdated';

    els.turn.textContent = turnText(state);
    els.pad.classList.toggle('active', client.isMyTurn());
    els.standings.replaceChildren(...(state.update?.standings ?? []).map((player) => {
        const item = document.createElement('li');
        item.textContent = `${player.name}: ${player.total} (${player.toPar >= 0 ? '+' : ''}${player.toPar})`;
        return item;
    }));
}

function connect() {
    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(`${protocol}://${window.location.host}/ws`);
    client.attach({ send: data => socket.readyState === WebSocket.OPEN && socket.send(data) });

    socket.addEventListener('open', () => client.handleOpen());
    socket.addEventListener('message', event => client.handleMessage(event.data));
    socket.addEventListener('close', () => {
        client.handleDisconnect();
        if (client.state.status !== 'closed' && client.state.status !== 'outdated') setTimeout(connect, RECONNECT_DELAY_MS);
    });
}

els.reload.addEventListener('click', () => window.location.reload());

els.form.addEventListener('submit', (event) => {
    event.preventDefault();
    client.join(els.room.value, els.name.value);
});

let points = [];
let activePointerId = null;
els.pad.addEventListener('pointerdown', (event) => {
    if (activePointerId !== null || !client.isMyTurn()) return;
    activePointerId = event.pointerId;
    els.pad.setPointerCapture(event.pointerId);
    points = [{ x: event.clientX, y: event.clientY, t: event.timeStamp }];
});
els.pad.addEventListener('pointermove', (event) => {
    if (event.pointerId !== activePointerId || !points.length) return;
    points.push({ x: event.clientX, y: event.clientY, t: event.timeStamp });
});
els.pad.addEventListener('pointerup', (event) => {
    if (event.pointerId !== activePointerId) return;
    const result = interpretTrackballGesture(points);
    points = [];
    activePointerId = null;
    if (result.valid) client.sendShot(result.intent, 'trackball');
});
els.pad.addEventListener('pointercancel', (event) => {
    if (event.pointerId !== activePointerId) return;
    points = [];
    activePointerId = null;
});

render(client.state);
connect();
