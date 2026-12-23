// watchPage.js - watch.html?room=CODE: join as a spectator and show the round full screen
import { MSG, PROTOCOL_VERSION, encode, decode, normalizeRoomCode } from '../net/protocol.js';
import { buildJoinUrl, siteOf } from '../net/joinUrl.js';
import { drawQr } from '../ui/LobbyPanel.js';
import { isTelevision } from '../looks/preference.js';
import { readTvLayout, wantsTvLayout } from '../ui/tvMenu.js';
import { showResults } from '../ui/RoundEnd.js';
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
    status: document.getElementById('watch-status'),
    results: document.getElementById('watch-results'),
    invite: document.getElementById('watch-invite')
};

const code = normalizeRoomCode(new URLSearchParams(window.location.search).get('room') ?? '');
const watch = new WatchMount(els.full);
let stopped = false;

function setStatus(text) {
    els.status.textContent = text;
}

/** Lets phones in this room join while the round has yet to start */
function showInvite(isOpen) {
    els.invite.hidden = !isOpen;
    if (!isOpen || els.invite.dataset.code === code) return;
    const { url } = buildJoinUrl({ code, publicOrigin: null, joinHosts: [], location: window.location });
    document.getElementById('watch-invite-code').textContent = `Room ${code}`;
    document.getElementById('watch-invite-url').textContent = siteOf(url);
    drawQr(document.getElementById('watch-invite-qr'), url);
    els.invite.dataset.code = code;
}

function askForCode() {
    els.form.hidden = false;
    els.code.focus();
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
            showInvite(false);
            if (message.payload.code === 'ROOM_NOT_FOUND') askForCode();
        }
        if (message.type === MSG.ROOM_STATE) showInvite(message.payload.phase === 'lobby');
        if (message.type === MSG.ROOM_CLOSED) showInvite(false);
        watch.handle(message.type, message.payload);
        const { update, room } = watch.model;
        els.results.hidden = true;
        if (!stopped && update?.phase === 'round-complete') showResults(els.results, update.standings, room?.captainName);
    });
    socket.addEventListener('close', () => {
        if (stopped) return;
        setStatus('Reconnecting…');
        setTimeout(connect, RECONNECT_DELAY_MS);
    });
}

document.body.classList.toggle('tv', wantsTvLayout(window.location.search, readTvLayout(), isTelevision()));
els.form.addEventListener('submit', (event) => {
    event.preventDefault();
    const entered = normalizeRoomCode(els.code.value);
    if (entered) window.location.assign(`watch.html?room=${entered}`);
    else setStatus('Room codes are four letters.');
});
if (code) {
    connect();
} else {
    setStatus('');
    askForCode();
}
