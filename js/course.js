// course.js - The current hole: seeded layouts, real holes, and what the ball is standing on

import { YARDS_TO_UNITS } from './physics.js';
import { createRandom, randomSeed } from './random.js';
import { isOutOfBounds as outsideCourse } from './rules.js';
import { HoleView } from './courses/HoleView.js';
import { generatedHole, fairwayRing } from './courses/generatedHole.js';
import { TreeColliders } from './courses/TreeColliders.js';
import { themeOf } from './courses/themes.js';
import { insideRings, normalFrom } from './courses/HoleModel.js';
import logger from './utils/logger.js';

const NUMBER_OF_HILLS = 8;
const HILL_RADIUS = 30;
const HILL_FLATTEN_FACTOR = 0.2;
const HILL_X_SPREAD = 100;
const HILL_Y_POSITION = -5;
const HILL_Z_SPREAD = 500;
const HILL_Z_OFFSET = 50;

const HOLE_RADIUS_VISUAL = 0.1875; // Slightly larger arcade cup for clearer capture
const GREEN_RADIUS = 14;

const NUMBER_OF_TREES = 170;
const TREE_X_SPREAD = 190;
const TREE_Z_BEHIND_TEE = 35;
const TREE_Z_BEYOND_GREEN = 60;
const TREE_PATH_TOLERANCE = 23; // Keeps trees off the fairway ribbon
const TREE_MIN_HEIGHT = 5;
const TREE_HEIGHT_RANGE = 5;

const NUMBER_OF_BUNKERS = 8;
const BUNKER_NEAR_GREEN_CHANCE = 0.6;
const BUNKER_GREEN_GAP = 1;
const BUNKER_GREEN_RANGE = 5;
const BUNKER_FAIRWAY_X_SPREAD = 60;
const BUNKER_FAIRWAY_Z_OFFSET = 50; // Offset from tee for fairway bunkers
const BUNKER_MIN_SIZE = 2;
const BUNKER_SIZE_RANGE = 3;

const PAR_OPTIONS = [3, 4, 5];
const PAR3_MIN_DISTANCE = 100;
const PAR3_MAX_DISTANCE = 250;
const PAR4_MIN_DISTANCE = 250;
const PAR4_MAX_DISTANCE = 470;
const PAR5_MIN_DISTANCE = 470;
const PAR5_MAX_DISTANCE = 650;
const HOLE_X_VARIANCE_SPREAD = 10; // +/- 5 units left/right

let scene = null;
let lowDetail = false;
let look = null;
let view = null;
let flagIn = true;
let realHole = null; // HoleModel while playing a real course, null on generated holes
let hills = [];
let bunkerZones = [];
let greenZone = null;
let fairway = null;
let trees = null;
let sky = null; // Weather and sun, or null for the course's own light
let wind = null;

/**
 * Initialize the course module with a scene reference
 * @param {Object} sceneRef - Reference to Three.js scene
 * @param {Object} [options] - { low: true } lowers detail for phones; look is the view's Look
 */
function initCourse(sceneRef, { low = false, look: lookRef = null } = {}) {
    clearCourse();
    scene = sceneRef;
    lowDetail = low;
    look = lookRef;
}

/** Draws the current hole again after the look changed */
function redrawHole() {
    if (!view) return;
    const { hole } = view;
    view.dispose();
    view = new HoleView(scene, hole, { low: lowDetail, look, sky, wind });
    view.setFlag(flagIn);
}

/**
 * Sets the weather for holes shown from now on
 * @param {Object|null} next - From conditionsOnHole; null for the course's own light
 */
function setSky(next) {
    sky = next;
}

/** @param {Object} next - {direction, speed}; moves the flag, grass, trees and water at once */
function setWind(next) {
    wind = next;
    view?.setWind(next);
}

/** @param {boolean} isIn - In the hole, or lifted out for a putt */
function setFlag(isIn) {
    if (isIn === flagIn) return;
    flagIn = isIn;
    view?.setFlag(isIn);
}

function hitFlag(speed) {
    view?.hitFlag(speed);
}

/**
 * Moves what the wind moves; call once a frame
 * @param {...Object} spots - Where the camera and ball are; the light look draws far trees only near them
 */
function tick(...spots) {
    view?.tick();
    seeFrom(...spots);
}

/** Picks the trees to draw for a camera there, as while flying to the hole */
function seeFrom(...spots) {
    view?.revealTrees(spots);
}

function show(hole) {
    view?.dispose();
    trees = new TreeColliders(hole.trees, themeOf(hole.theme), (x, z) => hole.heightAt(x, z));
    view = new HoleView(scene, Object.assign(hole, { cupRadius: HOLE_RADIUS_VISUAL }), { low: lowDetail, look, sky, wind });
    view.setFlag(flagIn);
}

/**
 * Removes the current hole from the scene
 */
function clearCourse() {
    view?.dispose();
    view = null;
    realHole = null;
    hills = [];
    bunkerZones = [];
    greenZone = null;
    fairway = null;
    trees = null;
}

/**
 * Generates hill data for collision detection and rendering
 * @param {Function} random - Source of numbers in [0, 1)
 * @returns {Array} Hill data
 */
function generateHillLayout(random) {
    const layout = [];
    for (let i = 0; i < NUMBER_OF_HILLS; i++) {
        layout.push({
            position: {
                x: (random() - 0.5) * HILL_X_SPREAD,
                y: HILL_Y_POSITION, // Partially buried in the ground
                z: -random() * HILL_Z_SPREAD - HILL_Z_OFFSET // Start at least 50 units away from tee
            },
            radius: HILL_RADIUS,
            scaleY: HILL_FLATTEN_FACTOR
        });
    }
    return layout;
}

/**
 * Creates a generated hole
 * @param {Object} holePosition - {x, z} position for the hole
 * @param {number} holePar - Par value for the hole
 * @param {number} holeDistance - Distance in yards
 * @param {Object} [decorLayout] - Trees and bunkers from generateDecorLayout; random when omitted
 * @param {number} [seed] - Shapes the fairway edges and the horizon
 */
function createHole(holePosition, holePar, holeDistance, decorLayout = generateDecorLayout(holePosition, Math.random), seed = 0) {
    if (!scene) {
        logger.error("Course module not initialized with scene");
        return;
    }

    realHole = null;
    greenZone = { x: holePosition.x, z: holePosition.z, radius: GREEN_RADIUS };
    bunkerZones = decorLayout.bunkers.map(({ x, z, size }) => ({ x, z, radius: size }));
    fairway = [fairwayRing(holePosition, seed)];
    show(generatedHole({ ...decorLayout, holePosition, seed }, getTerrainHeightAt, GREEN_RADIUS));

    const height = getTerrainHeightAt(holePosition.x, holePosition.z);
    logger.info(`Hole created at (${holePosition.x.toFixed(2)}, ${holePosition.z.toFixed(2)}) with terrain height ${height.toFixed(2)}`);
    return {
        position: { x: holePosition.x, y: height, z: holePosition.z },
        par: holePar,
        distance: holeDistance
    };
}

/**
 * Shows a hole of a real course
 * @param {HoleModel} hole - From courseStore.loadHole
 * @returns {Object} Hole data in the same form as generateNewHole
 */
function showRealHole(hole) {
    if (!scene) {
        logger.error("Course module not initialized with scene");
        return;
    }

    clearCourse();
    realHole = hole;
    show(hole);
    const { x, z } = hole.pin;
    return { position: { x, y: hole.heightAt(x, z), z }, par: hole.par, distance: hole.yards, seed: 0, course: hole.course };
}

/**
 * Picks tree and bunker positions for a hole
 * @param {Object} holePosition - Position of the hole
 * @param {Function} random - Source of numbers in [0, 1)
 * @returns {Object} { trees: [{x, z, height}], bunkers: [{x, z, size}] }
 */
function generateDecorLayout(holePosition, random) {
    const trees = [];
    const bunkers = [];
    const treeSpan = -holePosition.z + TREE_Z_BEHIND_TEE + TREE_Z_BEYOND_GREEN;

    for (let i = 0; i < NUMBER_OF_TREES; i++) {
        const x = (random() - 0.5) * TREE_X_SPREAD;
        const z = TREE_Z_BEHIND_TEE - random() * treeSpan;
        const height = TREE_MIN_HEIGHT + random() * TREE_HEIGHT_RANGE;
        if (distancePointToLine({ x, z }, { x: 0, z: 12 }, holePosition) > TREE_PATH_TOLERANCE) trees.push({ x, z, height });
    }

    for (let i = 0; i < NUMBER_OF_BUNKERS; i++) {
        const nearGreen = random() < BUNKER_NEAR_GREEN_CHANCE;
        const size = random() * BUNKER_SIZE_RANGE + BUNKER_MIN_SIZE;
        if (nearGreen) {
            const angle = random() * Math.PI * 2;
            const away = GREEN_RADIUS + size + BUNKER_GREEN_GAP + random() * BUNKER_GREEN_RANGE;
            bunkers.push({ x: holePosition.x + Math.cos(angle) * away, z: holePosition.z + Math.sin(angle) * away, size });
        } else {
            const x = (random() - 0.5) * BUNKER_FAIRWAY_X_SPREAD;
            const z = -random() * Math.max(0, -holePosition.z - BUNKER_FAIRWAY_Z_OFFSET - GREEN_RADIUS * 2) - BUNKER_FAIRWAY_Z_OFFSET;
            bunkers.push({ x, z, size });
        }
    }
    return { trees, bunkers };
}

/**
 * Generate a new hole; the same seed always builds the same hole
 * @param {number} [seed] - Unsigned 32-bit seed; a fresh one is drawn when omitted
 * @returns {Object} Hole data, including the seed used
 */
function generateNewHole(seed = randomSeed()) {
    if (!scene) {
        logger.error("Course module not initialized with scene");
        return;
    }

    const layout = generateHoleLayout(seed);
    clearCourse();
    hills = layout.hills; // Hole, tree and bunker heights depend on the hills
    const holeData = createHole(layout.holePosition, layout.par, layout.distance, layout, seed);
    return { ...holeData, seed };
}

/**
 * Pure hole layout from a seed: par, distance, hole position, hills, trees and bunkers
 * @param {number} seed - Unsigned 32-bit seed
 * @returns {Object} Layout data
 */
function generateHoleLayout(seed) {
    const random = createRandom(seed);
    
    // Generate random par (3, 4, or 5)
    const holePar = PAR_OPTIONS[Math.floor(random() * PAR_OPTIONS.length)];
    
    // Generate distance based on par
    let holeDistance;
    switch(holePar) {
        case 3:
            holeDistance = Math.floor(random() * (PAR3_MAX_DISTANCE - PAR3_MIN_DISTANCE) + PAR3_MIN_DISTANCE); // 100-250 yards
            break;
        case 4:
            holeDistance = Math.floor(random() * (PAR4_MAX_DISTANCE - PAR4_MIN_DISTANCE) + PAR4_MIN_DISTANCE); // 250-470 yards
            break;
        case 5:
            holeDistance = Math.floor(random() * (PAR5_MAX_DISTANCE - PAR5_MIN_DISTANCE) + PAR5_MIN_DISTANCE); // 470-650 yards
            break;
    }
    
    // Convert yards to game units and set hole position
    const holeDistanceUnits = holeDistance * YARDS_TO_UNITS;
    
    // Add some randomness to hole position (slight left/right variance)
    const xVariance = (random() - 0.5) * HOLE_X_VARIANCE_SPREAD; // +/- 5 units left/right
    
    // Set hole position
    const holePosition = {
        x: xVariance,
        z: -holeDistanceUnits
    };
    
    return {
        seed,
        par: holePar,
        distance: holeDistance,
        holePosition,
        hills: generateHillLayout(random),
        ...generateDecorLayout(holePosition, random)
    };
}

/**
 * Height of one hill's visible surface at x,z (0 outside its footprint)
 */
function hillHeightAt(hill, x, z) {
    const dx = x - hill.position.x;
    const dz = z - hill.position.z;
    const distanceSquared = dx * dx + dz * dz;
    const radiusSquared = hill.radius * hill.radius;
    if (distanceSquared >= radiusSquared) return 0;

    return Math.max(0, hill.position.y + hill.scaleY * Math.sqrt(radiusSquared - distanceSquared));
}

/**
 * Get terrain height at a specific x,z position
 * @param {number} x - X position
 * @param {number} z - Z position
 * @returns {number} Height of terrain at position
 */
function getTerrainHeightAt(x, z) {
    if (realHole) return realHole.heightAt(x, z);

    let height = 0;
    for (const hill of hills) {
        height = Math.max(height, hillHeightAt(hill, x, z));
    }
    return height;
}

/**
 * Utility function: Calculate distance from point to line
 * Used to determine if a point is near the path from A to B
 */
function distancePointToLine(point, lineStart, lineEnd) {
    const dx = lineEnd.x - lineStart.x;
    const dz = lineEnd.z - lineStart.z;
    const lineLengthSquared = dx * dx + dz * dz;
    
    // Handle case where line start and end are the same point
    if (lineLengthSquared === 0) {
        return Math.sqrt(
            Math.pow(point.x - lineStart.x, 2) + 
            Math.pow(point.z - lineStart.z, 2)
        );
    }
    
    // Calculate projection of point onto line
    const t = Math.max(0, Math.min(1, (
        (point.x - lineStart.x) * dx + 
        (point.z - lineStart.z) * dz
    ) / lineLengthSquared));
    
    const projX = lineStart.x + t * dx;
    const projZ = lineStart.z + t * dz;
    
    // Calculate distance from point to projection
    return Math.sqrt(
        Math.pow(point.x - projX, 2) + 
        Math.pow(point.z - projZ, 2)
    );
}

/**
 * Get terrain data for physics calculations
 * @returns {Object} Height, slope and surface lookups
 */
function getTerrainData() {
    return {
        hills,
        getHeightAt: getTerrainHeightAt,
        getNormalAt: getTerrainNormalAt,
        getSurfaceAt,
        getWaterLevelAt,
        trees,
        wetness: sky ? Math.max(sky.rain, sky.snow * 0.5) : 0
    };
}

function getTerrainNormalAt(x, z) {
    return normalFrom(getTerrainHeightAt, x, z);
}

function getSurfaceAt(x, z) {
    if (realHole) return realHole.surfaceAt(x, z);

    const inside = zone => (x - zone.x) ** 2 + (z - zone.z) ** 2 <= zone.radius ** 2;
    if (bunkerZones.some(inside)) return 'bunker';
    if (greenZone && inside(greenZone)) return 'green';
    if (!fairway || insideRings(fairway, x, z) || Math.hypot(x, z) < 4) return 'fairway';
    return 'rough';
}

/** @returns {number|null} Height of the water at x,z, or null on land */
function getWaterLevelAt(x, z) {
    return realHole ? realHole.waterLevelAt(x, z) : null;
}

function getBunkerZones() {
    return bunkerZones.map(zone => ({ ...zone }));
}

/**
 * Where the default aim points: the pin, or the corner of a dogleg when the pin is out of reach
 * @param {Object} from - {x, z} of the ball
 * @param {Object} pin - {x, z} of the hole
 */
function getAimPoint(from, pin) {
    return realHole ? realHole.aimPointFrom(from) : pin;
}

/**
 * Keeps long grass from hiding the ball
 * @param {Object} position - {x, y, z} of the ball in play
 * @param {Map} [positions] - All balls visible to a spectator
 */
function setClearing(position, positions) {
    view?.setClearing(position, positions);
}

function isOutOfBounds(position) {
    return realHole ? realHole.isOutOfBounds(position) : outsideCourse(position);
}

// Export the module functions
export {
    initCourse,
    redrawHole,
    setSky,
    setWind,
    tick,
    seeFrom,
    createHole,
    showRealHole,
    generateNewHole,
    generateHoleLayout,
    clearCourse,
    getTerrainHeightAt,
    hillHeightAt,
    getTerrainData,
    setFlag,
    hitFlag,
    getSurfaceAt,
    getWaterLevelAt,
    getBunkerZones,
    getAimPoint,
    isOutOfBounds,
    setClearing,
    HOLE_RADIUS_VISUAL
};
