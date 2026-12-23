// scorecardModel.js - What goes in each box of the round's scorecard
import { INPUT_MODE_LABELS } from '../net/protocol.js';

const FRONT_NINE = 9;
const sum = values => values.reduce((total, value) => total + value, 0);
const known = values => values.filter(value => Number.isFinite(value));
const fullSum = values => values.length && known(values).length === values.length ? sum(values) : null;

export const toParText = toPar => toPar === 0 ? 'E' : toPar > 0 ? `+${toPar}` : String(toPar);

/** The mark golfers put round a score: rings for under par, boxes for over */
export function markFor(strokes, par) {
    if (!Number.isFinite(strokes) || !Number.isFinite(par) || strokes === par) return '';
    if (strokes < par) return strokes <= par - 2 ? 'eagle' : 'birdie';
    return strokes >= par + 2 ? 'double' : 'bogey';
}

function noteFor(player) {
    const mode = INPUT_MODE_LABELS[player.mode] ?? '';
    return [player.captain ? 'Captain' : '', mode, player.connected === false ? 'reconnecting' : ''].filter(Boolean).join(' · ');
}

/**
 * @param {Object} from - update: latest game:update; room: latest room:state; course: entry of courses/index.json, or null
 * @returns {Object} { title, current, pages: [{ label, holes, sums }], players: [{ id, name, note, live, cells }] }
 *   A sum is { key, label, par, yards }; a player's cells are { [hole number or sum key]: { text, mark } }
 */
export function scorecard({ update = null, room = null, course = null, playerId = null }) {
    const first = update?.round?.first ?? 1;
    const count = update?.round?.count ?? Math.max(FRONT_NINE, course?.holes.length ?? 0);
    const current = update?.hole ?? null;
    const holes = Array.from({ length: count }, (_, i) => {
        const number = first + i;
        const printed = course?.holes.find(hole => hole.number === number);
        return { number, par: printed?.par ?? update?.round?.pars?.[i] ?? (number === current ? update.par : null), yards: printed?.yards ?? null };
    });

    const nines = [holes.filter(hole => hole.number <= FRONT_NINE), holes.filter(hole => hole.number > FRONT_NINE)].filter(nine => nine.length);
    const total = (key, label, of) => ({ key, label, holes: of, par: fullSum(of.map(hole => hole.par)), yards: fullSum(of.map(hole => hole.yards)) });
    const pages = nines.map((nine, i) => ({
        label: count < FRONT_NINE ? `Holes ${first}–${first + count - 1}` : nine[0].number > FRONT_NINE ? 'Back nine' : 'Front nine',
        holes: nine,
        sums: [
            ...(nines.length > 1 ? [total(i ? 'in' : 'out', i ? 'In' : 'Out', nine)] : []),
            ...(i === nines.length - 1 ? [total('total', 'Total', holes), { key: 'toPar', label: '+/−', par: null, yards: null }] : [])
        ]
    }));

    const captainId = room?.captainId;
    const listed = update?.standings?.length ? update.standings : room?.players ?? [];
    const players = listed.map((player) => {
        const scores = player.scores ?? [];
        const cells = {};
        holes.forEach((hole, i) => {
            if (Number.isFinite(scores[i])) cells[hole.number] = { text: String(scores[i]), mark: markFor(scores[i], hole.par) };
            else if (hole.number === current && player.strokes > 0) cells[hole.number] = { text: String(player.strokes), mark: '', live: true };
        });
        for (const { key, holes: summed } of pages.flatMap(page => page.sums)) {
            const strokes = summed ? known(summed.map(hole => scores[hole.number - first])) : [];
            if (strokes.length) cells[key] = { text: String(sum(strokes)), mark: '' };
        }
        const played = known(scores).length;
        if (played) cells.toPar = { text: toParText(player.toPar), mark: '' };
        return {
            id: player.id,
            name: player.name,
            note: noteFor({ ...player, captain: player.captain ?? player.id === captainId }),
            standing: played ? `${toParText(player.toPar)} thru ${played}` : '',
            me: player.id === playerId,
            cells
        };
    });
    return { title: course?.name ?? 'PlatinumTee', place: course?.location ?? '', current, pages, players };
}
