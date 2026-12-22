import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { flagFor } from '../../js/ui/countryFlag.js';

test('every course has its country flag, and invented places have none', async () => {
    const { courses } = JSON.parse(await readFile(new URL('../../courses/index.json', import.meta.url)));
    for (const { id, location } of courses) assert.ok(flagFor(location), `${id}: add ${location} to countryFlag.js`);
    assert.equal(flagFor('Oakville, Ontario').name, 'Canada');
    assert.equal(flagFor('Augusta, Georgia').name, 'United States');
    assert.equal(flagFor('Paarl, Western Cape').name, 'South Africa');
    assert.equal(flagFor('New holes every round'), null);
});
