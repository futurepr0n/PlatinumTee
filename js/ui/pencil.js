// pencil.js - Handwritten capitals and figures drawn as pencil strokes, so they look the same on every device
import { SIGNATURE_HEIGHT, SIGNATURE_WIDTH, strokePath } from '../net/signature.js';

const SVG = 'http://www.w3.org/2000/svg';
const HEIGHT = 32;
// [width, strokes] for each character, on a line 32 high
const GLYPHS = {
    0: [18, 'M9 4C3 5 2 13 3 19C4 26 8 29 12 27C17 24 17 13 15 8C14 4 11 3 7 6'],
    1: [12, 'M3 9L8 4C8 12 7 20 7 28'],
    2: [18, 'M3 9C4 4 13 2 14 8C15 14 6 20 2 27C7 26 12 27 16 26'],
    3: [17, 'M3 6C7 3 14 3 13 8C12 12 8 14 6 14C12 14 16 18 14 23C12 28 6 29 2 25'],
    4: [19, 'M11 4C8 10 5 15 2 19C7 19 12 19 17 18M12 12C12 18 11 23 11 29'],
    5: [17, 'M15 4L5 5L4 14C9 11 15 14 15 19C15 26 8 29 2 26'],
    6: [17, 'M13 4C7 7 3 14 3 21C4 28 12 29 14 23C15 17 8 14 4 20'],
    7: [18, 'M2 5C7 5 12 5 16 4C12 11 8 19 6 28'],
    8: [17, 'M13 7C10 2 3 4 4 9C5 14 14 16 14 22C13 29 3 29 3 22C3 17 13 12 13 7'],
    9: [17, 'M14 9C12 3 4 4 3 10C3 16 11 17 14 9C14 16 12 23 9 28'],
    '+': [17, 'M3 17C7 17 11 16 14 16M8 11C9 15 8 19 8 23'],
    '-': [15, 'M3 17C6 16 9 17 12 16'],
    '.': [7, 'M3 27L4 28'],
    "'": [7, 'M4 4L3 9'],
    ' ': [9, ''],
    A: [19, 'M2 28C5 20 8 12 10 4C12 12 14 20 17 28M5 20C9 19 12 19 15 19'],
    B: [18, 'M4 4C4 12 4 20 3 28M4 5C10 2 15 5 13 10C12 14 8 15 4 15C11 14 17 17 15 23C13 28 7 28 3 28'],
    C: [18, 'M16 8C13 3 7 3 4 10C1 18 4 27 10 28C13 28 15 26 17 24'],
    D: [19, 'M4 4C4 12 4 20 3 28M3 5C11 3 17 9 17 16C16 24 10 28 3 28'],
    E: [17, 'M15 4C11 5 7 5 4 5C4 13 4 20 3 28C7 28 12 28 16 27M4 16C7 16 10 15 13 15'],
    F: [16, 'M15 4C11 5 7 5 4 5C4 13 4 20 3 28M4 16C7 16 10 15 13 15'],
    G: [19, 'M16 8C13 3 7 3 4 10C1 18 4 27 10 28C15 28 17 23 16 17L10 18'],
    H: [19, 'M4 4C4 12 3 20 3 28M16 4C16 12 15 20 16 28M4 16C8 16 12 15 16 15'],
    I: [9, 'M5 4C5 12 4 20 4 28'],
    J: [16, 'M13 4C13 12 13 19 12 23C11 29 4 29 2 23'],
    K: [18, 'M4 4C4 12 3 20 3 28M15 4C12 10 8 14 4 17C9 19 13 24 16 28'],
    L: [16, 'M4 4C4 12 3 20 3 28C7 28 11 28 15 27'],
    M: [23, 'M2 28C3 20 4 12 5 4C7 10 9 16 11 21C13 15 15 10 17 4C18 12 19 20 20 28'],
    N: [20, 'M3 28C3 20 4 12 4 4C8 12 12 20 16 28C16 20 16 12 17 4'],
    O: [19, 'M10 4C4 5 2 12 3 18C4 26 9 29 13 27C18 23 18 12 15 7C13 4 10 3 7 6'],
    P: [17, 'M4 4C4 12 3 20 3 28M4 5C11 2 16 6 14 12C12 17 8 17 4 17'],
    Q: [20, 'M10 4C4 5 2 12 3 18C4 26 9 29 13 27C18 23 18 12 15 7C13 4 10 3 7 6M11 21C13 24 16 27 18 29'],
    R: [18, 'M4 4C4 12 3 20 3 28M4 5C11 2 16 6 14 12C12 17 8 17 4 17M8 17C10 21 13 25 16 28'],
    S: [17, 'M14 7C11 2 4 4 4 10C5 15 14 15 14 21C13 29 5 29 2 24'],
    T: [19, 'M2 5C7 5 13 4 18 4M10 5C10 13 9 20 9 28'],
    U: [19, 'M3 4C3 12 2 20 5 25C8 29 14 28 15 22C16 16 16 10 16 4'],
    V: [18, 'M2 4C5 12 7 20 9 28C12 20 14 12 17 4'],
    W: [23, 'M2 4C3 12 5 20 7 28C8 22 10 16 11 11C13 17 14 22 16 28C18 20 20 12 21 4'],
    X: [18, 'M3 4C7 12 12 20 16 28M16 4C12 12 7 20 2 28'],
    Y: [18, 'M2 4C4 9 7 13 10 16M17 4C14 12 9 20 6 28'],
    Z: [18, 'M3 5C8 5 12 5 16 4C11 12 7 20 2 27C7 28 12 27 17 27']
};

/**
 * Lays the text out by hand: each character leans a little differently, the same way every time
 * @returns {{width: number, marks: Array}|null} null when a character has no strokes here, so ordinary text must do
 */
export function writeOut(text) {
    const letters = [...String(text).normalize('NFD').replace(/\p{M}/gu, '').replace(/[’‘]/g, "'").toUpperCase()];
    if (!letters.length || letters.some(letter => !Object.hasOwn(GLYPHS, letter))) return null;
    let x = 1;
    const marks = [];
    letters.forEach((letter, i) => {
        const [width, d] = GLYPHS[letter];
        const mood = letter.codePointAt(0) * 7 + i * 5;
        if (d) marks.push({ d, x, y: (mood % 5 - 2) * 0.4, lean: (mood % 7 - 3) * 1.1 });
        x += width;
    });
    return { width: x + 1, marks };
}

/** @returns {Element} The text in pencil; decorative, so the caller labels it for screen readers */
export function pencil(text, doc = document) {
    const layout = writeOut(text);
    if (!layout) return Object.assign(doc.createElement('span'), { className: 'pencil-text', textContent: String(text) });
    const svg = doc.createElementNS(SVG, 'svg');
    svg.setAttribute('class', 'pencil');
    svg.setAttribute('viewBox', `0 0 ${layout.width} ${HEIGHT}`);
    for (const { d, x, y, lean } of layout.marks) {
        for (const [className, shift] of [['pencil-line', 0], ['pencil-grain', 0.7]]) { // A second faint pass looks like graphite
            const path = doc.createElementNS(SVG, 'path');
            path.setAttribute('class', className);
            path.setAttribute('d', d);
            path.setAttribute('transform', `translate(${x + shift} ${y + shift}) rotate(${lean} 9 16)`);
            svg.append(path);
        }
    }
    return svg;
}

/** A signature in the same pencil; the caller labels it with the name */
export function pencilStrokes(strokes, doc = document) {
    const svg = doc.createElementNS(SVG, 'svg');
    svg.setAttribute('class', 'pencil signed');
    svg.setAttribute('viewBox', `0 0 ${SIGNATURE_WIDTH} ${SIGNATURE_HEIGHT}`);
    for (const stroke of strokes) {
        for (const className of ['pencil-line', 'pencil-grain']) {
            const path = doc.createElementNS(SVG, 'path');
            path.setAttribute('class', className);
            path.setAttribute('d', strokePath(stroke));
            svg.append(path);
        }
    }
    return svg;
}
