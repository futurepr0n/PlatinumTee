const MSG = Object.freeze({
    HOST_CREATE: 'host:create',
    ROOM_CREATED: 'room:created',
    PLAYER_JOIN: 'player:join',
    PLAYER_REJOIN: 'player:rejoin',
    PLAYER_WELCOME: 'player:welcome',
    SPECTATOR_JOIN: 'spectator:join',
    SPECTATOR_WELCOME: 'spectator:welcome',
    ROOM_PLAYERS: 'room:players',
    ROOM_STATE: 'room:state',
    ROOM_START: 'room:start',
    ROOM_STARTED: 'room:started',
    ROOM_START_FAILED: 'room:start-failed',
    ROOM_NEXT: 'room:next',
    ROOM_REOPENED: 'room:reopened',
    PLAYER_MODE: 'player:mode',
    PLAYER_CLUB: 'player:club',
    PLAYER_AIM: 'player:aim',
    PLAYER_FLAG: 'player:flag',
    PLAYER_LOOK: 'player:look',
    PLAYER_SIGNATURE: 'player:signature',
    PLAYER_SHOT: 'player:shot',
    SWING_TRACE: 'swing:trace',
    SHOT_RESULT: 'shot:result',
    STATE_REQUEST: 'state:request',
    GAME_UPDATE: 'game:update',
    GAME_HOLE: 'game:hole',
    GAME_BALL: 'game:ball',
    GAME_CAMERA: 'game:camera',
    GAME_AIM: 'game:aim',
    ROOM_CLOSED: 'room:closed',
    ERROR: 'error'
});

const PROTOCOL_VERSION = 7;
const INPUT_MODE_LABELS = Object.freeze({
    classic: 'Classic',
    trackball: 'Trackball',
    'motion-arcade': 'Motion Arcade',
    'motion-pro': 'Motion Pro'
});
const INPUT_MODE_IDS = Object.freeze(Object.keys(INPUT_MODE_LABELS));

const MAX_MESSAGE_BYTES = 4096;
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ';
const ROOM_CODE_LENGTH = 4;
const MAX_NAME_LENGTH = 16;
const KNOWN_TYPES = new Set(Object.values(MSG));

function encode(type, payload = {}) {
    return JSON.stringify({ type, payload });
}

function decode(raw) {
    const text = typeof raw === 'string' ? raw : String(raw);
    if (text.length > MAX_MESSAGE_BYTES) return null;

    let message;
    try {
        message = JSON.parse(text);
    } catch {
        return null;
    }

    if (!message || typeof message !== 'object' || !KNOWN_TYPES.has(message.type)) return null;

    const { payload } = message;
    const isObject = payload && typeof payload === 'object' && !Array.isArray(payload);
    return { type: message.type, payload: isObject ? payload : {} };
}

function normalizeRoomCode(code) {
    if (typeof code !== 'string') return null;
    const normalized = code.trim().toUpperCase();
    if (normalized.length !== ROOM_CODE_LENGTH) return null;
    return [...normalized].every(char => ROOM_CODE_ALPHABET.includes(char)) ? normalized : null;
}

function sanitizeName(name) {
    if (typeof name !== 'string') return null;
    const cleaned = name.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, MAX_NAME_LENGTH);
    return cleaned.length > 0 ? cleaned : null;
}

function generateRoomCode(isTaken = () => false, random = Math.random) {
    for (let attempt = 0; attempt < 100; attempt++) {
        let code = '';
        for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
            code += ROOM_CODE_ALPHABET[Math.floor(random() * ROOM_CODE_ALPHABET.length)];
        }
        if (!isTaken(code)) return code;
    }
    throw new Error('Room code space exhausted');
}

export {
    MSG,
    PROTOCOL_VERSION,
    INPUT_MODE_IDS,
    INPUT_MODE_LABELS,
    MAX_MESSAGE_BYTES,
    encode,
    decode,
    normalizeRoomCode,
    sanitizeName,
    generateRoomCode
};
