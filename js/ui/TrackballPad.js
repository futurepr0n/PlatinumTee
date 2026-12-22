// TrackballPad.js - The trackball dial shared by the game screen and the phone controller
import { interpretTrackballGesture, readSwingZones } from '../shotControls/TrackballGesture.js';
import { getClubTravel } from '../clubs.js';
import { BACK_ZONES, FORWARD_ZONES, PATH_NAMES, SWING_PATHS } from '../shotControls/swingPaths.js';

const HINT = 'Pull back to A–C, then swing through 1–3';
const PUTT_HINT = 'Pull back, then stroke through. Longer goes farther';
const DESIGN_SIZE = 280; // Putts on a larger dial are measured as if on one this wide, so size adds control
const CENTRE = 150;
const BALL_SIZE = 104; // In dial units, out of 300
const DIMPLES = 130;
const SPIN_DAMPING = 0.93;
const REST_SPIN = 0.002;
const PAUSE_ENDS_SWING_MS = 180, PAUSE_ENDS_PUTT_MS = 400; // Putts are slower
const OUTSIDE_MARGIN = 32;

const radians = degrees => degrees * Math.PI / 180;
const around = (degrees, radius) => [CENTRE + Math.sin(radians(degrees)) * radius, CENTRE - Math.cos(radians(degrees)) * radius];
const point = ([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`;

function zoneMarkup(zone, degrees, kind) {
    const [x, y] = around(degrees, 108);
    const corners = [around(degrees, 134), around(degrees - 13, 97), around(degrees + 13, 97)].map(point).join(' ');
    return `<g class="tb-zone tb-${kind}" data-zone="${zone}"><polygon points="${corners}"/><text x="${x.toFixed(1)}" y="${y.toFixed(1)}">${zone}</text></g>`;
}

/** A small arrow tracing where the ball goes, centred on 0,0 */
function pathMarkup({ start, curve }) {
    const from = start * 35;
    const to = from + curve * 115;
    const bend = [Math.sin(radians(from)) * 12, -Math.cos(radians(from)) * 12];
    const end = [bend[0] + Math.sin(radians(to)) * 11, bend[1] - Math.cos(radians(to)) * 11];
    const dx = -(Math.min(0, bend[0], end[0]) + Math.max(0, bend[0], end[0])) / 2;
    const dy = -(Math.min(0, bend[1], end[1]) + Math.max(0, bend[1], end[1])) / 2;
    return `<g transform="translate(${dx.toFixed(1)} ${dy.toFixed(1)})"><path d="M0 0Q${point(bend)} ${point(end)}"/>`
        + `<polygon points="0,-5 4,2 -4,2" transform="translate(${point(end)}) rotate(${to.toFixed(0)})"/></g>`;
}

const chartMarkup = () => SWING_PATHS.map(path => `<li data-path="${path.id}" title="${path.name}"><b><i>${path.id[0]}</i>${path.id[1]}</b>`
    + `<svg viewBox="-15 -17 30 34" aria-hidden="true">${pathMarkup(path)}</svg></li>`).join('');

function dialMarkup() {
    const textArc = (id, radius, sweep) => `<path id="${id}" fill="none" d="M${CENTRE - radius} ${CENTRE}A${radius} ${radius} 0 0 ${sweep} ${CENTRE + radius} ${CENTRE}"/>`;
    return `
        <ol class="tb-chart" aria-label="Ball paths">${chartMarkup()}</ol>
        <div class="tb-dial">
            <svg viewBox="0 0 300 300" aria-hidden="true">
                <defs>${textArc('tb-arc-top', 66, 1)}${textArc('tb-arc-bottom', 74, 0)}</defs>
                <circle class="tb-plate" cx="150" cy="150" r="146"/>
                <circle class="tb-rim" cx="150" cy="150" r="141"/>
                <circle class="tb-well" cx="150" cy="150" r="84"/>
                ${FORWARD_ZONES.map((zone, i) => zoneMarkup(zone, (i - 1) * 45, 'forward')).join('')}
                ${BACK_ZONES.map((zone, i) => zoneMarkup(zone, 180 - (i - 1) * 45, 'back')).join('')}
                <text class="tb-label"><textPath href="#tb-arc-top" startOffset="50%">FORWARD SWING</textPath></text>
                <text class="tb-label"><textPath href="#tb-arc-bottom" startOffset="50%">BACK SWING</textPath></text>
                <circle class="tb-charge" cx="150" cy="150" r="56" pathLength="100"/>
            </svg>
            <canvas class="tb-ball" aria-hidden="true"></canvas>
            <button class="tb-club" type="button" data-club-step="-1" aria-label="Longer club">‹</button>
            <button class="tb-club" type="button" data-club-step="1" aria-label="Shorter club">›</button>
        </div>
        <output class="tb-readout">${HINT}</output>`;
}

function dimplePoints() {
    return Array.from({ length: DIMPLES }, (_, i) => {
        const y = 1 - 2 * (i + 0.5) / DIMPLES;
        const ring = Math.sqrt(1 - y * y);
        const turn = i * Math.PI * (3 - Math.sqrt(5));
        return [Math.cos(turn) * ring, y, Math.sin(turn) * ring];
    });
}

/** Rolls points on a unit ball (x right, y down, z toward the player) so its near side moves by dx, dy */
export function rollPoints(points, dx, dy) {
    const angle = Math.hypot(dx, dy);
    if (!angle) return points;
    const ax = -dy / angle;
    const ay = dx / angle;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return points.map(([x, y, z]) => {
        const along = (ax * x + ay * y) * (1 - cos);
        return [x * cos + ay * z * sin + ax * along, y * cos - ax * z * sin + ay * along, z * cos + (ax * y - ay * x) * sin];
    });
}

export class TrackballPad {
    /**
     * @param {HTMLElement} root - Filled with the dial
     * @param {Object} options - onShot(intent); canStart(); onClub(step), -1 for a longer club;
     *   autoFinish ends a swing when it pauses or leaves the dial, for real trackballs that have no release
     */
    constructor(root, { onShot, onClub = () => {}, canStart = () => true, autoFinish = false }) {
        Object.assign(this, { root, onShot, canStart, autoFinish });
        this.points = [];
        this.isPutt = false;
        this.pointerId = null;
        this.finishTimer = null;
        this.frame = null;
        this.spin = [0, 0];
        this.dimples = dimplePoints();

        root.classList.add('trackball');
        root.innerHTML = dialMarkup();
        this.dial = root.querySelector('.tb-dial');
        this.readout = root.querySelector('.tb-readout');
        this.charge = root.querySelector('.tb-charge');
        this.canvas = root.querySelector('.tb-ball');

        root.querySelectorAll('.tb-club').forEach((button) => {
            button.addEventListener('pointerdown', event => event.stopPropagation());
            button.addEventListener('click', () => onClub(Number(button.dataset.clubStep)));
        });
        root.addEventListener('pointerdown', event => this.begin(event));
        root.addEventListener('pointermove', event => this.move(event));
        root.addEventListener('pointerup', event => this.release(event));
        root.addEventListener('pointercancel', event => event.pointerId === this.pointerId && this.cancel());
        this.showPower(0);
        this.drawBall();
    }

    /** The putter turns the dial into a putting pad: length of stroke is all that counts */
    setPutting(isPutt) {
        if (isPutt === this.isPutt) return;
        this.isPutt = isPutt;
        this.root.classList.toggle('putting', isPutt);
        this.cancel();
    }

    begin(event) {
        if (this.pointerId !== null || !this.canStart()) return;
        event.preventDefault();
        this.pointerId = event.pointerId;
        this.root.setPointerCapture(event.pointerId);
        this.scale = this.isPutt ? Math.min(1, DESIGN_SIZE / (this.dial.clientWidth || DESIGN_SIZE)) : 1;
        this.points = [this.pointOf(event)];
        this.show({ back: null, forward: null });
        this.showPower(0);
    }

    move(event) {
        if (event.pointerId !== this.pointerId) return;
        event.preventDefault();
        const next = this.pointOf(event);
        const last = this.points[this.points.length - 1];
        this.points.push(next);
        this.roll((next.x - last.x) / this.scale, (next.y - last.y) / this.scale);

        const result = interpretTrackballGesture(this.points, { isPutt: this.isPutt });
        this.show(readSwingZones(this.points), result);
        clearTimeout(this.finishTimer);
        if (!this.autoFinish || !result.valid) return;
        if (this.isOutside(event)) {
            this.finish();
        } else {
            this.finishTimer = setTimeout(() => this.finish(), this.isPutt ? PAUSE_ENDS_PUTT_MS : PAUSE_ENDS_SWING_MS);
        }
    }

    release(event) {
        if (event.pointerId !== this.pointerId) return;
        this.points.push(this.pointOf(event));
        this.finish();
    }

    /** The path stays lit after a shot, until the next swing or cancel() */
    finish() {
        const { points } = this;
        const result = interpretTrackballGesture(points, { isPutt: this.isPutt });
        this.endGesture();
        if (result.valid) {
            this.show(readSwingZones(points), result);
            this.onShot(result.intent);
        } else {
            this.cancel();
        }
    }

    cancel() {
        this.endGesture();
        this.show({ back: null, forward: null });
        this.showPower(0);
    }

    endGesture() {
        clearTimeout(this.finishTimer);
        this.pointerId = null;
        this.points = [];
    }

    pointOf(event) {
        return { x: event.clientX * this.scale, y: event.clientY * this.scale, t: event.timeStamp };
    }

    isOutside({ clientX: x, clientY: y }) {
        const rect = this.dial.getBoundingClientRect();
        return x < rect.left - OUTSIDE_MARGIN || x > rect.right + OUTSIDE_MARGIN
            || y < rect.top - OUTSIDE_MARGIN || y > rect.bottom + OUTSIDE_MARGIN;
    }

    show({ back, forward }, result = null) {
        this.root.querySelectorAll('.tb-zone').forEach(zone => zone.classList.toggle('lit', zone.dataset.zone === back || zone.dataset.zone === forward));
        if (this.isPutt) {
            const power = result?.valid ? result.intent.power : 0;
            this.showPower(power);
            this.readout.textContent = power ? `Putt about ${Math.max(1, Math.round(getClubTravel('putter', power)))} yds · Power ${Math.round(power * 100)}%` : PUTT_HINT;
            return;
        }
        const path = back && forward ? back + forward : null;
        this.root.querySelectorAll('[data-path]').forEach((tile) => {
            tile.classList.toggle('lit', tile.dataset.path === path);
            tile.classList.toggle('possible', !path && back !== null && tile.dataset.path[0] === back);
        });
        const power = result?.valid ? result.intent.power : 0;
        this.showPower(power);
        if (path) this.readout.textContent = `${path} · ${PATH_NAMES[path]} · Power ${Math.round(power * 100)}%`;
        else this.readout.textContent = back ? `Back swing ${back}: now swing forward` : HINT;
    }

    showPower(power) {
        this.charge.setAttribute('stroke-dasharray', `${(power * 100).toFixed(0)} 100`);
    }

    roll(dx, dy) {
        const radius = Math.max(1, this.canvas.clientWidth / 2);
        this.spin = [dx / radius, dy / radius];
        this.frame ??= requestAnimationFrame(() => this.animate());
    }

    /** Runs only while the ball is turning */
    animate() {
        this.frame = null;
        this.dimples = rollPoints(this.dimples, ...this.spin);
        this.spin = this.spin.map(value => value * SPIN_DAMPING);
        this.drawBall();
        if (Math.hypot(...this.spin) > REST_SPIN) this.frame = requestAnimationFrame(() => this.animate());
    }

    drawBall() {
        const context = this.canvas.getContext?.('2d');
        if (!context) return;
        const size = BALL_SIZE * 2;
        if (this.canvas.width !== size) this.canvas.width = this.canvas.height = size;
        const radius = size / 2 - 1;
        context.setTransform(1, 0, 0, 1, size / 2, size / 2);
        context.clearRect(-size / 2, -size / 2, size, size);

        const shade = context.createRadialGradient(-radius * 0.3, -radius * 0.4, radius * 0.1, 0, 0, radius);
        shade.addColorStop(0, '#ffffff');
        shade.addColorStop(0.55, '#e3e8e5');
        shade.addColorStop(1, '#8d9a94');
        context.fillStyle = shade;
        context.beginPath();
        context.arc(0, 0, radius, 0, Math.PI * 2);
        context.fill();

        for (const [x, y, z] of this.dimples) {
            if (z < 0.08) continue;
            context.fillStyle = `rgba(58, 76, 67, ${(0.3 * z).toFixed(3)})`;
            context.beginPath();
            context.ellipse(x * radius, y * radius, radius * 0.075 * z, radius * 0.075, Math.atan2(y, x), 0, Math.PI * 2);
            context.fill();
        }

        const shine = context.createRadialGradient(-radius * 0.35, -radius * 0.48, 0, -radius * 0.35, -radius * 0.48, radius * 0.42);
        shine.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
        shine.addColorStop(1, 'rgba(255, 255, 255, 0)');
        context.fillStyle = shine;
        context.fillRect(-radius, -radius, radius * 2, radius * 2);
    }
}
