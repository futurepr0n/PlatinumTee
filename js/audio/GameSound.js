// GameSound.js - Every sound is made on the spot with Web Audio, so there are no files to load or credit
const MUTE_KEY = 'platinumtee.muted';
const STYLE = 'position:absolute;z-index:30;left:10px;top:calc(50% + 52px);transform:translateY(-50%);min-height:44px;padding:8px 12px;border:0;border-radius:10px;background:rgba(16,28,20,.72);color:#fff;font:600 13px/1.25 system-ui,sans-serif;text-align:left;cursor:pointer;touch-action:manipulation;';
const LOUDNESS = 2.2; // Heard across a room from a TV
const SOFTENER_RANGE = 4; // Loudest level it is asked to round off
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
        this.puff('bandpass', 700, 0.12 * force, 0.32, { to: 1900 }); // The club through the air
        if (kind === 'sand') {
            this.puff('bandpass', 1300, 0.6 * force, 0.28, { to: 500 });
            return;
        }
        this.puff('highpass', 2400, 0.55 * force, 0.045);
        if (kind === 'driver') {
            this.ping(2350, 0.24 * force, 0.16, { type: 'triangle', to: 1950 });
            this.ping(3900, 0.09 * force, 0.1);
            this.ping(170, 0.5 * force, 0.08, { to: 70 });
        } else {
            this.ping(1500, 0.13 * force, 0.06, { type: 'triangle', to: 1100 });
            this.puff('lowpass', 420, 0.7 * force, 0.13, { to: 160 }); // Turf under the ball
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

    holed(relativeToPar) {
        for (let i = 0; i < 5; i++) this.ping(1500 - i * 130, 0.2 * 0.75 ** i, 0.05, { at: i * 0.075, type: 'triangle', to: 1000 - i * 90 });
        if (relativeToPar > 0) return;
        const claps = relativeToPar < 0 ? 150 : 60;
        for (let i = 0; i < claps; i++) {
            const at = 0.5 + Math.random() * (relativeToPar < 0 ? 2.6 : 1.5);
            this.puff('bandpass', 1000 + Math.random() * 1200, 0.09 * Math.random(), 0.035, { at, q: 1.6 });
        }
    }
}
