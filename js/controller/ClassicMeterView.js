const BUTTON_LABELS = { idle: 'SWING', power: 'SET POWER', accuracy: 'SET ACCURACY' };

export class ClassicMeterView {
    constructor({ root, meter, canStart, onPhase = () => {} }) {
        this.root = root;
        this.meter = meter;
        this.canStart = canStart;
        this.onPhase = onPhase;
        this.powerMarker = root.querySelector('#classic-power .meter-marker');
        this.accuracyMarker = root.querySelector('#classic-accuracy .meter-marker');
        this.button = root.querySelector('#classic-button');
        this.frame = null;

        this.button.addEventListener('click', () => this.press());
        this.draw();
    }

    press() {
        if (this.meter.phase === 'idle') {
            if (!this.canStart() || !this.meter.start()) return;
        } else {
            this.meter.tap();
        }
        this.draw();
    }

    draw() {
        const { phase, power, accuracy } = this.meter.read();
        this.powerMarker.style.left = `${power * 100}%`;
        this.accuracyMarker.style.left = `${accuracy * 100}%`;
        this.button.textContent = BUTTON_LABELS[phase];
        this.button.disabled = phase === 'idle' && !this.canStart();
        if (this.root.dataset.phase !== phase) {
            this.root.dataset.phase = phase;
            this.onPhase();
        }

        if (phase === 'idle') {
            this.frame = null;
            return;
        }
        this.frame ??= requestAnimationFrame(() => {
            this.frame = null;
            this.draw();
        });
    }
}
