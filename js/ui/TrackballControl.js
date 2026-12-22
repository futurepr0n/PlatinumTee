import { eventBus } from '../events.js';
import { TrackballPad } from './TrackballPad.js';

/** The trackball on the game's own screen */
export class TrackballControl {
    constructor(containerId) {
        this.container = document.getElementById(containerId);
        this.aim = document.getElementById('trackball-aim');
        if (!this.container) return;
        this.pad = new TrackballPad(this.container, {
            autoFinish: true,
            onShot: intent => eventBus.emit('trackballShotRequested', intent),
            onClub: stepClub
        });
        eventBus.on('clubSelected', ({ clubName }) => clubName && this.pad.setPutting(clubName === 'putter'));
        eventBus.on('gameStateChanged', ({ newState, fullState }) => newState === 'aiming' && this.pad.setPutting(fullState?.currentClub === 'putter'));
    }

    show() {
        if (this.container) this.container.style.display = 'block';
        if (this.aim) this.aim.style.display = 'inline-flex';
    }

    hide() {
        if (this.container) this.container.style.display = 'none';
        if (this.aim) this.aim.style.display = 'none';
        this.reset();
    }

    reset() {
        this.pad?.cancel();
    }
}

/** Picks the neighbour in the club bar */
function stepClub(step) {
    const clubs = [...document.querySelectorAll('.club-item')];
    clubs[clubs.findIndex(club => club.classList.contains('active')) + step]?.click();
}
