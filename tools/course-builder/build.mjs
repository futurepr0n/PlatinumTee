// build.mjs - Turns open map and elevation data into the static course files the game loads
// Usage: node tools/course-builder/build.mjs [course-id] [--out courses]
// Courses outside the USA need fetch_lidar.py first; courses.config.mjs names the region
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { COURSES } from './courses.config.mjs';
import { readTiff } from './tiff.mjs';
import { readLandmark, landmarksNear, withoutRooftops } from './landmarks.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CACHE = path.join(HERE, '.cache');
const METRES_PER_UNIT = 1.8288; // 1 unit = 2 yards
const METRES_PER_DEGREE = 111320;
const HORIZON_STEPS = 360;
const HORIZON_BANDS = [[2600, 4500], [4500, 7500], [7500, 12000], [12000, 24000]]; // metres
const SPACING = 1.5; // units between height samples
const HEIGHT_STEP = 0.01; // units per stored integer
const MARGIN = { side: 55, behind: 35, beyond: 45 };
const USER_AGENT = 'golf-course-builder/1.0';
const TREE_CELL = 5; // units
const STREAM_HALF_WIDTH = 1.3; // metres
const STREAM_PIECE = 9; // metres
const WATER_DEPTH = 0.8; // units
const SHORE = 0.4; // metres above the sea that still count as sea
const TREE_MIN_METRES = 3.2;
const SHRUB_MIN_METRES = 0.9;
const SHRUB_CELL = 2; // units
const TEE_CLEARANCE = 16;
const FAR_TREE_REACH = 170;
const FAR_TREE_CELL = 9;
const LINE_CLEARANCE = 9;
const FAR_PAD_DEGREES = 0.022; // about 2 km of scenery around the course
const FAR_PIXELS = 256;
const FAR_SPACING = 30;
const FAR_CELLS = 56;
const FAR_STEP = 0.05;
const DEM = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage';
const NAIP = 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage';

async function cached(name, url, check) {
    const file = path.join(CACHE, name);
    // A changed box means a different request, so an old file must not be reused
    const source = await readFile(`${file}.url`, 'utf8').catch(() => null);
    if (source === url) return readFile(file);
    for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt) await new Promise(resolve => setTimeout(resolve, 3000 * 2 ** attempt));
        const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
        const body = Buffer.from(await response.arrayBuffer());
        if (response.ok && check(body)) {
            await mkdir(CACHE, { recursive: true });
            await writeFile(file, body);
            await writeFile(`${file}.url`, url);
            return body;
        }
        console.warn(`${name}: HTTP ${response.status}, retrying`);
    }
    throw new Error(`Could not download ${name}`);
}

function imageUrl(service, bbox, width, height, extra) {
    return `${service}?bbox=${bbox}&bboxSR=4326&imageSR=4326&size=${width},${height}&format=tiff&adjustAspectRatio=false&f=image&${extra}`;
}

const HORIZON_PAD_DEGREES = 0.25; // about 28 km, for mountains
const HORIZON_PIXELS = 700;
const prepared = async name => readFile(path.join(CACHE, name)).catch(() => {
    throw new Error(`${name} is missing: run fetch_lidar.py for this course first`);
});

async function loadSources({ id, bbox, trees, region, horizon }) {
    const [west, south, east, north] = bbox;
    const cos = Math.cos((south + north) / 2 * Math.PI / 180);
    // The service widens the box unless pixels are square in degrees, so size the image in degrees too
    const width = Math.round((east - west) * METRES_PER_DEGREE);
    const height = Math.round((north - south) * METRES_PER_DEGREE);
    const isTiff = body => body.toString('latin1', 0, 2) === 'II';

    const farBox = [west - FAR_PAD_DEGREES, south - FAR_PAD_DEGREES, east + FAR_PAD_DEGREES, north + FAR_PAD_DEGREES];
    const wideBox = [west - HORIZON_PAD_DEGREES * 1.4, south - HORIZON_PAD_DEGREES, east + HORIZON_PAD_DEGREES * 1.4, north + HORIZON_PAD_DEGREES];
    const elevationImage = (name, box, across) => region ? prepared(`${id}.${name}.tif`)
        : cached(`${id}.${name}.tif`, imageUrl(DEM, box, across, Math.round(across * (box[3] - box[1]) / (box[2] - box[0])), 'pixelType=F32&interpolation=RSP_BilinearInterpolation'), isTiff);
    const [osm, dem, far, wide, canopy, naip] = await Promise.all([
        cached(`${id}.osm.json`, `https://api.openstreetmap.org/api/0.6/map.json?bbox=${bbox}`, body => body[0] === 0x7b),
        elevationImage('dem', bbox, width),
        elevationImage('far', farBox, FAR_PIXELS),
        horizon ? elevationImage('horizon', wideBox, HORIZON_PIXELS) : null,
        trees === 'surface' ? prepared(`${id}.dsm.tif`) : null,
        trees === 'imagery' ? cached(`${id}.naip.tif`, imageUrl(NAIP, bbox, width, height, 'pixelType=U8&bandIds=0,1,2,3'), isTiff) : null
    ]);

    // Local metres: x east, y north, from the south-west corner
    const project = (lat, lon) => [(lon - west) * METRES_PER_DEGREE * cos, (lat - south) * METRES_PER_DEGREE];
    const sampler = (image, [boxWest, boxSouth, boxEast, boxNorth] = bbox) => {
        const [left, bottom] = project(boxSouth, boxWest);
        const [right, top] = project(boxNorth, boxEast);
        return (x, y, band = 0) => {
            const px = Math.min(image.width - 1.001, Math.max(0, (x - left) / (right - left) * image.width - 0.5));
            const py = Math.min(image.height - 1.001, Math.max(0, (top - y) / (top - bottom) * image.height - 0.5));
            const x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0;
            const at = (ix, iy) => image.data[(iy * image.width + ix) * image.samples + band];
            return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
        };
    };
    return {
        osm: JSON.parse(osm),
        project,
        covers: (x, y) => x > 5 && y > 5 && x < project(north, east)[0] - 5 && y < project(north, east)[1] - 5,
        elevation: sampler(readTiff(dem)),
        farElevation: sampler(readTiff(far), farBox),
        wideElevation: wide ? sampler(readTiff(wide), wideBox) : null,
        canopyHeight: canopy ? sampler(readTiff(canopy)) : null,
        colour: naip ? sampler(readTiff(naip)) : null
    };
}

/** Joins a multipolygon's member ways end to end into closed rings */
function joinRings(ways) {
    const open = ways.filter(way => way.length > 1).map(way => [...way]);
    const rings = [];
    while (open.length) {
        const ring = open.pop();
        for (let joined = true; joined && ring[0] !== ring.at(-1);) {
            joined = false;
            for (let i = 0; i < open.length; i++) {
                const way = open[i];
                if (way.at(-1) === ring.at(-1)) way.reverse();
                if (way[0] !== ring.at(-1)) continue;
                ring.push(...way.slice(1));
                open.splice(i, 1);
                joined = true;
                break;
            }
        }
        if (ring.length > 3) rings.push(ring);
    }
    return rings;
}

/** Splits a mapped shape into separate areas, each with its outline first and then its own holes, such as islands */
export function splitOutlines(rings) {
    const depth = ring => rings.filter(other => other !== ring && insideRings([other], ...ring[0])).length;
    const outlines = rings.filter(ring => depth(ring) % 2 === 0);
    const areas = outlines.map(ring => [ring]);
    for (const ring of rings.filter(ring => !outlines.includes(ring))) {
        const around = areas.filter(([outline]) => insideRings([outline], ...ring[0]));
        around.sort((a, b) => size(a[0]) - size(b[0]))[0]?.push(ring);
    }
    return areas;
}

const size = ring => Math.abs(ring.reduce((sum, [x, y], i) => sum + x * ring[(i + 1) % ring.length][1] - y * ring[(i + 1) % ring.length][0], 0)) / 2;

/** A burn is mapped as a line; short pieces let its water follow the ground downhill */
function streamPieces(line) {
    const pieces = [];
    for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1], line[i]];
        const length = distance(a, b), count = Math.max(1, Math.ceil(length / STREAM_PIECE));
        if (length < 0.1) continue;
        const [nx, ny] = [-(b[1] - a[1]) / length * STREAM_HALF_WIDTH, (b[0] - a[0]) / length * STREAM_HALF_WIDTH];
        const at = t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        for (let k = 0; k < count; k++) {
            const [p, q] = [at(k / count), at((k + 1) / count)];
            const ring = [[p[0] + nx, p[1] + ny], [q[0] + nx, q[1] + ny], [q[0] - nx, q[1] - ny], [p[0] - nx, p[1] - ny]];
            pieces.push([[...ring, ring[0]]]);
        }
    }
    return pieces;
}

function readFeatures(osm, project) {
    const nodes = new Map();
    const ways = new Map();
    for (const e of osm.elements) {
        if (e.type === 'node') nodes.set(e.id, project(e.lat, e.lon));
        if (e.type === 'way') ways.set(e.id, e);
    }
    const points = ids => ids.map(id => nodes.get(id)).filter(Boolean);
    const areas = { fairway: [], green: [], tee: [], bunker: [], water: [] };
    const features = { areas, holes: [], paths: [], pins: [], trees: [], buildings: [], landmarks: [], outlines: new Map() };
    const kindOf = tags => {
        if (tags.golf === 'water_hazard' || tags.golf === 'lateral_water_hazard' || tags.natural === 'water') return 'water';
        return Object.hasOwn(areas, tags.golf ?? '') ? tags.golf : null;
    };

    for (const e of osm.elements) {
        const tags = e.tags ?? {};
        if (e.type === 'node' && tags.golf === 'pin') features.pins.push(nodes.get(e.id));
        if (e.type === 'node' && tags.natural === 'tree') features.trees.push(nodes.get(e.id));
        if (e.type === 'way' && tags.natural === 'tree_row') features.trees.push(...spaced(points(e.nodes), 9));
        if (e.type === 'way' && tags.golf === 'hole') features.holes.push({ tags, line: points(e.nodes) });
        if (e.type === 'way' && (tags.golf === 'cartpath' || tags.golf === 'path')) features.paths.push(points(e.nodes));
        if (e.type === 'way' && /^(stream|ditch|river)$/.test(tags.waterway ?? '') && !tags.tunnel) areas.water.push(...streamPieces(points(e.nodes)));
        const landmark = readLandmark(e, tags, id => nodes.get(id), id => ways.get(id)?.nodes ?? []);
        if (landmark) features.landmarks.push(landmark);
        if (tags.building && e.type === 'way') features.buildings.push([points(e.nodes)]);
        if (tags.leisure === 'golf_course' && tags.name) {
            const parts = e.type === 'way' ? [e.nodes] : (e.members ?? []).filter(m => m.role !== 'inner' && ways.has(m.ref)).map(m => ways.get(m.ref).nodes);
            features.outlines.set(tags.name, joinRings(parts).map(points));
        }
        const kind = kindOf(tags);
        if (!kind) continue;
        if (e.type === 'way' && e.nodes[0] === e.nodes.at(-1)) areas[kind].push([points(e.nodes)]);
        if (e.type === 'relation') {
            const members = e.members.filter(m => m.type === 'way' && ways.has(m.ref)).map(m => ways.get(m.ref).nodes);
            const rings = joinRings(members).map(points);
            areas[kind].push(...splitOutlines(rings));
        }
    }
    return features;
}

const lengthOf = line => line.slice(1).reduce((sum, p, i) => sum + distance(line[i], p), 0);
const spaced = (line, step) => Array.from({ length: Math.floor(lengthOf(line) / step) + 1 }, (_, i) => pointAlong(line, i * step));

/**
 * Draws a plausible tee, green and fairway for holes the map has only as a line
 * @returns {number[]} Holes that needed something
 */
export function fillGaps({ areas }, holes) {
    const filled = [];
    for (const { line, number } of holes) {
        const end = line.at(-1), length = lengthOf(line);
        const wobble = (i, spread) => 1 + spread * Math.sin(i * 2.1 + number * 1.7) + spread * 0.6 * Math.sin(i * 3.7 + number);
        let isFilled = false;
        if (!areas.green.some(rings => insideRings(rings, ...end) || distance(centroid(rings[0]), end) < 25)) {
            const before = pointAlong(line, length - 20), turn = Math.atan2(end[1] - before[1], end[0] - before[0]);
            const ring = Array.from({ length: 28 }, (_, i) => {
                const angle = i / 28 * Math.PI * 2, long = 15 * Math.cos(angle), wide = 11.5 * Math.sin(angle), out = 1 + 0.1 * Math.sin(angle * 2 + number) + 0.06 * Math.sin(angle * 3 + number * 2);
                return [end[0] + (long * Math.cos(turn) - wide * Math.sin(turn)) * out, end[1] + (long * Math.sin(turn) + wide * Math.cos(turn)) * out];
            });
            areas.green.push([[...ring, ring[0]]]);
            isFilled = true;
        }
        if (!areas.tee.some(rings => insideRings(rings, ...line[0]) || distance(centroid(rings[0]), line[0]) < 8)) {
            const [ax, ay] = line[0], ahead = pointAlong(line, 20), span = distance(line[0], ahead) || 1;
            const [ux, uy] = [(ahead[0] - ax) / span, (ahead[1] - ay) / span];
            const ring = [[-7, -4], [-6, -5], [8, -5], [9, -4], [9, 4], [8, 5], [-6, 5], [-7, 4]].map(([f, s]) => [ax + ux * f - uy * s, ay + uy * f + ux * s]);
            areas.tee.push([[...ring, ring[0]]]);
            isFilled = true;
        }
        const middle = pointAlong(line, length * 0.6), near = pointAlong(line, length * 0.75);
        if (length > 235 && !areas.fairway.some(rings => insideRings(rings, ...middle) || insideRings(rings, ...near))) {
            const left = [], right = [], from = 125, to = length - 24, steps = Math.ceil((to - from) / 9);
            for (let i = 0; i <= steps; i++) {
                const along = from + (to - from) * i / steps, p = pointAlong(line, along), a = pointAlong(line, along - 14), b = pointAlong(line, along + 14), span = distance(a, b) || 1;
                const half = 17 * Math.sqrt(Math.min(1, (i + 0.4) / 2.5, (steps - i + 0.4) / 2.5));
                const [nx, ny] = [-(b[1] - a[1]) / span * half, (b[0] - a[0]) / span * half];
                left.push([p[0] + nx * wobble(i * 0.4, 0.14), p[1] + ny * wobble(i * 0.4, 0.14)]);
                right.push([p[0] - nx * wobble(i * 0.4 + 2, 0.14), p[1] - ny * wobble(i * 0.4 + 2, 0.14)]);
            }
            const ring = [...left, ...right.reverse()];
            areas.fairway.push([[...ring, ring[0]]]);
            isFilled = true;
        }
        if (isFilled) filled.push(number);
    }
    return filled;
}

/** Loose clumps of trees either side of each hole, where the map has none */
function lineWithTrees({ areas, trees, buildings }, holes) {
    let seed = 5;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const taken = [...Object.values(areas).flat(), ...buildings];
    for (const { line } of holes) for (let along = 30; along < lengthOf(line) + 25; along += 15) for (const side of [-1, 1]) {
        if (random() < 0.3) continue;
        const p = pointAlong(line, along), a = pointAlong(line, along - 14), b = pointAlong(line, along + 14), span = distance(a, b) || 1;
        const out = side * (31 + random() * 24), clump = 1 + Math.floor(random() * 3);
        for (let i = 0; i < clump; i++) {
            const spot = [p[0] - (b[1] - a[1]) / span * out + (random() - 0.5) * 16, p[1] + (b[0] - a[0]) / span * out + (random() - 0.5) * 16];
            const isClear = !taken.some(rings => insideRings(rings, ...spot)) && holes.every(hole => spaced(hole.line, 8).every(q => distance(q, spot) > 24));
            if (isClear) trees.push(spot);
        }
    }
}

export function insideRings(rings, x, y) {
    let inside = false;
    for (const ring of rings) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [xi, yi] = ring[i], [xj, yj] = ring[j];
            if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
        }
    }
    return inside;
}

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const centroid = ring => ring.reduce(([x, y], p) => [x + p[0] / ring.length, y + p[1] / ring.length], [0, 0]);

/** Douglas-Peucker, so a polygon keeps its shape with fewer points */
function simplify(points, tolerance) {
    if (points.length < 3) return points;
    const [a, b] = [points[0], points.at(-1)];
    const span = distance(a, b);
    let worst = 0, index = 0;
    for (let i = 1; i < points.length - 1; i++) {
        const p = points[i];
        const off = span < 1e-6 ? distance(p, a) : Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / span;
        if (off > worst) [worst, index] = [off, i];
    }
    if (worst <= tolerance) return [a, b];
    return [...simplify(points.slice(0, index + 1), tolerance).slice(0, -1), ...simplify(points.slice(index), tolerance)];
}

const round = value => Math.round(value * 10) / 10;
const round2 = value => Math.round(value * 100) / 100;
const flat = (points, tolerance = 0.15) => simplify(points, tolerance).flatMap(([x, z]) => [round(x), round(z)]);

function pointAlong(line, metres) {
    let left = metres;
    for (let i = 1; i < line.length; i++) {
        const step = distance(line[i - 1], line[i]);
        if (left <= step) return line[i - 1].map((v, k) => v + (line[i][k] - v) * left / step);
        left -= step;
    }
    return line.at(-1);
}

/** Starts a hole further along, at a forward tee */
function trimStart(line, metres) {
    let left = metres, i = 1;
    while (i < line.length - 1 && distance(line[i - 1], line[i]) <= left) left -= distance(line[i - 1], line[i++]);
    return [pointAlong(line, metres), ...line.slice(i)];
}

function smooth(heights, columns, rows, include, passes) {
    for (let pass = 0; pass < passes; pass++) {
        const before = heights.slice();
        for (let r = 1; r < rows - 1; r++) {
            for (let c = 1; c < columns - 1; c++) {
                if (!include(c, r)) continue;
                let sum = 0;
                for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) sum += before[(r + dr) * columns + c + dc];
                heights[r * columns + c] = sum / 9;
            }
        }
    }
}

/** Lowers the ground under a pond so its bank rises out of the water; returns the water height */
function sinkWater(rings, heights, { columns, rows, minX, minZ }) {
    const cell = (x, z) => [Math.round((x - minX) / SPACING), Math.round((z - minZ) / SPACING)];
    const isOn = (c, r) => c >= 0 && r >= 0 && c < columns && r < rows;
    const bank = rings[0].map(([x, z]) => cell(x, z)).filter(at => isOn(...at)).map(([c, r]) => heights[r * columns + c]).sort((a, b) => a - b);
    const level = bank[Math.floor(bank.length * 0.25)] ?? 0;
    const xs = rings[0].map(p => p[0]), zs = rings[0].map(p => p[1]);
    const [c0, r0] = cell(Math.min(...xs), Math.min(...zs)), [c1, r1] = cell(Math.max(...xs), Math.max(...zs));
    for (let r = Math.max(0, r0); r <= Math.min(rows - 1, r1); r++) {
        for (let c = Math.max(0, c0); c <= Math.min(columns - 1, c1); c++) {
            const i = r * columns + c;
            if (insideRings(rings, minX + c * SPACING, minZ + r * SPACING)) heights[i] = Math.min(heights[i], level) - (rings[0].length > 5 ? WATER_DEPTH : WATER_DEPTH / 2);
        }
    }
    return level - 0.05;
}

/** The skyline in rings of distance: how high the land stands in every direction, for hills too far away to model */
function horizonBands(elevation, [x, y], [fx, fy], base) {
    return HORIZON_BANDS.map(([from, to]) => {
        const angles = [], tops = [];
        for (let i = 0; i < HORIZON_STEPS; i++) {
            const turn = i / HORIZON_STEPS * Math.PI * 2; // 0 is down the hole, growing to the right
            const [dx, dy] = [fx * Math.cos(turn) + fy * Math.sin(turn), fy * Math.cos(turn) - fx * Math.sin(turn)];
            let best = -0.05, top = 0;
            for (let far = from; far < to; far += 60) {
                const metres = elevation(x + dx * far, y + dy * far);
                if (metres < 1 || metres > 9000) continue;
                const angle = (metres - base - far * far / 1.49e7) / far; // The Earth's curve hides the lowest slopes
                if (angle > best) [best, top] = [angle, metres];
            }
            angles.push(Math.round(best * 10000));
            tops.push(Math.round(top));
        }
        return { distance: from, angles, tops };
    });
}

/** Canopy is green in infrared and much darker than turf */
function canopyAt(colour, x, y) {
    let red = 0, green = 0, infrared = 0, n = 0;
    for (let dy = -2; dy <= 2; dy += 2) {
        for (let dx = -2; dx <= 2; dx += 2) {
            red += colour(x + dx, y + dy, 0);
            green += colour(x + dx, y + dy, 1);
            infrared += colour(x + dx, y + dy, 3);
            n++;
        }
    }
    return { light: (red + green) / (2 * n), ndvi: (infrared - red) / (infrared + red + 1), greenness: (green - red) / n };
}

function isCanopy({ light, ndvi, greenness }, limits) {
    return light <= limits.light && (limits.greenness === undefined ? ndvi >= limits.ndvi : greenness >= limits.greenness);
}

function buildHole(course, features, sources, { tags, line }, number) {
    const { areas, pins } = features;
    const greenAt = p => areas.green.find(rings => insideRings(rings, ...p));
    if (greenAt(line[0]) && !greenAt(line.at(-1))) line = [...line].reverse();

    const end = line.at(-1);
    const green = greenAt(end) ?? areas.green.toSorted((a, b) => distance(centroid(a[0]), end) - distance(centroid(b[0]), end))[0];
    const pin = pins.find(p => insideRings(green, ...p)) ?? (insideRings(green, ...end) ? end : centroid(green[0]));
    line = [...line.slice(0, -1), pin];

    const forward = course.forwardTees?.[number];
    if (forward) line = trimStart(line, forward);

    const length = line.slice(1).reduce((sum, p, i) => sum + distance(line[i], p), 0);
    const aim = pointAlong(line, Math.min(length, 180));
    const span = distance(line[0], aim);
    const [fx, fy] = [(aim[0] - line[0][0]) / span, (aim[1] - line[0][1]) / span];
    const toLocal = ([x, y]) => {
        const dx = x - line[0][0], dy = y - line[0][1];
        return [(dx * fy - dy * fx) / METRES_PER_UNIT, -(dx * fx + dy * fy) / METRES_PER_UNIT];
    };
    const toWorld = (x, z) => [
        line[0][0] + (x * fy - z * fx) * METRES_PER_UNIT,
        line[0][1] + (-x * fx - z * fy) * METRES_PER_UNIT
    ];

    const path2d = line.map(toLocal);
    const xs = path2d.map(p => p[0]), zs = path2d.map(p => p[1]);
    const minX = Math.floor(Math.min(...xs) - MARGIN.side), minZ = Math.floor(Math.min(...zs) - MARGIN.beyond);
    const columns = Math.ceil((Math.max(...xs) + MARGIN.side - minX) / SPACING) + 1;
    const rows = Math.ceil((Math.max(...zs) + MARGIN.behind - minZ) / SPACING) + 1;
    const maxX = minX + (columns - 1) * SPACING, maxZ = minZ + (rows - 1) * SPACING;

    const local = {};
    for (const [kind, list] of Object.entries(areas)) {
        local[kind] = list.map(rings => rings.map(ring => ring.map(toLocal)))
            .filter(([ring]) => ring.some(([x, z]) => x > minX && x < maxX && z > minZ && z < maxZ)
                || insideRings([ring], (minX + maxX) / 2, (minZ + maxZ) / 2));
    }

    const base = sources.elevation(...line[0]);
    const { sea = null } = course; // metres; null where no sea or lake is in view
    const isSea = metres => metres < -100 || metres > 9000 || (sea !== null && metres < sea + SHORE);
    const seabed = (sea ?? 0) - 4;
    const heights = new Float64Array(columns * rows);
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < columns; c++) {
            const metres = sources.elevation(...toWorld(minX + c * SPACING, minZ + r * SPACING));
            heights[r * columns + c] = ((isSea(metres) ? seabed : metres) - base) / METRES_PER_UNIT;
        }
    }
    // Survey noise is small on a fairway but enough to knock a putt about
    const at = (c, r) => [minX + c * SPACING, minZ + r * SPACING];
    const greens = new Set(), tees = new Set();
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < columns; c++) {
            const [x, z] = at(c, r);
            if (local.green.some(rings => insideRings(rings, x, z))) greens.add(r * columns + c);
            if (local.tee.some(rings => insideRings(rings, x, z)) || Math.hypot(x, z) < 3) tees.add(r * columns + c);
        }
    }
    smooth(heights, columns, rows, () => true, 1);
    smooth(heights, columns, rows, (c, r) => greens.has(r * columns + c), 3);
    smooth(heights, columns, rows, (c, r) => tees.has(r * columns + c), 4);
    const waterLevels = local.water.map(rings => sinkWater(rings, heights, { columns, rows, minX, minZ }));
    const teeColumn = Math.round(-minX / SPACING), teeRow = Math.round(-minZ / SPACING);
    const shift = heights[teeRow * columns + teeColumn];
    const packed = Buffer.alloc(columns * rows * 2);
    heights.forEach((h, i) => packed.writeInt16LE(Math.round((h - shift) / HEIGHT_STEP), i * 2));

    // Coarse surroundings, so the horizon is the real one; the sea sits at height zero
    const centre = [(minX + maxX) / 2, (minZ + maxZ) / 2];
    const farStart = centre.map(v => Math.round(v - FAR_SPACING * (FAR_CELLS - 1) / 2));
    const farPacked = Buffer.alloc(FAR_CELLS * FAR_CELLS * 2);
    for (let r = 0; r < FAR_CELLS; r++) {
        for (let c = 0; c < FAR_CELLS; c++) {
            const metres = sources.farElevation(...toWorld(farStart[0] + c * FAR_SPACING, farStart[1] + r * FAR_SPACING));
            const h = ((isSea(metres) ? seabed - 4 : metres) - base) / METRES_PER_UNIT - shift;
            farPacked.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(h / FAR_STEP))), (r * FAR_CELLS + c) * 2);
        }
    }

    const landmarks = landmarksNear(features.landmarks, { minX, maxX, minZ, maxZ }, toLocal, course.region === 'capetown' ? null : sources.canopyHeight); // City outlines hold trees only
    const cleared = list => sources.canopyHeight ? withoutRooftops(list, landmarks.buildings) : list;
    const trees = plantTrees(course, features, sources, local, { minX, maxX, minZ, maxZ }, path2d, toLocal, toWorld);
    return {
        course: course.id,
        theme: course.theme,
        number,
        par: course.pars?.[number] ?? Number(tags.par),
        yards: Math.round(length / 0.9144),
        bearing: round((Math.atan2(fx, fy) * 180 / Math.PI + 360) % 360), // Compass direction of play, for sun and wind
        line: path2d.map(([x, z]) => [round(x), round(z)]),
        pin: toLocal(pin).map(round),
        bounds: { minX, maxX, minZ, maxZ },
        heights: { columns, rows, spacing: SPACING, step: HEIGHT_STEP, data: packed.toString('base64') },
        far: { minX: farStart[0], minZ: farStart[1], columns: FAR_CELLS, rows: FAR_CELLS, spacing: FAR_SPACING, step: FAR_STEP, data: farPacked.toString('base64') },
        seaLevel: sea === null ? null : round((sea - base) / METRES_PER_UNIT - shift),
        waterLevels: waterLevels.map(level => round2(level - shift)),
        ...(sources.wideElevation && { horizon: horizonBands(sources.wideElevation, line[0], [fx, fy], base) }),
        areas: Object.fromEntries(Object.entries(local).map(([kind, list]) => [kind, list.map(rings => rings.map(ring => flat(ring)))])),
        farTrees: cleared(plantFarTrees(course, sources, { minX, maxX, minZ, maxZ }, toWorld)),
        paths: features.paths.map(p => p.map(toLocal)).filter(p => p.some(([x, z]) => x > minX && x < maxX && z > minZ && z < maxZ)).map(p => flat(p)),
        trees: cleared(trees),
        ...landmarks
    };
}

function plantTrees(course, features, sources, local, { minX, maxX, minZ, maxZ }, line, toLocal, toWorld) {
    const inBounds = ([x, z]) => x > minX && x < maxX && z > minZ && z < maxZ;
    const trees = features.trees.map(toLocal).filter(inBounds).map(([x, z]) => [x, z, 7]);
    if (sources.canopyHeight) {
        trees.length = 0; // The survey already holds every mapped tree
        trees.push(...surveyedTrees(course, features, sources, local, { minX, maxX, minZ, maxZ }, toWorld));
    }
    if (sources.colour) {
        const canopy = course.canopy ?? CANOPY;
        let seed = 1;
        const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
        const turf = [...local.fairway, ...local.green, ...local.bunker, ...local.tee, ...local.water];
        for (let z = minZ + 2; z < maxZ - 2; z += TREE_CELL) {
            for (let x = minX + 2; x < maxX - 2; x += TREE_CELL) {
                const px = x + (random() - 0.5) * 2.4, pz = z + (random() - 0.5) * 2.4;
                const spot = toWorld(px, pz);
                if (!isCanopy(canopyAt(sources.colour, ...spot), canopy) || isSeaAt(course, sources, spot)) continue;
                if (turf.some(rings => insideRings(rings, px, pz))) continue;
                trees.push([px, pz, 6 + random() * 5]);
            }
        }
    }
    // Tree shadows read as canopy, and a trunk on the line of play blocks the view from the tee
    const blocks = ([x, z]) => Math.hypot(x, z) < TEE_CLEARANCE
        || line.slice(1).some((to, i) => offSegment([x, z], line[i], to) < LINE_CLEARANCE);
    return trees.filter(tree => !blocks(tree)).flatMap(([x, z, h]) => [round(x), round(z), round(h)]);
}

/** Trees at their measured height, one at the highest point of each cell, plus gorse where the course has it */
function surveyedTrees(course, features, sources, local, { minX, maxX, minZ, maxZ }, toWorld) {
    const turf = [...local.fairway, ...local.green, ...local.bunker, ...local.tee, ...local.water];
    const isClear = (x, z) => !turf.some(rings => insideRings(rings, x, z)) && !features.buildings.some(rings => insideRings(rings, ...toWorld(x, z)));
    const found = [];
    const highest = (x, z, cell, step) => {
        let best = [0, x, z];
        for (let dz = 0; dz < cell; dz += step) for (let dx = 0; dx < cell; dx += step) {
            const tall = sources.canopyHeight(...toWorld(x + dx, z + dz));
            if (tall > best[0] && tall < 45) best = [tall, x + dx, z + dz];
        }
        return best;
    };
    for (let z = minZ + 1; z < maxZ - TREE_CELL; z += TREE_CELL) for (let x = minX + 1; x < maxX - TREE_CELL; x += TREE_CELL) {
        const [tall, px, pz] = highest(x, z, TREE_CELL, 1);
        if (tall >= TREE_MIN_METRES && isClear(px, pz)) found.push([px, pz, Math.max(2, tall / METRES_PER_UNIT)]);
    }
    if (!course.shrubs) return found;
    for (let z = minZ + 1; z < maxZ - SHRUB_CELL; z += SHRUB_CELL) for (let x = minX + 1; x < maxX - SHRUB_CELL; x += SHRUB_CELL) {
        const [tall, px, pz] = highest(x, z, SHRUB_CELL, 1);
        if (tall >= SHRUB_MIN_METRES && tall < TREE_MIN_METRES && isClear(px, pz)) found.push([px, pz, tall / METRES_PER_UNIT]);
    }
    return found;
}

/** Thinner cover on the land around the hole, only where the photo shows trees */
function plantFarTrees(course, sources, { minX, maxX, minZ, maxZ }, toWorld) {
    if (!sources.colour && !sources.canopyHeight) return [];
    const canopy = course.canopy ?? CANOPY;
    let seed = 7;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const trees = [];
    for (let z = minZ - FAR_TREE_REACH; z < maxZ + FAR_TREE_REACH; z += FAR_TREE_CELL) {
        for (let x = minX - FAR_TREE_REACH; x < maxX + FAR_TREE_REACH; x += FAR_TREE_CELL) {
            const px = x + random() * FAR_TREE_CELL, pz = z + random() * FAR_TREE_CELL;
            if (px > minX - 3 && px < maxX + 3 && pz > minZ - 3 && pz < maxZ + 3) continue;
            const spot = toWorld(px, pz);
            if (!sources.covers(...spot)) continue;
            if (sources.canopyHeight) {
                const tall = sources.canopyHeight(...spot);
                if (tall > TREE_MIN_METRES && tall < 45) trees.push(round(px), round(pz), round(tall / METRES_PER_UNIT));
                continue;
            }
            if (isCanopy(canopyAt(sources.colour, ...spot), canopy) && !isSeaAt(course, sources, spot)) trees.push(round(px), round(pz), round(7 + random() * 5));
        }
    }
    return trees;
}

const isSeaAt = ({ sea = null }, sources, spot) => sea !== null && sources.elevation(...spot) < sea + SHORE;

function offSegment(p, a, b) {
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
    return distance(p, [a[0] + dx * t, a[1] + dz * t]);
}

export const CANOPY = { ndvi: 0.12, light: 84 };

/** Whole-course map for the selection screen, north up, in units */
function overview(features, holes) {
    const all = holes.flatMap(hole => hole.line);
    const pad = 60;
    const minX = Math.min(...all.map(p => p[0])) - pad, maxX = Math.max(...all.map(p => p[0])) + pad;
    const minY = Math.min(...all.map(p => p[1])) - pad, maxY = Math.max(...all.map(p => p[1])) + pad;
    const place = ([x, y]) => [(x - minX) / METRES_PER_UNIT, (maxY - y) / METRES_PER_UNIT];
    const areas = {};
    for (const [kind, list] of Object.entries(features.areas)) {
        areas[kind] = list.filter(([ring]) => ring.some(([x, y]) => x > minX && x < maxX && y > minY && y < maxY))
            .map(rings => rings.map(ring => flat(ring.map(place), 0.5)));
    }
    return {
        width: round((maxX - minX) / METRES_PER_UNIT),
        height: round((maxY - minY) / METRES_PER_UNIT),
        areas,
        lines: holes.map(hole => flat(hole.line.map(place), 0.1))
    };
}

async function buildCourse(course, out) {
    const sources = await loadSources(course);
    const features = readFeatures(sources.osm, sources.project);
    const holes = features.holes
        .filter(({ tags, line }) => (course.pick?.(tags) ?? true) && (!course.within || features.outlines.get(course.within)?.some(ring => insideRings([ring], ...line[0]) || insideRings([ring], ...pointAlong(line, 60)))))
        .map(hole => ({ ...hole, number: course.holeName ? Number(course.holeName.exec(hole.tags.name ?? '')?.[1]) : Number(hole.tags.ref) }))
        .filter(hole => Number.isInteger(hole.number) && hole.number > 0)
        .sort((a, b) => a.number - b.number);
    if (holes.length !== 18 || holes.some((hole, i) => hole.number !== i + 1)) throw new Error(`${course.id}: holes are not numbered 1..18 (${holes.map(hole => hole.number)})`);

    for (const number of course.reversed ?? []) holes[number - 1].line.reverse();
    if (course.estimate) {
        console.log(`${course.id}: drew missing greens or fairways on holes ${fillGaps(features, holes)}`);
        lineWithTrees(features, holes);
    }

    const folder = path.join(out, course.id);
    await mkdir(folder, { recursive: true });
    const summary = [];
    for (const hole of holes) {
        const built = buildHole(course, features, sources, hole, hole.number);
        const json = JSON.stringify(built);
        await writeFile(path.join(folder, `hole-${hole.number}.json`), json);
        summary.push({ number: built.number, par: built.par, yards: built.yards });
        console.log(`${course.id} ${built.number}: par ${built.par}, ${built.yards} yds, ${built.trees.length / 3} trees, ${Math.round(json.length / 1024)} KB`);
    }
    const { id, name, location, blurb, theme, credit = 'U.S. Geological Survey' } = course;
    const [west, south, east, north] = course.bbox;
    const at = [(south + north) / 2, (west + east) / 2].map(degrees => Math.round(degrees * 1000) / 1000);
    const info = { id, name, location, blurb, theme, credit, at, holes: summary };
    await writeFile(path.join(folder, 'map.json'), JSON.stringify(overview(features, holes)));
    return info;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const args = process.argv.slice(2);
    const outAt = args.indexOf('--out');
    const out = path.resolve(outAt === -1 ? path.join(HERE, '..', '..', 'courses') : args.splice(outAt, 2)[1]);
    const only = args[0];
    const infos = [];
    for (const course of COURSES.filter(({ id }) => !only || id === only)) infos.push(await buildCourse(course, out));
    if (!only) await writeFile(path.join(out, 'index.json'), JSON.stringify({ courses: infos }, null, 2));
}
