// preference.js - Which look a device gets: the player's choice, else what the device can carry
const AUTOMATIC = ['light', 'original', 'enhanced'];
export const LOOKS = Object.freeze([...AUTOMATIC, 'super']); // Lightest first
const KEY = 'platinumtee.graphicsChoice';
const MEASURED_KEY = 'platinumtee.graphicsMeasured';
const MEASURE_VERSION = 3; // Raise it when a look gets much heavier or lighter
const MEASURED_FOR_MS = 3 * 24 * 3600_000; // Then measured afresh, in case the device was busy
const TV = /\bTV\b|SmartTV|SMART-TV|GoogleTV|AppleTV|Tizen|Web0S|webOS|BRAVIA|AFT[A-Z]|CrKey|HbbTV|Roku|Viera|NetCast/i;
const SOFTWARE = /swiftshader|llvmpipe|software|basic render/i;

export function isTelevision(agent = globalThis.navigator?.userAgent ?? '') {
    return TV.test(agent);
}

function storage() {
    try {
        const store = globalThis.localStorage;
        return typeof store?.getItem === 'function' ? store : null;
    } catch {
        return null; // Blocked in some private windows
    }
}

/** The look asked for by ?graphics= or an earlier choice, or null for automatic */
export function chosenLook({ search = globalThis.location?.search ?? '', store = storage() } = {}) {
    const asked = new URLSearchParams(search).get('graphics');
    if (LOOKS.includes(asked) || asked === 'auto') {
        saveLook(asked, store);
        return asked === 'auto' ? null : asked;
    }
    const saved = store?.getItem(KEY);
    return LOOKS.includes(saved) ? saved : null;
}

export function saveLook(name, store = storage()) {
    try {
        if (LOOKS.includes(name)) store?.setItem(KEY, name);
        else store?.removeItem(KEY);
    } catch { /* The choice then lasts until the page closes */ }
}

/** Keeps what a device was measured to carry, or slowed down to, so the next page starts there */
export function rememberAutomatic(name, gpu, { store = storage(), now = Date.now() } = {}) {
    if (!AUTOMATIC.includes(name)) return;
    try {
        store?.setItem(MEASURED_KEY, JSON.stringify({ name, gpu, at: now, version: MEASURE_VERSION }));
    } catch { /* It is then measured again */ }
}

function measuredLately({ store = storage(), now = Date.now() } = {}) {
    try {
        const saved = JSON.parse(store?.getItem(MEASURED_KEY) ?? 'null');
        const isFresh = saved?.version === MEASURE_VERSION && now - saved.at < MEASURED_FOR_MS;
        return isFresh && AUTOMATIC.includes(saved.name) ? saved : null;
    } catch {
        return null;
    }
}

/** @returns {string|null} The look measured lately on this graphics card */
export function rememberedAutomatic(gpu, options) {
    const saved = measuredLately(options);
    return saved?.gpu === gpu ? saved.name : null;
}

/** Smooth edges cannot be switched off once drawing has begun, so this asks before it does */
export function startsLight(options = {}) {
    return (chosenLook(options) ?? measuredLately(options)?.name) === 'light';
}

/** Phones, TVs and computers without a graphics card start with the original look, until measured */
export function automaticLook({ touch, television, gpu = '' }) {
    return touch || television || SOFTWARE.test(gpu) ? 'original' : 'enhanced';
}
