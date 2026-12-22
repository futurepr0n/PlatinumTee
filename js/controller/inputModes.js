import { INPUT_MODE_IDS, INPUT_MODE_LABELS } from '../net/protocol.js';

const STORAGE_KEY = 'platinumtee:inputMode';
const DEFAULT_MODE = 'trackball';
export const MOTION_MODES = Object.freeze({ 'motion-arcade': 'arcade', 'motion-pro': 'pro' });

/** Calibration and motion access are handled once a mode is chosen, so neither hides it */
export function modeAvailability(id, { secureContext = false, motionSupported = true } = {}) {
    if (!INPUT_MODE_IDS.includes(id)) return { available: false, reason: 'Unknown input mode.' };
    if (!MOTION_MODES[id]) return { available: true, reason: '' };
    if (!secureContext) return { available: false, reason: 'Motion needs the secure (https) site.' };
    if (!motionSupported) return { available: false, reason: 'This browser has no motion sensors.' };
    return { available: true, reason: '' };
}

export function listInputModes(caps = {}) {
    return INPUT_MODE_IDS.map(id => ({ id, label: INPUT_MODE_LABELS[id], ...modeAvailability(id, caps) }));
}

function isSelectable(id, caps) {
    return modeAvailability(id, caps).available;
}

export class InputModePicker {
    constructor({ storage = null, caps = {}, initial = null, surfaces = {}, onModeChange = () => {} } = {}) {
        this.storage = storage;
        this.caps = caps;
        this.surfaces = surfaces;
        this.onModeChange = onModeChange;
        const preferred = initial ?? this.readStored();
        this.mode = isSelectable(preferred, caps) ? preferred : DEFAULT_MODE;
    }

    readStored() {
        try {
            return this.storage?.getItem(STORAGE_KEY) ?? null;
        } catch {
            return null;
        }
    }

    modes() {
        return listInputModes(this.caps);
    }

    select(id) {
        if (id === this.mode || !isSelectable(id, this.caps)) return false;

        this.surfaces[this.mode]?.cancel();
        this.mode = id;
        try {
            this.storage?.setItem(STORAGE_KEY, id);
        } catch {
            this.storage = null;
        }
        this.onModeChange(id);
        return true;
    }
}
