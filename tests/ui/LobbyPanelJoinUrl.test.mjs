import test from 'node:test';
import assert from 'node:assert/strict';

import { buildJoinUrl, LAN_ONLY_NOTE } from '../../js/net/joinUrl.js';

const localhost = { hostname: 'localhost', protocol: 'http:', origin: 'http://localhost:8000' };

test('the public HTTPS origin wins over LAN hosts and the current page', () => {
    assert.deepEqual(
        buildJoinUrl({ code: 'ABCD', publicOrigin: 'https://platinumtee.futurepr0n.com', joinHosts: ['192.168.1.5:8000'], location: localhost }),
        { url: 'https://platinumtee.futurepr0n.com/controller.html?room=ABCD', note: '' }
    );
});

test('LAN-only rooms advertise the LAN address with the Classic and Trackball note', () => {
    assert.deepEqual(
        buildJoinUrl({ code: 'ABCD', publicOrigin: null, joinHosts: ['192.168.1.5:8000'], location: localhost }),
        { url: 'http://192.168.1.5:8000/controller.html?room=ABCD', note: LAN_ONLY_NOTE }
    );
    assert.equal(
        buildJoinUrl({ code: 'ABCD', joinHosts: ['10.0.0.2:8000'], location: { hostname: '192.168.1.9', protocol: 'http:', origin: 'http://192.168.1.9:8000' } }).url,
        'http://192.168.1.9:8000/controller.html?room=ABCD'
    );
    assert.equal(buildJoinUrl({ code: 'ABCD', joinHosts: [], location: localhost }).url, 'http://localhost:8000/controller.html?room=ABCD');
});

test('a missing or malformed room code yields no link', () => {
    assert.equal(buildJoinUrl({ code: null, publicOrigin: 'https://x.example' }).url, '');
    assert.equal(buildJoinUrl({ code: 'AB<>', publicOrigin: 'https://x.example' }).url, '');
});
