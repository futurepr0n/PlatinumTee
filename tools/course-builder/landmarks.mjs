// landmarks.mjs - Buildings, bridges, piers and monuments near a hole; plain shapes, no names
const METRES_PER_UNIT = 1.8288;
const REACH = 230; // units beyond the hole's edge
const NEAR = 60;
const MOST = 220;
const MIN_AREA = { near: 14, far: 45 }; // square metres
const STOREY = 3;
const IMPLAUSIBLE = 11; // units; no tree beside these houses is over 20 m

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const middle = points => points.reduce(([x, y], p) => [x + p[0] / points.length, y + p[1] / points.length], [0, 0]);
const areaOf = ring => Math.abs(ring.reduce((sum, [x, y], i) => sum + x * ring[(i + 1) % ring.length][1] - y * ring[(i + 1) % ring.length][0], 0)) / 2;
const round = value => Math.round(value * 10) / 10;

function mappedHeight(tags) {
    const height = Number.parseFloat(tags.height);
    if (height > 1 && height < 120) return { height };
    const levels = Number.parseFloat(tags['building:levels']);
    return levels > 0 && levels < 40 ? { guess: levels * STOREY + 1.5 } : {};
}

/** @returns {Object|null} {kind, points, height, width} in metres, or null for anything else */
export function readLandmark(element, tags, nodeAt, wayNodes) {
    const points = ids => ids.map(nodeAt).filter(Boolean);
    if (element.type === 'node') return tags.historic === 'monument' || tags.man_made === 'obelisk' ? { kind: 'monument', points: [nodeAt(element.id)] } : null;
    if (tags.man_made === 'tower' || tags.building === 'roof' || tags.location === 'underground') return null; // Television towers come and go
    if (tags.building) {
        const outer = element.type === 'way' ? element.nodes : wayNodes((element.members ?? []).find(m => m.type === 'way' && m.role === 'outer')?.ref);
        const ring = points(outer);
        if (outer[0] !== outer.at(-1) || ring.length < 4) return null;
        return { kind: 'building', points: ring.slice(0, -1), ...mappedHeight(tags) };
    }
    if (element.type !== 'way') return null;
    const line = points(element.nodes);
    if (tags.man_made === 'pier') return line.length > 1 ? { kind: 'pier', points: line, closed: element.nodes[0] === element.nodes.at(-1) } : null;
    if (tags.bridge && tags.bridge !== 'no' && tags.highway && line.length > 1) {
        const onFoot = /path|footway|track|service/.test(tags.highway);
        return { kind: tags.bridge === 'boardwalk' ? 'boardwalk' : 'bridge', points: line, width: Number.parseFloat(tags.width) || (onFoot ? 2.6 : 7) };
    }
    return null;
}

/** Drops corners that barely bend the outline */
function tidy(ring) {
    return ring.filter((p, i) => {
        const a = ring.at(i - 1), b = ring[(i + 1) % ring.length], span = distance(a, b) || 1;
        return Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / span > 0.25;
    });
}

/** Roof height from the laser survey, where there is one */
function surveyedHeight(canopyHeight, ring) {
    if (!canopyHeight) return null;
    const [cx, cy] = middle(ring), found = [];
    for (const [x, y] of ring) for (const share of [0.25, 0.5, 0.7]) {
        const tall = canopyHeight(cx + (x - cx) * share, cy + (y - cy) * share);
        if (tall > 1.5 && tall < 60) found.push(tall);
    }
    found.sort((a, b) => a - b);
    return found.length >= ring.length ? found[Math.floor(found.length * 0.7)] : null;
}

const usualHeight = area => area < 40 ? 3 : area < 150 ? 5 : area < 600 ? 6.5 : 9;

/**
 * Drops trees that are really rooftops: inside a building, or implausibly tall right beside one
 * @param {number[]} trees - Flat x, z, height
 */
export function withoutRooftops(trees, buildings = []) {
    const plans = buildings.filter(({ kind }) => kind === 'building').map(({ ring }) => {
        const corners = Array.from({ length: ring.length / 2 }, (_, i) => [ring[i * 2], ring[i * 2 + 1]]);
        return { corners, x0: Math.min(...corners.map(p => p[0])), x1: Math.max(...corners.map(p => p[0])), z0: Math.min(...corners.map(p => p[1])), z1: Math.max(...corners.map(p => p[1])) };
    });
    const isRoof = (x, z, tall) => {
        const reach = tall > IMPLAUSIBLE ? 12 : 1.5;
        return plans.some(({ corners, x0, x1, z0, z1 }) => x > x0 - reach && x < x1 + reach && z > z0 - reach && z < z1 + reach
            && (inside(corners, x, z) || corners.some((a, i) => offEdge([x, z], a, corners[(i + 1) % corners.length]) < reach)));
    };
    const kept = [];
    for (let i = 0; i < trees.length; i += 3) if (!isRoof(trees[i], trees[i + 1], trees[i + 2])) kept.push(trees[i], trees[i + 1], trees[i + 2]);
    return kept;
}

function inside(ring, x, z) {
    let is = false;
    ring.forEach(([ax, az], i) => {
        const [bx, bz] = ring.at(i - 1);
        if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) is = !is;
    });
    return is;
}

function offEdge(p, a, b) {
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
    return distance(p, [a[0] + dx * t, a[1] + dz * t]);
}

export function landmarksNear(landmarks, { minX, maxX, minZ, maxZ }, toLocal, canopyHeight) {
    const away = ([x, z]) => Math.hypot(Math.max(minX - x, 0, x - maxX), Math.max(minZ - z, 0, z - maxZ));
    const buildings = [], bridges = [];
    for (const { kind, points, height, guess, width, closed } of landmarks) {
        const local = points.map(toLocal), off = away(middle(local));
        if (off > REACH) continue;
        const flat = list => list.flatMap(([x, z]) => [round(x), round(z)]);
        if (kind === 'monument') buildings.push({ off, kind, height: 10, ring: flat(local) });
        else if (kind === 'building' || closed) {
            const area = areaOf(points), ring = tidy(local.at(-1)[0] === local[0][0] && local.at(-1)[1] === local[0][1] ? local.slice(0, -1) : local);
            if (ring.length < 3 || area < (off < NEAR ? MIN_AREA.near : MIN_AREA.far)) continue;
            const tall = closed ? 1 : height ?? surveyedHeight(canopyHeight, points) ?? guess ?? usualHeight(area);
            buildings.push({ off, kind, height: round(tall), ring: flat(ring) });
        } else if (off < NEAR) bridges.push({ kind, width: round(width / METRES_PER_UNIT || 1.6), line: flat(local) });
    }
    buildings.sort((a, b) => a.off - b.off);
    const kept = buildings.slice(0, MOST).map(({ off, ...building }) => building);
    return { ...(kept.length && { buildings: kept }), ...(bridges.length && { bridges }) };
}
