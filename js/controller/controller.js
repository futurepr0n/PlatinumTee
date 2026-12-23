import { ControllerClient } from './ControllerClient.js';
import { TrackballPad } from '../ui/TrackballPad.js';
import { ClassicMeter } from './ClassicMeter.js';
import { ClassicMeterView } from './ClassicMeterView.js';
import { InputModePicker } from './inputModes.js';
import { WatchMount } from '../watch/WatchMount.js';
import { createMotionUi } from './motionUi.js';
import { ClubPicker } from './ClubPicker.js';
import { AimPicker } from './AimPicker.js';
import { SpinPicker } from './SpinPicker.js';
import { Scorecard } from './Scorecard.js';
import { SignaturePad } from './SignaturePad.js';
import { FlyButton } from './FlyButton.js';
import { RoundEnd } from '../ui/RoundEnd.js';
import { flagLabel } from '../ui/FlagControl.js';

const RECONNECT_DELAY_MS = 1500;
const ERROR_TEXT = {
    ROOM_NOT_FOUND: 'No room with that code.',
    ROOM_FULL: 'That room is full.',
    INVALID_NAME: 'Please enter a name.',
    INVALID_TOKEN: 'Your previous seat expired. Join again.',
    SPECTATORS_FULL: 'Too many people are watching this room.',
    VERSION_MISMATCH: 'PlatinumTee was updated. Reload to join.'
};
const NOTICE_TEXT = {
    START_FAILED: 'The round could not start. Try again.',
    START_PENDING: 'Starting…',
    NO_PLAYERS: 'Nobody is connected to play yet.',
    ALREADY_STARTED: 'The round has already started.',
    NOT_CAPTAIN: 'Only the captain can start the round.'
};
const SPECTATOR_TEXT = {
    ROOM_FULL: 'The room is full, so you are watching.',
    ROUND_STARTED: 'The round already started, so you are watching.'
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
    lobby: 'Waiting for the round to start…',
    waiting: 'Waiting for players to reconnect…',
    'hole-complete': 'Hole complete!',
    'round-complete': 'Round complete! The captain or the host picks what comes next.'
};

const els = {
    form: document.getElementById('join-form'),
    room: document.getElementById('room-input'),
    name: document.getElementById('name-input'),
    error: document.getElementById('join-error'),
    watchButton: document.getElementById('watch-button'),
    session: document.getElementById('session'),
    roomLabel: document.getElementById('room-label'),
    captainBadge: document.getElementById('captain-badge'),
    lobbyStatus: document.getElementById('lobby-status'),
    startButton: document.getElementById('start-button'),
    takeSeat: document.getElementById('take-seat'),
    watchNotice: document.getElementById('watch-notice'),
    play: document.getElementById('play'),
    turn: document.getElementById('turn-status'),
    flag: document.getElementById('flag-button'),
    pad: document.getElementById('swipe-pad'),
    picker: document.getElementById('input-picker'),
    classic: document.getElementById('classic-meter'),
    connection: document.getElementById('connection-status'),
    reload: document.getElementById('reload-button')
};

// Live view of the host's hole for players and spectators; pause it during a motion swing
const watchView = new WatchMount(document.getElementById('watch-root'));
const watchLink = document.getElementById('watch-full-link');

function mountWatchView(state) {
    if (state.status !== 'joined') return;
    watchView.mount();
    watchLink.hidden = !state.code;
    if (state.code) watchLink.href = `watch.html?room=${encodeURIComponent(state.code)}`;
}

function safeStorage() {
    try {
        return window.localStorage;
    } catch {
        return null;
    }
}

const NEXT_WAIT_MS = 12000;
let nextTimer = null;
const roundEnd = new RoundEnd(document.getElementById('round-end'), {
    onChoose: (choice) => {
        client.chooseNext(choice);
        clearTimeout(nextTimer);
        nextTimer = setTimeout(() => roundEnd.setBusy(false, 'That did not work. Try again.'), NEXT_WAIT_MS);
    }
});

function renderRoundEnd({ status, update }) {
    if (status === 'joined' && update?.phase === 'round-complete' && update.round && client.isCaptain()) {
        roundEnd.show({ ...update.round, courseId: watchView.model.hole?.course ?? null, lines: [] }); // The card below has the scores
    } else {
        clearTimeout(nextTimer);
        roundEnd.hide();
    }
}

const card = new Scorecard(document.getElementById('standings'));
let typedToJoin = false;
let isTakingSeat = false; // A watcher opened the join form
const storage = safeStorage();
const classicMeter = new ClassicMeter({ onShot: intent => client.sendShot(spinPicker.apply(aimPicker.apply(intent)), 'classic') });
const trackball = new TrackballPad(els.pad, {
    canStart: () => swipeActive() && client.isMyTurn(),
    onShot: intent => client.sendShot(spinPicker.apply(aimPicker.apply(intent)), 'trackball'),
    onClub: step => document.getElementById(step < 0 ? 'club-longer' : 'club-shorter').click()
});
const picker = new InputModePicker({
    storage,
    caps: {
        secureContext: window.isSecureContext,
        motionSupported: 'DeviceMotionEvent' in window || 'DeviceOrientationEvent' in window || 'Gyroscope' in window
    },
    surfaces: {
        classic: classicMeter,
        trackball: { cancel: () => trackball.cancel() }
    },
    onModeChange: (mode) => {
        client.setMode(mode);
        if (mode.startsWith('motion')) aimPicker.set(0); // Motion has its own aim
        motionUi.modeChosen(mode);
        render(client.state);
    }
});
const client = new ControllerClient({ storage, onChange: render, mode: picker.mode });
const spinPicker = new SpinPicker({ root: document.getElementById('spin-ball'), client });
const flyButton = new FlyButton({ button: document.getElementById('fly-button'), client, onLook: held => watchView.look(held) });
const signaturePad = new SignaturePad(document.getElementById('signature'), { nameInput: els.name, storage });
let clubPicker = null; // The meter view draws once before the pickers exist
let aimPicker = null;
const classicView = new ClassicMeterView({ root: els.classic, meter: classicMeter, canStart: () => client.isMyTurn(),
    onPhase: () => {
        clubPicker?.render(client.state);
        renderAim();
    }
});
const motionUi = createMotionUi({ storage, client, picker, finish: intent => spinPicker.apply(intent), watch: () => watchView, rerender: () => render(client.state) });
clubPicker = new ClubPicker({
    root: document.getElementById('club-picker'),
    client,
    locked: () => motionUi.play.armed() || Boolean(motionUi.play.aiming) || classicMeter.phase !== 'idle'
});
aimPicker = new AimPicker({
    root: document.getElementById('aim-picker'),
    client,
    locked: () => classicMeter.phase !== 'idle',
    onChange: renderAim
});
els.room.value = new URLSearchParams(window.location.search).get('room') ?? '';

function turnText(state) {
    const { update, shot } = state;
    if (shot?.status === 'rejected' && client.isMyTurn()) return `${SHOT_TEXT[shot.reason] ?? 'Shot not taken.'} Your shot!`;
    if (client.isMyTurn()) return 'Your shot!';
    if (shot?.status === 'pending' && shot.turnId === update?.turnId) return 'Sending shot…';
    if (!update) return PHASE_TEXT.lobby;
    if (update.phase === 'in-flight') return `${update.turnPlayerName ?? 'Ball'} in flight…`;
    if (update.phase === 'aiming') return `Waiting for ${update.turnPlayerName}`;
    if (update.phase === 'round-complete' && client.isCaptain()) return 'Round complete! Pick what comes next above.';
    return PHASE_TEXT[update.phase] ?? '';
}

function lobbyText(state) {
    if (state.room?.phase !== 'lobby') return '';
    if (state.notice) return NOTICE_TEXT[state.notice] ?? '';
    if (client.isCaptain()) return 'You are the captain. Start whenever everyone is in.';
    return state.room.captainName ? `Waiting for ${state.room.captainName} to start` : 'Waiting for a player to join';
}

// iOS offers "Undo Typing" on a shake while the page remembers typed text, and a page cannot
// switch that off. Reloading drops the typing history; the saved seat rejoins by itself.
function dropTypingHistory(state) {
    if (!typedToJoin || state.status !== 'joined' || state.role !== 'player') return;
    typedToJoin = false;
    if (client.readSession()?.token) window.location.reload();
}

function render(state) {
    dropTypingHistory(state);
    const joined = state.status === 'joined';
    const isPlayer = joined && state.role === 'player';
    isTakingSeat &&= client.canTakeSeat();
    els.form.hidden = !(state.status === 'joining' || isTakingSeat);
    els.room.readOnly = isTakingSeat;
    els.watchButton.hidden = isTakingSeat;
    els.takeSeat.hidden = !client.canTakeSeat() || isTakingSeat;
    els.session.hidden = !joined;
    els.play.hidden = !isPlayer;
    els.roomLabel.textContent = state.code ? `Room ${state.code}${isPlayer ? ` · ${state.name}` : ' · Watching'}` : '';
    els.captainBadge.hidden = !client.isCaptain();
    els.lobbyStatus.textContent = lobbyText(state);
    els.startButton.hidden = !(client.isCaptain() && state.room?.phase === 'lobby');
    els.watchNotice.textContent = state.role !== 'spectator' ? '' : (!client.canTakeSeat() && SPECTATOR_TEXT[state.spectatorReason]) || 'You are watching.';
    els.error.textContent = state.error ? ERROR_TEXT[state.error] ?? 'Could not join.' : '';
    els.connection.textContent = {
        connecting: 'Connecting…',
        reconnecting: 'Reconnecting…',
        closed: 'The host closed the room.',
        outdated: 'PlatinumTee was updated. Reload to keep playing.'
    }[state.status] ?? '';
    els.reload.hidden = state.status !== 'outdated';

    if (!client.isMyTurn() && classicMeter.phase !== 'idle') classicMeter.cancel();
    motionUi.render(state);
    renderPicker();
    mountWatchView(state);
    els.pad.hidden = !swipeActive();
    els.classic.hidden = picker.mode !== 'classic';
    classicView.draw();
    clubPicker.render(state);
    renderAim();
    spinPicker.render(state);
    flyButton.render(state);
    const isPutting = state.update?.swingKind === 'putt' && client.isMyTurn();
    trackball.setPutting(isPutting);
    document.body.classList.toggle('putting', isPutting);
    const flag = client.isMyTurn() ? state.update.flag : null;
    els.flag.hidden = !flag?.canChoose;
    if (flag) els.flag.textContent = flagLabel(flag.isIn);

    els.turn.textContent = turnText(state);
    els.pad.classList.toggle('active', client.isMyTurn());
    document.body.classList.toggle('trackball-play', swipeActive() && !els.play.hidden);
    renderRoundEnd(state);
    if (joined) card.render(state, watchView.model.hole?.course);
}

function renderAim() {
    aimPicker?.render(client.state, picker.mode === 'classic' || swipeActive());
}

// Trackball, or a motion player who chose "Swipe this shot" for the current turn.
function swipeActive() {
    return picker.mode === 'trackball' || motionUi.swiping();
}

function renderPicker() {
    els.picker.replaceChildren(...picker.modes().map((mode) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = mode.label;
        button.disabled = !mode.available;
        button.title = mode.reason;
        button.setAttribute('aria-pressed', String(mode.id === picker.mode));
        button.addEventListener('click', () => picker.select(mode.id));
        return button;
    }));
}

function connect() {
    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(`${protocol}://${window.location.host}/ws`);
    client.attach({ send: data => socket.readyState === WebSocket.OPEN && socket.send(data) });

    socket.addEventListener('open', () => client.handleOpen());
    socket.addEventListener('message', (event) => {
        watchView.handleRaw(event.data); // First, so the card knows the hole's course
        client.handleMessage(event.data);
    });
    socket.addEventListener('close', () => {
        client.handleDisconnect();
        if (client.state.status !== 'closed' && client.state.status !== 'outdated') setTimeout(connect, RECONNECT_DELAY_MS);
    });
}

// Safari pinch zoom, which touch-action does not cover
document.addEventListener('gesturestart', event => event.preventDefault());
els.reload.addEventListener('click', () => window.location.reload());

els.form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!els.name.value.trim()) {
        els.error.textContent = ERROR_TEXT.INVALID_NAME;
        return;
    }
    typedToJoin = true;
    signaturePad.save();
    client.join(els.room.value, els.name.value, signaturePad.value());
});
els.takeSeat.addEventListener('click', () => {
    isTakingSeat = true;
    els.room.value = client.state.code;
    render(client.state);
    els.form.scrollIntoView();
});
els.watchButton.addEventListener('click', () => client.watch(els.room.value));
els.flag.addEventListener('click', () => client.sendFlag(!client.state.update?.flag?.isIn));
els.startButton.addEventListener('click', () => client.startRound());

render(client.state);
connect();
