// GameSound.js - Every sound is made on the spot with Web Audio, so there are no files to load or credit
const MUTE_KEY = 'platinumtee.muted';
const STYLE = 'position:absolute;z-index:30;left:10px;top:calc(50% + 52px);transform:translateY(-50%);min-height:44px;padding:8px 12px;border:0;border-radius:10px;background:rgba(16,28,20,.72);color:#fff;font:600 13px/1.25 system-ui,sans-serif;text-align:left;cursor:pointer;touch-action:manipulation;';
const LOUDNESS = 2.2; // Heard across a room from a TV
const SOFTENER_RANGE = 4; // Loudest level it is asked to round off
const CONTACT = 0.085; // Seconds of downswing heard before the club meets the ball
const APPLAUSE_SECONDS = 4.5;
const SOFTEST_LANDING = 0.05; // Impact speed; lighter touches are part of the roll

/** @returns {string} What the club meets: 'putt', 'sand', 'driver' or 'iron' */
export function strikeKind(club, surface) {
    if (club === 'putter') return 'putt';
    if (surface === 'bunker') return 'sand';
    return club === 'driver' || club === 'wood3' || club === 'hybrid' ? 'driver' : 'iron';
}

export class GameSound {
    /**
     * @param {Object} options - bus: the game's events; storage remembers mute; AudioContext may be missing
     */
    constructor({ bus, storage = null, AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext }) {
        Object.assign(this, { storage, AudioContext });
        this.muted = this.read() === '1';
        this.context = null;
        this.button = null;
        this.weather = { wind: 0, rain: 0 };
        bus.on('shotStruck', ({ club, surface, power }) => this.strike(strikeKind(club, surface), power));
        bus.on('ballLanded', ({ surface, speed }) => this.land(surface, speed));
        bus.on('ballSplashed', () => this.splash());
        bus.on('flagHit', ({ speed }) => this.flagstick(speed));
        bus.on('treeHit', ({ part }) => this.tree(part));
        bus.on('holeComplete', ({ relativeToPar, pickedUp }) => pickedUp || this.holed(relativeToPar));
        bus.on('windDataUpdated', ({ windData }) => this.setWeather({ wind: windData.speed }));
        bus.on('holeDataUpdated', ({ holeData }) => this.setWeather({ rain: holeData?.sky?.rain ?? 0 }));
    }

    read() {
        try {
            return this.storage?.getItem(MUTE_KEY) ?? null;
        } catch {
            return null;
        }
    }

    /** Browsers keep a page silent until someone presses something on that very screen */
    get isPlaying() {
        return this.context?.state === 'running' && !this.muted;
    }

    attach(container, doc = document) {
        if (!this.AudioContext) return;
        this.button = doc.createElement('button');
        this.button.type = 'button';
        this.button.className = 'sound-switch';
        this.button.style.cssText = STYLE;
        this.button.addEventListener('click', (event) => {
            event.stopPropagation();
            this.setMuted(this.isPlaying);
            this.button.blur();
        });
        container.appendChild(this.button);
        for (const type of ['pointerdown', 'keydown', 'touchend']) doc.addEventListener(type, event => event.target !== this.button && this.wake(), { passive: true });
        doc.addEventListener('visibilitychange', () => (doc.hidden ? this.context?.suspend() : this.wake()));
        this.wake(); // Allowed at once when the player came here from our own menu
        this.label();
    }

    setMuted(muted) {
        this.muted = muted;
        try {
            this.storage?.setItem(MUTE_KEY, muted ? '1' : '0');
        } catch { /* The choice still holds for this page */ }
        this.wake();
        if (this.master) this.master.gain.value = muted ? 0 : 1;
        this.label();
    }

    wake() {
        if (this.muted || !this.AudioContext) return;
        if (!this.context) this.build();
        if (this.context.state !== 'running') Promise.resolve(this.context.resume()).then(() => this.label(), () => {});
    }

    label() {
        if (!this.button) return;
        this.button.textContent = this.muted ? '🔇 Sound: Off' : this.isPlaying ? '🔊 Sound: On' : '🔇 Turn on sound';
        this.button.style.background = this.muted || this.isPlaying ? 'rgba(16,28,20,.72)' : '#b4551c';
    }

    build() {
        const context = this.context = new this.AudioContext();
        context.onstatechange = () => this.label();
        this.master = context.createGain();
        const limiter = context.createDynamicsCompressor();
        this.master.connect(limiter);
        const output = context.createGain();
        output.gain.value = LOUDNESS;
        limiter.connect(output);
        const softener = context.createWaveShaper(); // Rounds off peaks the limiter is too slow to catch
        softener.curve = Float32Array.from({ length: 1025 }, (_, i) => Math.tanh((i / 512 - 1) * SOFTENER_RANGE));
        output.gain.value /= SOFTENER_RANGE;
        output.connect(softener);
        softener.connect(context.destination);
        this.noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
        this.applause = this.makeApplause(context);
        this.wind = this.loop('lowpass', 380);
        this.rain = this.loop('highpass', 1500);
        this.setWeather({});
    }

    loop(type, frequency) {
        const source = this.context.createBufferSource(), filter = this.context.createBiquadFilter(), gain = this.context.createGain();
        source.buffer = this.noise;
        source.loop = true;
        filter.type = type;
        filter.frequency.value = frequency;
        gain.gain.value = 0;
        source.connect(filter);
        filter.connect(gain);
        gain.connect(this.master);
        source.start();
        return gain.gain;
    }

    setWeather(change) {
        Object.assign(this.weather, change);
        if (!this.context) return;
        const now = this.context.currentTime;
        this.wind.setTargetAtTime(Math.min(0.11, this.weather.wind * 0.0042), now, 1);
        this.rain.setTargetAtTime(this.weather.rain * 0.035, now, 1);
    }

    /** A puff of filtered noise */
    puff(type, frequency, volume, seconds, { at = 0, q = 0.8, to = frequency } = {}) {
        if (!this.isPlaying) return;
        const { context } = this, start = context.currentTime + at;
        const source = context.createBufferSource(), filter = context.createBiquadFilter();
        source.buffer = this.noise;
        filter.type = type;
        filter.Q.value = q;
        filter.frequency.setValueAtTime(frequency, start);
        filter.frequency.exponentialRampToValueAtTime(to, start + seconds);
        source.connect(filter);
        this.fade(filter, volume, start, seconds);
        source.start(start, Math.random());
        source.stop(start + seconds + 0.05);
    }

    ping(frequency, volume, seconds, { at = 0, type = 'sine', to = frequency } = {}) {
        if (!this.isPlaying) return;
        const { context } = this, start = context.currentTime + at;
        const tone = context.createOscillator();
        tone.type = type;
        tone.frequency.setValueAtTime(frequency, start);
        tone.frequency.exponentialRampToValueAtTime(to, start + seconds);
        this.fade(tone, volume, start, seconds);
        tone.start(start);
        tone.stop(start + seconds + 0.05);
    }

    /** Air rushing past the club: swells to `peak` seconds, then dies away */
    whoosh(volume, peak, seconds, { from, top, to }) {
        if (!this.isPlaying) return;
        const { context } = this, start = context.currentTime;
        const source = context.createBufferSource(), filter = context.createBiquadFilter(), gain = context.createGain();
        source.buffer = this.noise;
        filter.type = 'bandpass';
        filter.Q.value = 1.4;
        filter.frequency.setValueAtTime(from, start);
        filter.frequency.exponentialRampToValueAtTime(top, start + peak);
        filter.frequency.exponentialRampToValueAtTime(to, start + seconds);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(volume, start + peak);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
        source.connect(filter);
        filter.connect(gain);
        gain.connect(this.master);
        source.start(start, Math.random());
        source.stop(start + seconds + 0.05);
    }

    /** A small gallery clapping, each person at their own pace, pitch and place; mixed once and replayed */
    makeApplause(context) {
        const rate = context.sampleRate, length = Math.floor(rate * APPLAUSE_SECONDS);
        const buffer = context.createBuffer(2, length, rate);
        const sides = [buffer.getChannelData(0), buffer.getChannelData(1)];
        for (let person = 0; person < 26; person++) {
            const pace = 0.19 + Math.random() * 0.09, place = Math.random(), near = 0.25 + Math.random() * 0.75;
            const pitch = 2 * Math.PI * (750 + Math.random() * 1100) / rate, ring = Math.exp(-1 / (rate * 0.0045));
            const last = APPLAUSE_SECONDS * (0.55 + Math.random() * 0.4);
            for (let at = Math.random() * 0.5; at < last; at += pace * (0.88 + Math.random() * 0.24)) {
                const loud = near * (0.6 + Math.random() * 0.4) * Math.min(1, (last - at) * 1.6);
                let near1 = 0, near2 = 0; // Two hands ring briefly at their own pitch
                for (let i = Math.floor(at * rate), n = 0; n < rate * 0.028 && i < length; i++, n++) {
                    const struck = n < rate * 0.004 ? Math.random() * 2 - 1 : 0;
                    const value = struck + 2 * ring * Math.cos(pitch) * near1 - ring * ring * near2;
                    near2 = near1;
                    near1 = value;
                    sides[0][i] += value * loud * (1 - place * 0.7) * 0.05;
                    sides[1][i] += value * loud * (0.3 + place * 0.7) * 0.05;
                }
            }
        }
        return buffer;
    }

    clap(volume, at, seconds) {
        if (!this.isPlaying) return;
        const { context } = this, start = context.currentTime + at;
        const source = context.createBufferSource(), gain = context.createGain();
        source.buffer = this.applause;
        gain.gain.setValueAtTime(volume, start);
        gain.gain.setValueAtTime(volume, start + seconds * 0.6);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
        source.connect(gain);
        gain.connect(this.master);
        source.start(start);
        source.stop(start + seconds);
    }

    fade(node, volume, start, seconds) {
        const gain = this.context.createGain();
        gain.gain.setValueAtTime(volume, start);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
        node.connect(gain);
        gain.connect(this.master);
    }

    strike(kind, power = 1) {
        const force = 0.45 + 0.55 * power;
        if (kind === 'putt') {
            this.ping(1250, 0.2 * force, 0.05, { to: 900 });
            this.puff('bandpass', 2200, 0.16 * force, 0.03);
            return;
        }
        this.whoosh(0.34 * force, CONTACT, 0.4, { from: 380, top: 900 + 1500 * power, to: 500 });
        const at = CONTACT;
        if (kind === 'sand') {
            this.puff('bandpass', 1300, 0.6 * force, 0.28, { at, to: 500 });
            this.puff('highpass', 3800, 0.14 * force, 0.4, { at: at + 0.04 }); // Grains falling back
            return;
        }
        this.puff('highpass', 3200, 0.36 * force, 0.014, { at }); // The click of contact
        if (kind === 'driver') {
            // A hollow metal head: partials that do not line up, the higher ones dying first
            [[1480, 0.2, 0.2], [2630, 0.17, 0.14], [3910, 0.1, 0.09], [5480, 0.05, 0.05]].forEach(([pitch, volume, seconds]) => (
                this.ping(pitch, volume * 0.65 * force, seconds, { at, to: pitch * 0.985 })));
            this.puff('bandpass', 1900, 0.25 * force, 0.05, { at, q: 1.2 });
            this.ping(190, 0.34 * force, 0.09, { at, to: 75 });
        } else {
            [[2150, 0.1, 0.07], [3480, 0.06, 0.045]].forEach(([pitch, volume, seconds]) => this.ping(pitch, volume * force, seconds, { at }));
            this.puff('bandpass', 1250, 0.27 * force, 0.035, { at });
            this.ping(150, 0.28 * force, 0.09, { at, to: 62 });
            this.puff('lowpass', 520, 0.45 * force, 0.16, { at: at + 0.012, to: 150 }); // Turf under the ball
        }
    }

    land(surface, speed) {
        if (speed < SOFTEST_LANDING) return;
        const force = Math.min(1, speed / 0.7);
        if (surface === 'bunker') this.puff('bandpass', 900, 0.5 * force, 0.2, { to: 350 });
        else if (surface === 'rough') this.puff('bandpass', 1500, 0.2 * force, 0.14, { to: 500 });
        else this.puff('lowpass', 380, 0.8 * force, 0.11, { to: 130 });
        if (surface !== 'bunker') this.ping(120, 0.35 * force, 0.07, { to: 60 });
    }

    tree(part) {
        if (part === 'trunk') {
            this.ping(420, 0.5, 0.09, { type: 'triangle', to: 210 });
            this.puff('bandpass', 1000, 0.5, 0.05);
        } else {
            for (let i = 0; i < 5; i++) this.puff('highpass', 2600, 0.12, 0.12, { at: i * 0.06 + Math.random() * 0.03 });
        }
    }

    splash() {
        this.puff('bandpass', 1100, 0.7, 0.55, { to: 380 });
        this.puff('highpass', 3000, 0.16, 0.8, { at: 0.08 });
        for (let i = 0; i < 4; i++) this.ping(420 + Math.random() * 500, 0.07, 0.09, { at: 0.25 + i * 0.12, to: 900 + Math.random() * 400 });
    }

    /** A thin fibreglass rod knocked by a ball */
    flagstick(speed) {
        const force = Math.min(1, 0.35 + speed * 1.6);
        this.puff('highpass', 2600, 0.2 * force, 0.012);
        [[940, 0.24, 0.22], [2380, 0.13, 0.13], [4100, 0.06, 0.07]].forEach(([pitch, volume, seconds]) => this.ping(pitch, volume * force, seconds, { to: pitch * 0.98 }));
    }

    /** The ball drops in, rattles round the cup and settles; then the gallery */
    holed(relativeToPar) {
        [0, 0.105, 0.19, 0.255, 0.305, 0.34].forEach((at, i) => {
            const force = 0.62 ** i, pitch = 610 + (i % 2) * 95 + i * 14;
            this.puff('bandpass', pitch * 1.9, 0.7 * force, 0.05, { at, q: 7 }); // Hollow plastic
            this.ping(pitch, 0.2 * force, 0.085, { at, type: 'triangle', to: pitch * 0.94 });
            this.ping(2700, 0.05 * force, 0.02, { at });
        });
        this.ping(205, 0.26, 0.17, { at: 0.02, to: 150 });
        const after = 0.45;
        if (relativeToPar > 0) return this.clap(0.14, after, 1.8);
        this.clap(relativeToPar < 0 ? 0.32 : 0.22, after, relativeToPar < 0 ? APPLAUSE_SECONDS : 3);
        if (relativeToPar < 0) this.puff('bandpass', 620, 0.16, 1.5, { at: after, q: 2.2, to: 880 }); // A murmur of approval
    }
}
