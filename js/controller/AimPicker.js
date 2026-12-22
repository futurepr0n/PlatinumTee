// AimPicker.js - Aim for the Classic and Trackball shots of a phone; it starts straight on every turn
import { bindAimButtons } from '../ui/aimButtons.js';

const MAX_AIM_DEG = 45;
const STEP_DEG = 1, PUTT_STEP_DEG = 0.5;
const clamp = degrees => Math.max(-MAX_AIM_DEG, Math.min(MAX_AIM_DEG, degrees));

export class AimPicker {
    /**
     * @param {Object} options - locked() is true while a swing is under way
     */
    constructor({ root, client, locked = () => false, onChange = () => {} }) {
        Object.assign(this, { root, client, locked, onChange });
        this.aim = 0;
        this.turnId = null;
        this.refused = null;
        this.buttons = bindAimButtons(root, { onStep: step => this.step(step), onReset: () => this.set(0) });
    }

    step(step) {
        const size = this.client.state.update?.swingKind === 'putt' ? PUTT_STEP_DEG : STEP_DEG;
        return this.set(this.aim + step * size);
    }

    set(aim) {
        if (this.locked() || !this.client.isMyTurn()) return false;
        this.aim = clamp(aim);
        this.client.sendAim(this.aim);
        this.onChange();
        return true;
    }

    /** Adds the aim to a shot */
    apply(intent) {
        return { ...intent, directionOffset: clamp((intent.directionOffset ?? 0) + this.aim) };
    }

    render(state, isShown) {
        const turnId = state.update?.turnId ?? null;
        if (turnId !== null && turnId !== this.turnId) { // A dropped connection can resume the same turn
            this.turnId = turnId;
            this.aim = 0;
        }
        const refused = state.shot?.status === 'rejected' ? state.shot.shotId : null;
        if (refused !== this.refused) {
            this.refused = refused;
            if (refused && isShown && this.aim) this.client.sendAim(this.aim); // The host straightened its line for the refused shot
        }
        this.root.hidden = !isShown || !this.client.isMyTurn();
        this.buttons.show(this.aim, this.locked());
    }
}
