// SpinControl.js - Roll or bite on the game's own screen, centred again for every shot
import { eventBus } from '../events.js';
import { SpinBall } from './SpinBall.js';

const SETTING_UP = new Set(['aiming', 'power', 'accuracy']);

export class SpinControl {
    constructor(id) {
        const root = document.getElementById(id);
        if (!root) return;
        const ball = new SpinBall(root, { onChange: bite => eventBus.emit('biteChanged', { bite }) });
        eventBus.on('gameStateChanged', ({ newState }) => {
            root.hidden = !SETTING_UP.has(newState);
            if (root.hidden) ball.reset();
        });
    }
}
