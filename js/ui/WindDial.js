// WindDial.js - Wind for the shot in view: the arrow turns with the camera, so up always means away from you
import { COMPASS } from '../weather/conditions.js';

const SVG = 'http://www.w3.org/2000/svg';
const STILL_MPH = 1;
const turn = degrees => ((degrees % 360) + 360) % 360;

/** How a wind blowing `relative` degrees right of straight ahead helps or hurts */
export function windEffect(relative) {
    const angle = ((turn(relative) + 180) % 360) - 180;
    const side = angle > 0 ? 'to the right' : 'to the left';
    const size = Math.abs(angle);
    if (size <= 22.5) return { text: 'Helping', kind: 'helping' };
    if (size < 67.5) return { text: `Helping, ${side}`, kind: 'helping' };
    if (size <= 112.5) return { text: side[0].toUpperCase() + side.slice(1), kind: 'across' };
    if (size < 157.5) return { text: `Into you, ${side}`, kind: 'hurting' };
    return { text: 'Into you', kind: 'hurting' };
}

/** @returns {string} For example "NW": where the wind comes from */
export function compassName(direction, bearing) {
    return COMPASS[Math.round(turn(direction + 180 + bearing) / 45) % 8];
}

export class WindDial {
    /** @param {HTMLElement} element - Filled with the dial */
    constructor(element) {
        this.element = element;
        this.wind = { direction: 0, speed: 0 };
        this.facing = 0;
        this.bearing = null;
        element.classList.add('wind-dial');
        const svg = document.createElementNS(SVG, 'svg');
        svg.setAttribute('viewBox', '-24 -24 48 48');
        svg.setAttribute('aria-hidden', 'true');
        const draw = (name, attributes, parent = svg) => {
            const shape = document.createElementNS(SVG, name);
            for (const [key, value] of Object.entries(attributes)) shape.setAttribute(key, value);
            return parent.appendChild(shape);
        };
        draw('circle', { r: 22, class: 'wind-rim' });
        for (let i = 0; i < 8; i++) draw('path', { d: 'M0 -22V-19', transform: `rotate(${i * 45})`, class: 'wind-tick' });
        this.arrow = draw('g', { class: 'wind-arrow' });
        draw('path', { d: 'M0 -17 L9 -3 L3 -5.5 L3 16 L0 13.5 L-3 16 L-3 -5.5 L-9 -3 Z' }, this.arrow);
        this.calm = draw('circle', { r: 5, class: 'wind-calm' });

        const text = document.createElement('div');
        text.className = 'wind-text';
        this.speed = text.appendChild(document.createElement('strong'));
        this.effect = text.appendChild(document.createElement('span'));
        this.note = text.appendChild(document.createElement('small'));
        element.replaceChildren(svg, text);
        this.render();
    }

    /** @param {number|null} bearing - Compass degrees from tee to green, when the hole is a real place */
    set(wind, bearing = null) {
        Object.assign(this, { wind, bearing });
        this.render();
    }

    setNote(text) {
        this.note.textContent = text;
    }

    /** Call every frame; it only redraws once the view has turned */
    face(camera) {
        const [, , , , , , , , x, , z] = camera.matrixWorld.elements; // The camera looks along its own -z
        if (Math.hypot(x, z) < 1e-3) return;
        const facing = Math.atan2(-x, z) * 180 / Math.PI;
        if (Math.abs(((facing - this.facing + 540) % 360) - 180) < 0.7) return;
        this.facing = facing;
        this.render();
    }

    render() {
        const { direction, speed, gust } = this.wind;
        const isStill = speed < STILL_MPH;
        const { text, kind } = windEffect(direction - this.facing);
        this.element.dataset.wind = isStill ? 'still' : kind;
        this.arrow.setAttribute('transform', `rotate(${(direction - this.facing).toFixed(1)}) scale(${(0.72 + Math.min(1, speed / 25) * 0.28).toFixed(2)})`);
        this.arrow.style.display = isStill ? 'none' : '';
        this.calm.style.display = isStill ? '' : 'none';
        this.speed.textContent = isStill ? 'Calm' : `${Math.round(speed)} mph`;
        const from = Number.isFinite(this.bearing) ? ` · ${compassName(direction, this.bearing)}` : '';
        this.effect.textContent = isStill ? 'No wind' : `${text}${from}${gust > speed + 3 ? ` · gusts ${gust}` : ''}`;
    }
}
