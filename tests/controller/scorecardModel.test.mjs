import test from 'node:test';
import assert from 'node:assert/strict';
import { markFor, scorecard } from '../../js/controller/scorecardModel.js';

const course = { name: 'Fife Old Links', location: 'Fife', holes: Array.from({ length: 18 }, (_, i) => ({ number: i + 1, par: 4, yards: 400 })) };
const player = { id: 'a', name: 'Ann', connected: true, mode: 'classic', strokes: 2, toPar: 1, total: 9, scores: [4, 5] };

test('eighteen holes make two pages, with out, in and total where a real card has them', () => {
    const { pages, players } = scorecard({ course, update: { hole: 3, par: 4, round: { first: 1, count: 18, pars: [4, 4, 4] }, standings: [player] }, room: { captainId: 'a' }, playerId: 'a' });
    assert.deepEqual(pages.map(page => [page.label, page.holes.length, page.sums.map(item => item.label).join()]), [['Front nine', 9, 'Out'], ['Back nine', 9, 'In,Total,+/−']]);
    assert.deepEqual([pages[0].sums[0].par, pages[1].sums[1].par, pages[1].sums[1].yards], [36, 72, 7200]);
    const [ann] = players;
    assert.deepEqual([ann.cells[1].text, ann.cells[2].mark, ann.cells[3], ann.cells[4]], ['4', 'bogey', { text: '2', mark: '', live: true }, undefined]);
    assert.deepEqual([ann.cells.out.text, ann.cells.in, ann.cells.total.text, ann.cells.toPar.text], ['9', undefined, '9', '+1']);
    assert.deepEqual([ann.me, ann.note, ann.standing], [true, 'Captain · Classic', '+1 thru 2']);
});

test('nine holes make one page, and generated holes show the pars played so far', () => {
    const { pages } = scorecard({ update: { hole: 2, par: 3, round: { first: 1, count: 9, pars: [5, 3] }, standings: [player] } });
    assert.equal(pages.length, 1);
    assert.deepEqual(pages[0].holes.slice(0, 3).map(hole => hole.par), [5, 3, null]);
    assert.deepEqual(pages[0].sums.map(item => [item.label, item.par]), [['Total', null], ['+/−', null]]);
});

test('the lobby shows who has joined before any score', () => {
    const card = scorecard({ course, room: { captainId: 'b', players: [{ id: 'b', name: 'Bob', connected: false, mode: 'trackball' }] } });
    assert.deepEqual([card.players[0].name, card.players[0].note, card.players[0].cells], ['Bob', 'Captain · Trackball · reconnecting', {}]);
});

test('scores are ringed under par and boxed over it', () => {
    assert.deepEqual([2, 3, 4, 5, 6].map(strokes => markFor(strokes, 4)), ['eagle', 'birdie', '', 'bogey', 'double']);
});

test('a short round is one page named after its holes', () => {
    const { pages } = scorecard({ update: { hole: 2, par: 4, round: { first: 1, count: 3, pars: [4, 4, 3] }, standings: [] } });
    assert.deepEqual(pages.map(page => [page.label, page.holes.length, page.sums.map(item => item.label).join()]), [['Holes 1–3', 3, 'Total,+/−']]);
});
