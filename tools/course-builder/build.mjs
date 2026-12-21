// build.mjs - Turns open map and elevation data into the static course files the game loads
// Usage: node tools/course-builder/build.mjs [course-id] [--out courses]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { COURSES } from './courses.config.mjs';
import { readTiff } from './tiff.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CACHE = path.join(HERE, '.cache');
const METRES_PER_UNIT = 1.8288; // 1 unit = 2 yards
const METRES_PER_DEGREE = 111320;
const SPACING = 1.5; // units between height samples
const HEIGHT_STEP = 0.01; // units per stored integer
const MARGIN = { side: 55, behind: 35, beyond: 45 };
const USER_AGENT = 'golf-course-builder/1.0';
const TREE_CELL = 5; // units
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
    try {
        return await readFile(file);
    } catch {
        // Not downloaded yet
    }
    for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt) await new Promise(resolve => setTimeout(resolve, 3000 * 2 ** attempt));
        const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
        const body = Buffer.from(await response.arrayBuffer());
        if (response.ok && check(body)) {
            await mkdir(CACHE, { recursive: true });
            await writeFile(file, body);
            return body;
        }
        console.warn(`${name}: HTTP ${response.status}, retrying`);
    }
    throw new Error(`Could not download ${name}`);
}

function imageUrl(service, bbox, width, height, extra) {
    return `${service}?bbox=${bbox}&bboxSR=4326&imageSR=4326&size=${width},${height}&format=tiff&adjustAspectRatio=false&f=image&${extra}`;
}

async function loadSources({ id, bbox, trees }) {
    const [west, south, east, north] = bbox;
    const cos = Math.cos((south + north) / 2 * Math.PI / 180);
    // The service widens the box unless pixels are square in degrees, so size the image in degrees too
    const width = Math.round((east - west) * METRES_PER_DEGREE);
    const height = Math.round((north - south) * METRES_PER_DEGREE);
    const isTiff = body => body.toString('latin1', 0, 2) === 'II';

    const farBox = [west - FAR_PAD_DEGREES, south - FAR_PAD_DEGREES, east + FAR_PAD_DEGREES, north + FAR_PAD_DEGREES];
    const [osm, dem, far, naip] = await Promise.all([
        cached(`${id}.osm.json`, `https://api.openstreetmap.org/api/0.6/map.json?bbox=${bbox}`, body => body[0] === 0x7b),
        cached(`${id}.dem.tif`, imageUrl(DEM, bbox, width, height, 'pixelType=F32&interpolation=RSP_BilinearInterpolation'), isTiff),
        cached(`${id}.far.tif`, imageUrl(DEM, farBox, FAR_PIXELS, Math.round(FAR_PIXELS * (farBox[3] - farBox[1]) / (farBox[2] - farBox[0])), 'pixelType=F32&interpolation=RSP_BilinearInterpolation'), isTiff),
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

function readFeatures(osm, project) {
    const nodes = new Map();
    const ways = new Map();
    for (const e of osm.elements) {
        if (e.type === 'node') nodes.set(e.id, project(e.lat, e.lon));
        if (e.type === 'way') ways.set(e.id, e);
    }
    const points = ids => ids.map(id => nodes.get(id)).filter(Boolean);
    const areas = { fairway: [], green: [], tee: [], bunker: [], water: [] };
    const features = { areas, holes: [], paths: [], pins: [], trees: [] };
    const kindOf = tags => {
        if (tags.golf === 'water_hazard' || tags.golf === 'lateral_water_hazard' || tags.natural === 'water') return 'water';
        return Object.hasOwn(areas, tags.golf ?? '') ? tags.golf : null;
    };

    for (const e of osm.elements) {
        const tags = e.tags ?? {};
        if (e.type === 'node' && tags.golf === 'pin') features.pins.push(nodes.get(e.id));
        if (e.type === 'node' && tags.natural === 'tree') features.trees.push(nodes.get(e.id));
        if (e.type === 'way' && tags.golf === 'hole') features.holes.push({ tags, line: points(e.nodes) });
        if (e.type === 'way' && (tags.golf === 'cartpath' || tags.golf === 'path')) features.paths.push(points(e.nodes));
        const kind = kindOf(tags);
        if (!kind) continue;
        if (e.type === 'way' && e.nodes[0] === e.nodes.at(-1)) areas[kind].push([points(e.nodes)]);
        if (e.type === 'relation') {
            const members = e.members.filter(m => m.type === 'way' && ways.has(m.ref)).map(m => ways.get(m.ref).nodes);
            const rings = joinRings(members).map(points);
            if (rings.length) areas[kind].push(rings);
        }
    }
    return features;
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
    return { light: (red + green) / (2 * n), ndvi: (infrared - red) / (infrared + red + 1) };
}

function buildHole(course, features, sources, { tags, line }, number) {
    const { areas, pins } = features;
    const greenAt = p => areas.green.find(rings => insideRings(rings, ...p));
    if (greenAt(line[0]) && !greenAt(line.at(-1))) line = [...line].reverse();

    const end = line.at(-1);
    const green = greenAt(end) ?? areas.green.toSorted((a, b) => distance(centroid(a[0]), end) - distance(centroid(b[0]), end))[0];
    const pin = pins.find(p => insideRings(green, ...p)) ?? (insideRings(green, ...end) ? end : centroid(green[0]));
    line = [...line.slice(0, -1), pin];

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
    const heights = new Float64Array(columns * rows);
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < columns; c++) {
            heights[r * columns + c] = (sources.elevation(...toWorld(minX + c * SPACING, minZ + r * SPACING)) - base) / METRES_PER_UNIT;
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
            const h = ((metres > -100 && metres < 9000 ? (metres < 0.6 ? -8 : metres) : -8) - base) / METRES_PER_UNIT - shift;
            farPacked.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(h / FAR_STEP))), (r * FAR_CELLS + c) * 2);
        }
    }

    const trees = plantTrees(course, features, sources, local, { minX, maxX, minZ, maxZ }, path2d, toLocal, toWorld);
    return {
        course: course.id,
        theme: course.theme,
        number,
        par: Number(tags.par),
        yards: Math.round(length / 0.9144),
        line: path2d.map(([x, z]) => [round(x), round(z)]),
        pin: toLocal(pin).map(round),
        bounds: { minX, maxX, minZ, maxZ },
        heights: { columns, rows, spacing: SPACING, step: HEIGHT_STEP, data: packed.toString('base64') },
        far: { minX: farStart[0], minZ: farStart[1], columns: FAR_CELLS, rows: FAR_CELLS, spacing: FAR_SPACING, step: FAR_STEP, data: farPacked.toString('base64') },
        seaLevel: round(-base / METRES_PER_UNIT - shift),
        areas: Object.fromEntries(Object.entries(local).map(([kind, list]) => [kind, list.map(rings => rings.map(ring => flat(ring)))])),
        farTrees: plantFarTrees(sources, { minX, maxX, minZ, maxZ }, toWorld),
        paths: features.paths.map(p => p.map(toLocal)).filter(p => p.some(([x, z]) => x > minX && x < maxX && z > minZ && z < maxZ)).map(p => flat(p)),
        trees
    };
}

function plantTrees(course, features, sources, local, { minX, maxX, minZ, maxZ }, line, toLocal, toWorld) {
    const inBounds = ([x, z]) => x > minX && x < maxX && z > minZ && z < maxZ;
    const trees = features.trees.map(toLocal).filter(inBounds).map(([x, z]) => [x, z, 7]);
    if (sources.colour) {
        let seed = 1;
        const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
        const turf = [...local.fairway, ...local.green, ...local.bunker, ...local.tee, ...local.water];
        for (let z = minZ + 2; z < maxZ - 2; z += TREE_CELL) {
            for (let x = minX + 2; x < maxX - 2; x += TREE_CELL) {
                const px = x + (random() - 0.5) * 2.4, pz = z + (random() - 0.5) * 2.4;
                const { light, ndvi } = canopyAt(sources.colour, ...toWorld(px, pz));
                if (ndvi < CANOPY.ndvi || light > CANOPY.light) continue;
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

/** Thinner cover on the land around the hole, only where the photo shows trees */
function plantFarTrees(sources, { minX, maxX, minZ, maxZ }, toWorld) {
    if (!sources.colour) return [];
    let seed = 7;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const trees = [];
    for (let z = minZ - FAR_TREE_REACH; z < maxZ + FAR_TREE_REACH; z += FAR_TREE_CELL) {
        for (let x = minX - FAR_TREE_REACH; x < maxX + FAR_TREE_REACH; x += FAR_TREE_CELL) {
            const px = x + random() * FAR_TREE_CELL, pz = z + random() * FAR_TREE_CELL;
            if (px > minX - 3 && px < maxX + 3 && pz > minZ - 3 && pz < maxZ + 3) continue;
            const spot = toWorld(px, pz);
            if (!sources.covers(...spot)) continue;
            const { light, ndvi } = canopyAt(sources.colour, ...spot);
            if (ndvi >= CANOPY.ndvi && light <= CANOPY.light) trees.push(round(px), round(pz), round(7 + random() * 5));
        }
    }
    return trees;
}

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
        .map(hole => ({ ...hole, number: course.holeName ? Number(course.holeName.exec(hole.tags.name ?? '')?.[1]) : Number(hole.tags.ref) }))
        .filter(hole => Number.isInteger(hole.number) && hole.number > 0)
        .sort((a, b) => a.number - b.number);
    if (holes.some((hole, i) => hole.number !== i + 1)) throw new Error(`${course.id}: holes are not numbered 1..n`);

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
    const { id, name, location, blurb, theme } = course;
    const info = { id, name, location, blurb, theme, holes: summary };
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
