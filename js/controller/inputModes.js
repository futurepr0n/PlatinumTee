import { INPUT_MODE_IDS, INPUT_MODE_LABELS } from '../net/protocol.js';

const STORAGE_KEY = 'platinumtee:inputMode';
const DEFAULT_MODE = 'trackball';
const MOTION_SCHEMES = { 'motion-arcade': 'arcade', 'motion-pro': 'pro' };
const KIND_LABELS = { putt: 'Putting', iron: 'Iron', driver: 'Driver' };

export function modeAvailability(id, {
    secureContext = false,
    motionVerified = false,
    kind = null,
    hasProfile = () => false,
    allowDefaults = true
} = {}) {
    if (!INPUT_MODE_IDS.includes(id)) return { available: false, reason: 'Unknown input mode.' };

    const scheme = MOTION_SCHEMES[id];
    if (!scheme) return { available: true, reason: '' };
    if (!secureContext) return { available: false, reason: 'Motion needs the secure (https) site.' };
    if (!motionVerified) return { available: false, reason: 'Motion readings are not verified on this device.' };
    if (!kind || hasProfile(scheme, kind)) return { available: true, reason: '' };

    const kindLabel = KIND_LABELS[kind] ?? kind;
    if (scheme === 'arcade' && allowDefaults) return { available: true, reason: '' };
    if (scheme === 'arcade') return { available: false, reason: `Calibrate Arcade for ${kindLabel} or use defaults.` };
    return { available: false, reason: `Calibrate Pro for ${kindLabel} first.` };
}

export function listInputModes(caps = {}) {
    return INPUT_MODE_IDS.map(id => ({
        id,
        label: INPUT_MODE_LABELS[id],
        hidden: Boolean(MOTION_SCHEMES[id]) && !caps.motionEnabled,
        ...modeAvailability(id, caps)
    }));
}

function isSelectable(id, caps) {
    const mode = listInputModes(caps).find(candidate => candidate.id === id);
    return Boolean(mode && mode.available && !mode.hidden);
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
