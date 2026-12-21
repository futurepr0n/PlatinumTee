import { normalizeRoomCode } from '../net/protocol.js';

export function landingMode(search) {
    const params = new URLSearchParams(search);
    if (params.has('host')) return 'host';
    if (params.has('solo')) return 'solo';
    return 'landing';
}

export function joinPathFor(rawCode) {
    const code = normalizeRoomCode(rawCode);
    return code ? `controller.html?room=${code}` : null;
}

export function prefersJoinFirst(matchMedia) {
    return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}

export function showLanding({ onSolo }) {
    const landing = document.getElementById('landing');
    const form = document.getElementById('landing-join');
    const code = document.getElementById('landing-code');
    const error = document.getElementById('landing-error');

    landing.hidden = false;
    landing.classList.toggle('join-first', prefersJoinFirst(window.matchMedia?.bind(window)));

    document.getElementById('landing-solo').addEventListener('click', () => {
        landing.hidden = true;
        onSolo();
    });
    document.getElementById('landing-host').addEventListener('click', () => {
        window.location.assign('index.html?host');
    });
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        const path = joinPathFor(code.value);
        if (path) window.location.assign(path);
        else error.textContent = 'Room codes are four letters.';
    });
}
