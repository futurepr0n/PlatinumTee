import test from 'node:test';
import assert from 'node:assert/strict';
import { writeOut } from '../../js/ui/pencil.js';

test('names are written in capitals, accents and all, the same way every time', () => {
    assert.deepEqual(writeOut('Zoë'), writeOut('ZOE'));
    assert.equal(writeOut("O’Neil 2").marks.length, 7, 'the space draws nothing');
    assert.ok(writeOut('ANN').marks[1].x > writeOut('ANN').marks[0].x);
    for (const text of ['ABCDEFGHIJKLMNOPQRSTUVWXYZ', '0123456789', "+-.'"]) assert.equal(writeOut(text).marks.length, text.length);
});

test('a name with other characters falls back to ordinary text', () => {
    for (const name of ['山田', 'Ann🏌', '', 'constructor_']) assert.equal(writeOut(name), null, name);
});
