// hold.js - The first pointer owns a hold; extra fingers are ignored and
// cancelling the owning pointer aborts the attempt.
// Ported from the putt game (futurepr0n/putt, public/hold.js at 642993c).
// `env` defaults to the browser globals and can be replaced in tests.

export function createHold(onCancel, report = () => {}, env = globalThis) {
    const { window, document } = env;
    let owner = null;
    const pointer = 'PointerEvent' in window;
    const down = pointer ? 'pointerdown' : 'touchstart';
    const up = pointer ? 'pointerup' : 'touchend';
    const cancel = pointer ? 'pointercancel' : 'touchcancel';
    let blockClick = false;
    const ignored = new Set();
    const ids = e => pointer ? [e.pointerId] : Array.from(e.changedTouches, t => t.identifier);

    function finish(reason, e) {
        if (!owner || (e && !ids(e).includes(owner.id))) return;
        const { el, id, end } = owner;
        owner = null;
        report(reason || 'release');
        if (pointer && el.hasPointerCapture(id)) el.releasePointerCapture(id);
        if (reason) onCancel(reason);
        else end();
    }

    document.addEventListener(down, e => {
        blockClick = !!owner;
        if (!owner) return;
        ids(e).forEach(id => ignored.add(id));
        report('extra contact');
        if (e.cancelable) e.preventDefault();
        e.stopImmediatePropagation();
    }, { capture: true, passive: false });

    for (const type of [up, cancel]) {
        document.addEventListener(type, e => {
            for (const id of ids(e)) {
                if (ignored.delete(id)) {
                    blockClick = true;
                    report('extra contact ended');
                    if (e.cancelable) e.preventDefault();
                }
            }
            finish(type === cancel ? 'Touch interrupted' : null, e);
        }, { capture: true, passive: false });
    }

    document.addEventListener('click', e => {
        if (owner || (blockClick && e.detail !== 0)) {
            e.preventDefault();
            e.stopImmediatePropagation();
        }
    }, true);

    function bind(el, start, end) {
        el.addEventListener(down, e => {
            if (owner || (pointer && e.button !== 0)) return;
            if (e.cancelable) e.preventDefault();
            const id = ids(e)[0];
            if (pointer) {
                try { el.setPointerCapture(id); } catch { return; }
            }
            if (start() === false) {
                if (pointer && el.hasPointerCapture(id)) el.releasePointerCapture(id);
                return;
            }
            owner = { id, el, end };
            report('press');
        }, { passive: false });
        if (pointer) el.addEventListener('lostpointercapture', e => {
            if (owner?.el === el) finish('Touch capture lost', e);
        });
    }
    return { bind, cancel: finish, active: () => owner?.el };
}

export default createHold;
