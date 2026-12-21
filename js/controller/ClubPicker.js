// ClubPicker.js - Steps through the bag on the player's own turn; the host owns the actual club
import { getAllClubs, getClubReach } from '../clubs.js';

export const BAG = Object.freeze(Object.keys(getAllClubs()));

/**
 * @param {string} club - Current club key
 * @param {number} step - 1 for the next shorter club, -1 for the next longer one
 * @returns {string|null} The club key, or null at the end of the bag
 */
export function nextClub(club, step) {
    const index = BAG.indexOf(club);
    return index === -1 ? null : BAG[index + step] ?? null;
}

export class ClubPicker {
    /**
     * @param {Object} options - locked() is true while a swing or aim is under way
     */
    constructor({ root, client, locked = () => false }) {
        this.root = root;
        this.client = client;
        this.locked = locked;
        [this.longer, this.name, this.shorter] = root.children;
        this.longer.addEventListener('click', () => this.step(-1));
        this.shorter.addEventListener('click', () => this.step(1));
    }

    step(step) {
        const club = nextClub(this.client.state.club ?? this.client.state.update?.club, step);
        return Boolean(club) && !this.locked() && this.client.chooseClub(club);
    }

    render(state) {
        const club = state.club ?? state.update?.club;
        this.root.hidden = !this.client.isMyTurn() || !BAG.includes(club);
        if (this.root.hidden) return;

        this.name.textContent = `${getAllClubs()[club].displayName} · up to ${Math.round(getClubReach(club))} yds`;
        this.longer.disabled = this.locked() || !nextClub(club, -1);
        this.shorter.disabled = this.locked() || !nextClub(club, 1);
    }
}
