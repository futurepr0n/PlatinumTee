// SpinPicker.js - Roll or bite for a phone player's shot, in every way of swinging; centred on every turn
import { SpinBall } from '../ui/SpinBall.js';

export class SpinPicker {
    constructor({ root, client, ball = new SpinBall(root) }) {
        Object.assign(this, { root, client, ball });
        this.turnId = null;
    }

    /** Adds the roll or bite to a shot */
    apply(intent) {
        return { ...intent, bite: this.ball.bite };
    }

    render(state) {
        const turnId = state.update?.turnId ?? null;
        if (turnId !== null && turnId !== this.turnId) { // A dropped connection can resume the same turn
            this.turnId = turnId;
            this.ball.reset();
        }
        this.root.hidden = !this.client.isMyTurn();
    }
}
