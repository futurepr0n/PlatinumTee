// overlay.js - Whose turn, club, yards and standings over the watch view
import { getClub } from '../clubs.js';
import { creditOf } from '../courses/courseStore.js';

const PHASE_TEXT = {
    lobby: 'Waiting for the round to start',
    waiting: 'Waiting for players to reconnect',
    'hole-complete': 'Hole complete',
    'round-complete': 'Round complete'
};

const formatToPar = toPar => (toPar === 0 ? 'E' : toPar > 0 ? `+${toPar}` : String(toPar));

/**
 * @param {Object|null} update - Latest game:update
 * @param {Object|null} hole - Latest game:hole
 * @param {Object|null} [room] - Latest room:state, for the lobby before any update
 * @returns {Object} { heading, turn, standings: [{ id, text }] }
 */
function overlayLines(update, hole, room = null) {
    const holeNumber = hole?.hole ?? update?.hole;
    const par = hole?.par ?? update?.par;
    const heading = holeNumber ? [`Hole ${holeNumber}`, par ? `Par ${par}` : null, hole ? `${hole.yards} yds` : null].filter(Boolean).join(' · ') : '';

    const phase = update?.phase ?? room?.phase;
    let turn = phase ? PHASE_TEXT[phase] ?? '' : 'Connecting to the round';
    const name = typeof update?.turnPlayerName === 'string' ? update.turnPlayerName : null;
    if (update?.phase === 'aiming' && name) {
        const club = getClub(update.club)?.displayName;
        const yards = Number.isFinite(update.yardsRemaining) ? `${update.yardsRemaining} yds to go` : null;
        turn = [`${name} to play`, club, yards].filter(Boolean).join(' · ');
    } else if (update?.phase === 'in-flight') {
        turn = name ? `${name}'s ball in flight` : 'Ball in flight';
    }

    const standings = Array.isArray(update?.standings) ? update.standings.map(player => ({
        id: player.id,
        text: `${player.name}  ${player.total} (${formatToPar(player.toPar)})${player.strokes ? ` · ${player.strokes} this hole` : ''}`
    })) : [];
    return { heading, turn, standings };
}

/**
 * Draws the overlay into a container element, creating it on first use
 * @returns {HTMLElement} The overlay element
 */
function renderOverlay(container, existing, model) {
    const overlay = existing ?? container.appendChild(document.createElement('div'));
    overlay.className = 'watch-overlay';

    const { heading, turn, standings } = overlayLines(model.update, model.hole, model.room);
    const headingEl = document.createElement('div');
    headingEl.className = 'watch-heading';
    headingEl.textContent = heading;
    const turnEl = document.createElement('div');
    turnEl.className = 'watch-turn';
    turnEl.textContent = turn;
    const list = document.createElement('ol');
    list.className = 'watch-standings';
    list.replaceChildren(...standings.map(({ id, text }) => {
        const item = document.createElement('li');
        const swatch = document.createElement('span');
        swatch.className = 'watch-swatch';
        swatch.style.background = model.colorOf(id);
        item.append(swatch, document.createTextNode(text));
        return item;
    }));
    const credit = document.createElement('div');
    credit.className = 'watch-credit';
    credit.textContent = model.hole?.course ? ['© OpenStreetMap contributors', creditOf(model.hole.course)].filter(Boolean).join(' · ') : '';
    overlay.replaceChildren(headingEl, turnEl, list, credit);
    return overlay;
}

export { overlayLines, renderOverlay };
