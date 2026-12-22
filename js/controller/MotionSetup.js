// MotionSetup.js - Choosing a motion mode leads the player through it: motion access first,
// then one calibration after another for each kind of swing that has none.

export const SENSOR_TEXT = Object.freeze({
    'insecure-context': 'Motion needs the secure (https) site.',
    unsupported: 'This browser has no motion sensors.',
    'permission-denied': 'Motion access was denied. Allow it in the browser settings, then tap Enable motion.',
    'permission-error': 'Tap Enable motion to turn it on.',
    'no-data': 'This device sends no motion readings.',
    'all-null': 'This device sends empty motion readings.',
    frozen: 'Motion readings are frozen. Move the phone and tap Enable motion.',
    hidden: 'Motion paused while the page was hidden.',
    stopped: 'Motion stopped. Tap Enable motion.'
});
const NEVER_WORKS = new Set(['insecure-context', 'unsupported', 'no-data', 'all-null']);
const DROPPED = 'Motion dropped out. Tap anywhere to turn it back on.';
const ORDER = ['driver', 'iron', 'putt'];

export class MotionSetup {
    /**
     * @param {Object} options
     * @param {Function} options.start - Asks for motion access; resolves to {ok, reason}
     * @param {Function} options.scheme - 'arcade' or 'pro' while a motion mode is chosen, else null
     * @param {Function} options.isMissing - (scheme, kind) => true when that swing has no calibration
     * @param {Function} options.kindNow - Kind of swing the current shot needs, or null
     * @param {Function} options.canCalibrate - False while another dialog or a swing is open
     * @param {Function} options.calibrate - Opens the dialog for ({scheme, kind}, {position, next})
     * @param {Function} options.giveUp - Called with a reason when this device cannot do motion
     */
    constructor({ start, scheme, isMissing, kindNow = () => null, canCalibrate = () => true, calibrate, giveUp, onChange = () => {} }) {
        Object.assign(this, { start, scheme, isMissing, kindNow, canCalibrate, calibrate, giveUp, onChange });
        this.status = 'off'; // 'checking' or 'ready'
        this.message = SENSOR_TEXT['permission-error'];
        this.isDenied = false;
        this.hasWorked = false; // Then a gap in the readings is only a gap
        this.guided = new Set(); // Schemes already walked through since they were chosen
        this.queue = null;
        this.total = 0;
    }

    get isReady() {
        return this.status === 'ready';
    }

    /** A new choice of mode starts its guide afresh */
    choose() {
        this.isDenied = false;
        this.queue = null;
        const scheme = this.scheme();
        if (scheme) this.guided.delete(scheme);
    }

    /** iOS grants access only inside a tap, so any tap in a motion mode asks for it */
    tapped() {
        if (this.scheme() && this.status === 'off' && !this.isDenied) this.enable();
    }

    /** @param {Object} [options] - {quiet: true} without a tap, when a browser's refusal says nothing about the player's wishes */
    async enable({ quiet = false } = {}) {
        if (this.status === 'checking') return;
        this.status = 'checking';
        this.message = 'Checking motion. Move the phone gently…';
        const asked = this.start(); // Must run before anything is awaited, or iOS refuses
        this.onChange();
        const { ok, reason } = await asked;
        this.status = ok ? 'ready' : 'off';
        this.hasWorked ||= ok;
        const isRefused = reason === 'permission-denied';
        this.isDenied = isRefused && !quiet;
        this.message = ok ? 'Motion ready' : (isRefused && quiet ? SENSOR_TEXT['permission-error'] : SENSOR_TEXT[reason]) ?? SENSOR_TEXT.stopped;
        if (!ok && NEVER_WORKS.has(reason)) {
            if (this.hasWorked) this.message = DROPPED;
            else if (this.scheme()) this.giveUp(this.message);
        }
        this.guide();
        this.onChange();
    }

    /** The sensors stopped by themselves */
    lost(reason) {
        this.status = 'off';
        this.message = reason === 'hidden' ? SENSOR_TEXT.hidden : DROPPED;
        if (this.queue) this.guided.delete(this.scheme()); // Carry on once motion is back
        this.queue = null;
    }

    /** Opens the first calibration that is due; safe to call at any time */
    guide() {
        const scheme = this.scheme();
        if (!this.isReady || !scheme || this.guided.has(scheme) || !this.canCalibrate()) return;
        this.begin(this.kindNow());
    }

    /**
     * Calibrates one kind of swing after another without going back to a list
     * @param {string|null} first - Goes first; also done again if it was calibrated before
     * @param {Object} [options] - {again: true} redoes every kind; {asked: true} when the player picked `first`
     */
    begin(first, { again = false, asked = false } = {}) {
        const scheme = this.scheme();
        if (!scheme) return;
        this.guided.add(scheme);
        this.queue = ORDER.filter(kind => again || (asked && kind === first) || this.isMissing(scheme, kind)).sort((a, b) => (b === first) - (a === first));
        this.total = this.queue.length;
        this.next(scheme);
    }

    next(scheme) {
        const [kind, following] = this.queue;
        if (!kind) {
            this.queue = null;
            return;
        }
        this.calibrate({ scheme, kind }, { position: `${this.total - this.queue.length + 1} of ${this.total}`, next: following ?? null });
    }

    /** @param {boolean} isDone - False when the player closed the dialog early, which ends the guide */
    calibrated(isDone) {
        if (!this.queue) return;
        const scheme = this.scheme();
        if (!isDone || !scheme) {
            this.queue = null;
            return;
        }
        this.queue.shift();
        this.next(scheme);
    }
}
