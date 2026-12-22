// FlagControl.js - Flag in or out for a putt, on the game's own screen
import { eventBus } from '../events.js';

export const flagLabel = isIn => `Flag: ${isIn ? 'in' : 'out'}`;

export class FlagControl {
    constructor(id) {
        const button = document.getElementById(id);
        if (!button) return;
        let isIn = true;
        eventBus.on('flagChanged', (flag) => {
            isIn = flag.isIn;
            button.hidden = !flag.canChoose;
            button.textContent = flagLabel(isIn);
        });
        button.addEventListener('click', () => {
            button.blur(); // So the space bar still swings
            eventBus.emit('flagRequested', { isIn: !isIn });
        });
    }
}
