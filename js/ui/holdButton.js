// holdButton.js - A button that acts only while it is held, by finger, mouse or keyboard
export function bindHoldButton(button, onHold) {
    let isHeld = false;
    const set = (held) => {
        if (held === isHeld) return;
        isHeld = held;
        button.classList.toggle('held', held);
        onHold(held);
    };
    const release = () => set(false);
    button.addEventListener('pointerdown', (event) => {
        if (event.button || button.disabled) return;
        event.preventDefault();
        try {
            button.setPointerCapture?.(event.pointerId);
        } catch { /* The finger is already up */ }
        set(true);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) button.addEventListener(type, release);
    button.addEventListener('keydown', (event) => {
        if (event.key !== ' ' && event.key !== 'Enter') return;
        event.preventDefault();
        event.stopPropagation(); // Otherwise the same key swings
        set(true);
    });
    button.addEventListener('keyup', release);
    button.addEventListener('contextmenu', event => event.preventDefault());
    globalThis.addEventListener?.('blur', release);
    return { release };
}
