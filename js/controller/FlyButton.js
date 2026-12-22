// FlyButton.js - Held on the player's turn to fly to the hole, or to read the green with the putter
import { bindHoldButton } from '../ui/holdButton.js';
import { flyLabel } from '../flyover.js';

export class FlyButton {
    /** @param {Object} options - onLook(held) shows it on this phone; the client tells the host */
    constructor({ button, client, onLook }) {
        Object.assign(this, { button, client });
        this.hold = bindHoldButton(button, (held) => {
            client.sendLook(held);
            onLook(held);
        });
    }

    render(state) {
        const isMine = this.client.isMyTurn();
        if (!isMine) this.hold.release();
        this.button.hidden = !isMine;
        if (this.kind !== state.update?.swingKind) this.hold.release(); // The view it held no longer fits the club
        this.kind = state.update?.swingKind;
        this.button.textContent = flyLabel(state.update?.swingKind === 'putt');
    }
}
