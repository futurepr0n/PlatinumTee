import test from 'node:test';
import assert from 'node:assert/strict';

function fakeEl(tag) {
    return {
        tag, children: [], hidden: false, textContent: '', width: 0, height: 0, rects: 0,
        classList: { contains: () => false, toggle() {} },
        addEventListener() {},
        append(...c) { this.children.push(...c); },
        appendChild(c) { this.children.push(c); },
        replaceChildren(...c) { this.children = c; },
        getContext() {
            const el = this;
            return { fillStyle: '', fillRect() { el.rects++; } };
        }
    };
}

async function panel() {
    globalThis.document = { createElement: fakeEl };
    globalThis.window = { location: { hostname: 'localhost', protocol: 'http:', origin: 'http://localhost:8000' } };
    const { LobbyPanel } = await import('../../js/ui/LobbyPanel.js');
    return new LobbyPanel({ onStart() {}, onNextHole() {}, root: fakeEl('div') });
}

test('the lobby shows the production join link, a QR code, the captain and player modes', async () => {
    const lobby = await panel();
    lobby.render({
        code: 'ABCD',
        phase: 'lobby',
        players: [{ id: 'a', name: 'Ann', connected: true, mode: 'classic', strokes: 0, toPar: 0 }],
        currentId: null,
        joinHosts: ['192.168.1.5:8000'],
        publicOrigin: 'https://platinumtee.futurepr0n.com',
        captainName: 'Ann',
        spectators: 1
    });
    assert.equal(lobby.joinUrl.textContent, 'https://platinumtee.futurepr0n.com/controller.html?room=ABCD');
    assert.equal(lobby.joinNote.textContent, '');
    assert.equal(lobby.qr.hidden, false);
    assert.ok(lobby.qr.width > 0);
    assert.ok(lobby.qr.rects > 100);
    assert.match(lobby.status.textContent, /Waiting for Ann to start\./);
    assert.match(lobby.status.textContent, /1 watching/);
    assert.match(lobby.list.children[0].textContent, /^Ann · Classic — /);
});

test('LAN-only rooms show the Classic and Trackball note and no code hides the QR', async () => {
    const lobby = await panel();
    lobby.render({ code: 'ABCD', phase: 'lobby', players: [], currentId: null, joinHosts: ['192.168.1.5:8000'], publicOrigin: null });
    assert.equal(lobby.joinUrl.textContent, 'http://192.168.1.5:8000/controller.html?room=ABCD');
    assert.equal(lobby.joinNote.textContent, 'Classic and Trackball only');

    lobby.render({ code: null, phase: 'lobby', players: [], currentId: null });
    assert.equal(lobby.qr.hidden, true);
});
