import { normalizeRoomCode } from './protocol.js';

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]', '::1'];
export const LAN_ONLY_NOTE = 'Classic and Trackball only';

export function buildJoinUrl({ code, publicOrigin = null, joinHosts = [], location = null }) {
    const room = normalizeRoomCode(code);
    if (!room) return { url: '', note: '' };

    let base = publicOrigin;
    if (!base && location) {
        const isLoopback = LOOPBACK_HOSTS.includes(location.hostname);
        base = isLoopback && joinHosts[0] ? `${location.protocol}//${joinHosts[0]}` : location.origin;
    }
    if (!base) return { url: '', note: '' };

    return {
        url: `${base}/controller.html?room=${room}`,
        note: base.startsWith('https://') ? '' : LAN_ONLY_NOTE
    };
}
