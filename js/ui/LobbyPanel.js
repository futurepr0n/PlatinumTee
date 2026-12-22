import qrcode from '../vendor/qrcode-generator.mjs';
import { buildJoinUrl, siteOf } from '../net/joinUrl.js';
import { INPUT_MODE_LABELS } from '../net/protocol.js';

const QR_MODULE_PX = 4;
const QR_QUIET_MODULES = 2;
const PHASE_TITLES = {
    lobby: 'Scan, or enter the code at this address.',
    waiting: 'Waiting for a player to reconnect…',
    'hole-complete': 'Hole complete',
    'round-complete': 'Round complete!',
    disconnected: 'Lost connection to the room server. Reload to start a new room.'
};

function makeButton(label, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', onClick);
    return button;
}

export function drawQr(canvas, text) {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();

    const modules = qr.getModuleCount();
    const size = (modules + QR_QUIET_MODULES * 2) * QR_MODULE_PX;
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, size, size);
    context.fillStyle = '#000000';
    for (let row = 0; row < modules; row++) {
        for (let col = 0; col < modules; col++) {
            if (!qr.isDark(row, col)) continue;
            context.fillRect((col + QR_QUIET_MODULES) * QR_MODULE_PX, (row + QR_QUIET_MODULES) * QR_MODULE_PX, QR_MODULE_PX, QR_MODULE_PX);
        }
    }
}

function formatToPar(toPar) {
    if (toPar === 0) return 'E';
    return toPar > 0 ? `+${toPar}` : String(toPar);
}

export class LobbyPanel {
    constructor({ onStart, onNextHole, root = document.body }) {
        this.el = document.createElement('div');
        this.el.id = 'lobby-panel';
        this.code = document.createElement('div');
        this.code.className = 'lobby-code';
        this.qr = document.createElement('canvas');
        this.qr.className = 'lobby-qr';
        this.qr.hidden = true;
        this.qrText = '';
        this.joinUrl = document.createElement('div');
        this.joinUrl.className = 'lobby-url';
        this.joinNote = document.createElement('div');
        this.joinNote.className = 'lobby-note';
        this.status = document.createElement('div');
        this.status.className = 'lobby-status';
        this.list = document.createElement('ol');
        this.startButton = makeButton('START ROUND', onStart);
        this.nextButton = makeButton('NEXT HOLE', onNextHole);

        this.el.append(this.code, this.qr, this.joinUrl, this.joinNote, this.status, this.list, this.startButton, this.nextButton);
        root.appendChild(this.el);
    }

    render({ code, phase, players, currentId, joinHosts = [], publicOrigin = null, captainName = null, spectators = 0 }) {
        this.code.textContent = code ? `Room ${code}` : 'Creating room…';
        const join = buildJoinUrl({ code, publicOrigin, joinHosts, location: window.location });
        this.joinUrl.textContent = siteOf(join.url);
        this.joinNote.textContent = join.note;
        this.renderQr(join.url);

        const waiting = phase === 'lobby' && captainName ? ` Waiting for ${captainName} to start.` : '';
        const watching = spectators > 0 ? ` ${spectators} watching.` : '';
        this.status.textContent = `${PHASE_TITLES[phase] ?? ''}${waiting}${watching}`.trim();

        this.list.replaceChildren(...players.map((player) => {
            const item = document.createElement('li');
            const marker = player.id === currentId ? '▶ ' : '';
            const offline = player.connected ? '' : ' (reconnecting)';
            const mode = INPUT_MODE_LABELS[player.mode] ? ` · ${INPUT_MODE_LABELS[player.mode]}` : '';
            item.textContent = `${marker}${player.name}${mode}${offline} — ${player.strokes} this hole · ${formatToPar(player.toPar)}`;
            return item;
        }));

        const wasHidden = [this.startButton.hidden, this.nextButton.hidden];
        this.startButton.hidden = phase !== 'lobby';
        this.nextButton.hidden = phase !== 'hole-complete';
        if (document.body?.classList?.contains('tv')) { // A remote's OK button should reach them at once
            if (!this.startButton.hidden && (wasHidden[0] || !this.hasFocused)) this.startButton.focus();
            if (!this.nextButton.hidden && wasHidden[1]) this.nextButton.focus();
            this.hasFocused = true;
        }
        this.el.classList.toggle('compact', phase === 'aiming' || phase === 'in-flight');
    }

    renderQr(text) {
        this.qr.hidden = !text;
        if (!text || text === this.qrText) return;
        try {
            drawQr(this.qr, text);
            this.qrText = text;
        } catch {
            this.qr.hidden = true;
        }
    }
}
