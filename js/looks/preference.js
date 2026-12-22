// preference.js - Which look a device gets: the player's choice, else what the device can carry
export const LOOKS = Object.freeze(['original', 'enhanced']);
const KEY = 'platinumtee.graphics';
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

/** Phones, TVs and computers without a graphics card start with the original look */
export function automaticLook({ touch, television, gpu = '' }) {
    return touch || television || SOFTWARE.test(gpu) ? 'original' : 'enhanced';
}
