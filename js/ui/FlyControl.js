// FlyControl.js - The fly button, or the F key, on the game's own screen
import { eventBus } from '../events.js';
import { flyLabel } from '../flyover.js';
import { bindHoldButton } from './holdButton.js';

export class FlyControl {
    constructor(id) {
        const button = document.getElementById(id);
        if (!button) return;
        const ask = held => eventBus.emit('lookRequested', { held });
        const hold = bindHoldButton(button, ask);
        let isKeyHeld = false;
        const key = (held) => {
            if (held === isKeyHeld) return;
            isKeyHeld = held;
            ask(held);
        };
        eventBus.on('gameStateChanged', ({ newState, fullState }) => {
            button.hidden = newState !== 'aiming';
            if (button.hidden) {
                hold.release();
                key(false);
            }
            button.textContent = flyLabel(fullState?.currentClub === 'putter');
        });
        eventBus.on('clubSelected', ({ clubName }) => { // A bare name is only a request for that club
            if (!clubName) return;
            hold.release();
            key(false);
            button.textContent = flyLabel(clubName === 'putter');
        });
        window.addEventListener('blur', () => key(false));
        const isF = event => event.key === 'f' || event.key === 'F';
        window.addEventListener('keydown', event => isF(event) && !event.repeat && !event.metaKey && !event.ctrlKey && !button.hidden && !document.body.classList.contains('hosting') && key(true));
        window.addEventListener('keyup', event => isF(event) && key(false));
    }
}
