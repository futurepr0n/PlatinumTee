// watchPage.js - watch.html?room=CODE: join as a spectator and show the round full screen
import { MSG, PROTOCOL_VERSION, encode, decode, normalizeRoomCode } from '../net/protocol.js';
import { WatchMount } from './WatchMount.js';

const RECONNECT_DELAY_MS = 1500;
const ERROR_TEXT = {
    ROOM_NOT_FOUND: 'No room with that code.',
    SPECTATORS_FULL: 'Too many people are watching this room.',
    VERSION_MISMATCH: 'PlatinumTee was updated. Reload to watch.'
};
const FINAL_ERRORS = new Set(Object.keys(ERROR_TEXT));

const els = {
    full: document.getElementById('watch-full'),
    form: document.getElementById('watch-join'),
    code: document.getElementById('watch-code'),
    status: document.getElementById('watch-status')
};

const code = normalizeRoomCode(new URLSearchParams(window.location.search).get('room') ?? '');
const watch = new WatchMount(els.full);
let stopped = false;

function setStatus(text) {
    els.status.textContent = text;
}

function connect() {
    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(`${protocol}://${window.location.host}/ws`);

    socket.addEventListener('open', () => socket.send(encode(MSG.SPECTATOR_JOIN, { code, version: PROTOCOL_VERSION })));
    socket.addEventListener('message', (event) => {
        const message = decode(event.data);
        if (!message) return;
        if (message.type === MSG.SPECTATOR_WELCOME) {
            setStatus('');
            watch.mount();
        } else if (message.type === MSG.ROOM_CLOSED) {
            stopped = true;
            setStatus('The host closed the room.');
        } else if (message.type === MSG.ERROR && FINAL_ERRORS.has(message.payload.code)) {
            stopped = true;
            setStatus(ERROR_TEXT[message.payload.code]);
        }
        watch.handle(message.type, message.payload);
    });
    socket.addEventListener('close', () => {
        if (stopped) return;
        setStatus('Reconnecting…');
        setTimeout(connect, RECONNECT_DELAY_MS);
    });
}

if (code) {
    connect();
} else {
    setStatus('');
    els.form.hidden = false;
    els.form.addEventListener('submit', (event) => {
        event.preventDefault();
        const entered = normalizeRoomCode(els.code.value);
        if (entered) window.location.assign(`watch.html?room=${entered}`);
        else setStatus('Room codes are four letters.');
    });
}
