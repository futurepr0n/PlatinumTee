// AimControl.js - Aim arrows on the game's own screen: under the clubs in Classic, above the dial in Trackball
import { eventBus } from '../events.js';
import { bindAimButtons } from './aimButtons.js';

export class AimControl {
    constructor(...ids) {
        this.direction = 0;
        this.rows = ids.map(id => document.getElementById(id)).filter(Boolean).map(root => bindAimButtons(root, {
            onStep: step => eventBus.emit('adjustDirectionRequested', step),
            onReset: () => eventBus.emit('adjustDirectionRequested', -this.direction)
        }));
    }

    show(direction) {
        this.direction = direction;
        for (const row of this.rows) row.show(direction);
    }
}
