import test from 'node:test';
import assert from 'node:assert/strict';

import { finalLines } from '../../js/ui/RoundEnd.js';

test('final scores list the best round first', () => {
    const standings = [{ name: 'Ann', total: 14, toPar: 3 }, { name: 'Bob', total: 10, toPar: -1 }, { name: 'Cat', total: 11, toPar: 0 }];
    assert.deepEqual(finalLines(standings), ['Bob · 10 strokes (-1)', 'Cat · 11 strokes (E)', 'Ann · 14 strokes (+3)']);
    assert.equal(standings[0].name, 'Ann');
});
