// gameState.js - Manages game state, scoring, and progression

import { getTerrainData, getSurfaceAt, getAimPoint, isOutOfBounds } from './course.js';
import { BallPhysics, YARDS_TO_UNITS } from './physics.js';
import { MAX_STROKES_PER_HOLE } from './rules.js';
import { getClub, recommendClub } from './clubs.js';
import * as Camera from './camera.js';
import { eventBus } from './events.js'; // Import eventBus
import logger from './utils/logger.js'; // Import logger
import { createClassicShotIntent, normalizeShotIntent } from './shotControls/ShotIntent.js';
import { CONTROL_MODES } from './shotControls/controlModes.js';
import { rollHoleWind, gustWind } from './wind.js';
import { describeShotShape, backspinForClub } from './shotShape.js';

// Game state enum
const GameState = {
    INITIALIZING: 'initializing',
    AIMING: 'aiming',
    POWER: 'power',
    ACCURACY: 'accuracy',
    IN_FLIGHT: 'in-flight',
    EVALUATING: 'evaluating',
    COMPLETE: 'complete'
};

const ARROW_LIFT = 0.2;
const TEE_BALL_POSITION = Object.freeze({ x: 0, y: 0.1, z: 0 });
const SETTLE_FRAMES = Object.freeze({ land: 75, water: 125, hole: 35 }); // How long the camera stays on a finished shot
const FLAG_CHOICE_DISTANCE = 1.5; // units; nearer than this the flag is always out
const SINK_FRAMES = 60;
const SINK_SPEED = 0.008;
const DROP_CLEARANCE = 1; // units from the water, about two club lengths
const DROP_REACH = 16;
const DROP_MAX_TILT = 0.94; // Upright part of the slope; steeper than 20 degrees is no place to stand

// Centralized game state object
let state = {
    gameState: GameState.INITIALIZING,
    direction: 0,
    power: 0,
    accuracy: 0,
    flagChoice: null, // In (true) or out (false) as the player on the green asked; null for the custom
    bite: 0, // Roll or bite set on this screen for the next shot
    shotOrigin: null,
    shotInfo: { power: 0, accuracy: 0, direction: 0, club: '', controlMode: CONTROL_MODES.CLASSIC },
    currentControlMode: CONTROL_MODES.CLASSIC,
    currentHole: 1,
    firstHole: 1,
    totalHoles: 9,
    strokes: 0,
    scoreCard: [],
    currentClub: 'driver', // Default to driver
    holeData: {
        position: { x: 0, y: 0, z: -20 },
        par: 3,
        distance: 100
    },
    windData: {
        direction: 0, // in degrees (0 = North, 90 = East, etc.)
        speed: 0      // in mph
    },
    windInitialized: false,
    ballPhysics: null,
    ball: null, // Reference to Three.js ball object
    scene: null, // Reference to Three.js scene object
    directionArrow: null // Reference to Three.js direction arrow object
};

/**
 * Initialize the game state module
 * @param {Object} sceneRef - Reference to Three.js scene
 * @param {Object} ballRef - Reference to the ball object
 * @param {Object} arrowRef - Reference to the direction arrow
 */
function initGameState(sceneRef, ballRef, arrowRef) {
    state.scene = sceneRef;
    state.ball = ballRef;
    state.directionArrow = arrowRef;
    
    // Start in aiming state
    setGameState(GameState.AIMING);
    
    // Generate initial wind
    generateWind();
}

/**
 * Set the current game state
 * @param {string} state - New game state
 */
function setGameState(newStateValue) {
    const oldState = state.gameState;
    state.gameState = newStateValue;
    
    eventBus.emit('gameStateChanged', { oldState, newState: newStateValue, fullState: getFullState() });
    announceFlag();
}

/**
 * Get the current game state
 * @returns {string} Current game state
 */
function getGameState() {
    return state.gameState;
}

/**
 * Set the hole data
 * @param {Object} data - Hole data
 */
function setHoleData(data) {
    state.holeData = { ...data };
    
    // Update camera with hole position
    Camera.setHolePosition(state.holeData.position);
    
    // Reset stroke count for new hole
    state.strokes = 0;
    
    if (state.gameState === GameState.AIMING) {
        updateDirectionArrow();
        updateShotSetupCamera();
    }

    const fullState = getFullState();
    eventBus.emit('holeDataUpdated', { holeData: fullState.holeData, fullState });
    
    // Update UI information (this will be handled by event listeners now)
    // updateInfo(); // No longer needed directly here
}

/**
 * Sets the wind for a hole
 * @param {Object} [given] - {direction, speed}; rolled at random when omitted
 */
function generateWind(given = null) {
    const previous = state.windInitialized ? { ...state.windData } : null;
    state.windData = given ?? rollHoleWind(previous);
    state.windInitialized = true;

    eventBus.emit('windDataUpdated', { windData: state.windData, fullState: getFullState() });
    
    // Update UI information (this will be handled by event listeners now)
    // updateInfo(); // No longer needed directly here
}

/**
 * Adjust shot direction
 * @param {number} amount - Amount to adjust direction in degrees
 */
function adjustDirection(amount) {
    // Only allow direction adjustment in aiming state
    if (state.gameState !== GameState.AIMING) return;
    
    // Limit direction adjustment to -45 to 45 degrees
    state.direction = Math.max(-45, Math.min(45, state.direction + amount));
    
    // Update direction arrow
    updateDirectionArrow();
    updateShotSetupCamera();
    
    eventBus.emit('directionUpdated', { direction: state.direction, fullState: getFullState() });
    
    // Update UI information (this will be handled by event listeners now)
    // updateInfo(); // No longer needed directly here
}

/**
 * Set absolute direction value
 * @param {number} value - Direction in degrees
 */
function setDirection(value) {
    // Only allow direction setting in aiming state
    if (state.gameState !== GameState.AIMING) return;
    
    // Limit direction to -45 to 45 degrees
    state.direction = Math.max(-45, Math.min(45, value));
    
    // Update direction arrow
    updateDirectionArrow();
    updateShotSetupCamera();
    
    eventBus.emit('directionUpdated', { direction: state.direction, fullState: getFullState() });
    
    // Update UI information (this will be handled by event listeners now)
    // updateInfo(); // No longer needed directly here
}

/** Sets roll (-1) or bite (1) for the next shot from this screen */
function setBite(bite) {
    state.bite = bite;
}

/**
 * The flag stays in for shots from off the green. On it, the flag comes out unless the player far
 * enough away asks for it, to have something to putt against.
 * @returns {Object} {isIn, canChoose}
 */
function getFlag() {
    if (state.gameState === GameState.IN_FLIGHT || state.gameState === GameState.EVALUATING) return { isIn: state.ballPhysics?.flagIn ?? true, canChoose: false };
    if (!state.ball || getSurfaceAt(state.ball.position.x, state.ball.position.z) !== 'green') return { isIn: true, canChoose: false };
    if (getDistanceToHole() < FLAG_CHOICE_DISTANCE) return { isIn: false, canChoose: false };
    return { isIn: state.flagChoice ?? false, canChoose: state.gameState === GameState.AIMING };
}

function setFlagIn(isIn) {
    if (!getFlag().canChoose) return false;
    state.flagChoice = isIn;
    announceFlag();
    return true;
}

function announceFlag() {
    eventBus.emit('flagChanged', getFlag());
}

/**
 * Update the direction arrow based on current direction
 */
function updateDirectionArrow() {
    if (!state.directionArrow) return;
    
    // Calculate angle to hole from ball position
    const angleToHole = calculateAngleToHole();
    
    // Calculate the final direction (angle to hole + player adjustment)
    const finalDirection = angleToHole + state.direction;
    
    // Update arrow rotation
    state.directionArrow.rotation.x = Math.PI / 2; // Keep pointing forward
    state.directionArrow.rotation.z = finalDirection * (Math.PI / 180);
}

function updateShotSetupCamera() {
    if (!state.ball) return;

    Camera.setShotSetupMode(
        state.ball.position,
        calculateAngleToHole(),
        state.currentClub,
        state.holeData.position
    );
}

/**
 * Calculate angle from ball to hole
 * @returns {number} Angle in degrees
 */
function calculateAngleToHole() {
    // If ball doesn't exist, return 0
    if (!state.ball) return 0;
    
    // Calculate vector from ball to hole
    const target = getAimPoint(state.ball.position, state.holeData.position);
    const dx = target.x - state.ball.position.x;
    const dz = target.z - state.ball.position.z;
    
    // Calculate angle in radians, then convert to degrees
    // atan2 gives angle in the range (-PI, PI)
    // Negative Z is "forward" in Three.js, so we need to adjust our math
    // to make 0 degrees point up/north (negative Z)
    let angle = Math.atan2(dx, -dz) * (180 / Math.PI);
    
    // Return the angle
    return angle;
}

function getDistanceToHole() {
    if (!state.ball || !state.holeData?.position) return 0;

    return Math.sqrt(
        Math.pow(state.ball.position.x - state.holeData.position.x, 2) +
        Math.pow(state.ball.position.z - state.holeData.position.z, 2)
    );
}

function getFullState() {
    return {
        ...state,
        distanceToHole: getDistanceToHole(),
        holeData: {
            ...state.holeData,
            currentHole: state.currentHole
        }
    };
}

function updateInfo() {
    eventBus.emit('gameStateChanged', {
        oldState: state.gameState,
        newState: state.gameState,
        fullState: getFullState()
    });
}

/**
 * Start the power meter for a shot
 */
function startPowerMeter() {
    // Only allow starting power meter in aiming state
    if (state.gameState !== GameState.AIMING) return false;
    if (state.currentControlMode !== CONTROL_MODES.CLASSIC) return false;
    
    // Change game state
    setGameState(GameState.POWER);
    
    // Reset power
    state.power = 0;
    return true;
}

/**
 * Set the shot power
 * @param {number} value - Power value (0-1)
 */
function setPower(value) {
    // Only allow setting power in power state
    if (state.gameState !== GameState.POWER) return;
    
    // Clamp power between 0 and 1
    state.power = Math.max(0, Math.min(1, value));
    
    // Change game state to accuracy
    setGameState(GameState.ACCURACY);
    
    // Reset accuracy
    state.accuracy = 0;
}

/**
 * Set the shot accuracy
 * @param {number} value - Accuracy value (0-1)
 */
function setAccuracy(value) {
    // Only allow setting accuracy in accuracy state
    if (state.gameState !== GameState.ACCURACY) return;
    
    // Clamp accuracy between 0 and 1
    state.accuracy = Math.max(0, Math.min(1, value));
    
    // Increment stroke count
    state.strokes++;
    
    // Take the shot
    takeShot(createClassicShotIntent({
        directionOffset: state.direction,
        power: state.power,
        accuracy: state.accuracy
    }));
}

/**
 * Take a shot with the current power, accuracy, and direction
 */
function takeShot(intentData) {
    const intent = normalizeShotIntent(intentData);
    const { isIn: flagIn } = getFlag();
    state.flagChoice = null;
    const bite = intent.bite + state.bite; // Before the ball leaves: the control centres itself as soon as it does
    state.bite = 0;
    state.power = intent.power;
    state.accuracy = intent.accuracy;

    const accuracyEffect = (intent.accuracy - 0.5) * 2;
    const angleToHole = calculateAngleToHole();
    const finalDirection = angleToHole + intent.directionOffset + (accuracyEffect * 45);
    const shotWind = gustWind(state.windData);

    // Store shot info
    state.shotInfo = {
        power: state.power.toFixed(2),
        accuracy: state.accuracy.toFixed(2),
        direction: finalDirection.toFixed(2),
        club: state.currentClub,
        controlMode: intent.source,
        wind: shotWind,
        shape: describeShotShape(intent.curve)
    };
    
    state.shotOrigin = {
        x: state.ball.position.x,
        y: state.ball.position.y,
        z: state.ball.position.z
    };

    state.lastDry = { x: state.shotOrigin.x, z: state.shotOrigin.z };
    eventBus.emit('shotStruck', { club: state.currentClub, surface: getSurfaceAt(state.shotOrigin.x, state.shotOrigin.z), power: state.power });

    // Update game state
    setGameState(GameState.IN_FLIGHT);
    
    // Hide direction arrow during flight
    if (state.directionArrow) {
        state.directionArrow.visible = false;
    }
    
    // Get current club properties
    const club = getClub(state.currentClub);
    
    // Initialize ball physics - now with hole position
    state.ballPhysics = new BallPhysics(
        {
            x: state.ball.position.x,
            y: state.ball.position.y,
            z: state.ball.position.z
        },
        finalDirection,
        state.power,
        club,
        shotWind,
        state.holeData.position, // Pass hole position for better collision detection
        { side: intent.curve, back: backspinForClub(club, intent.spin), bite },
        flagIn
    );
    announceFlag();
    
    // DEBUG: Log shot parameters
    logger.debug(`Shot: club=${state.currentClub}, power=${state.power.toFixed(2)}, direction=${finalDirection.toFixed(1)}°`);
    
    // Update camera to follow the ball
    Camera.setFollowMode(state.ball.position, finalDirection);
    
    // Update UI information
    updateInfo();
}

/**
 * Update the ball physics for the current frame
 * @returns {boolean} True if the ball is still in motion
 */
function updateBallPhysics() {
    if (state.gameState !== GameState.IN_FLIGHT || !state.ballPhysics) return false;
    if (!state.ballPhysics.isInFlight) return settle();
    
    // Get terrain data for collision detection
    const terrain = getTerrainData();
    
    // Update physics and apply to ball
    const treeHitBefore = state.ballPhysics.treeHit;
    const isStillMoving = state.ballPhysics.update(state.ball, terrain);
    if (state.ballPhysics.treeHit !== treeHitBefore) eventBus.emit('treeHit', { part: state.ballPhysics.treeHit });
    if (state.ballPhysics.flagHit) eventBus.emit('flagHit', { speed: state.ballPhysics.flagHit });
    if (state.ballPhysics.impact) eventBus.emit('ballLanded', state.ballPhysics.impact);
    if (state.ballPhysics.inWater) eventBus.emit('ballSplashed');
    
    const { x, z } = state.ball.position;
    if (getSurfaceAt(x, z) !== 'water' && !isOutOfBounds(state.ball.position)) state.lastDry = { x, z };

    // Update camera to follow ball
    Camera.updateCamera(state.ball.position);
    
    if (isStillMoving) {
        eventBus.emit('ballMoved', { distanceToHole: getDistanceToHole() });
    }
    
    return true;
}

/**
 * Holds the view on a stopped ball, or on the splash as it sinks, before judging the shot
 * @returns {boolean} False once the shot has been judged
 */
function settle() {
    const { ballPhysics, ball } = state;
    ballPhysics.settled = (ballPhysics.settled ?? 0) + 1;
    if (ballPhysics.inWater) ball.position.y -= ballPhysics.settled < SINK_FRAMES ? SINK_SPEED : 0;
    if (ballPhysics.settled < (ballPhysics.inWater ? SETTLE_FRAMES.water : ballPhysics.inHole ? SETTLE_FRAMES.hole : SETTLE_FRAMES.land)) {
        Camera.updateCamera(ball.position);
        return true;
    }
    evaluateShot();
    return false;
}

/**
 * Where to drop after finding water: beside the spot the ball last crossed its edge, no nearer the hole
 * @returns {Object|null} {x, z}, or null when there is nowhere fair to stand
 */
function findDrop({ x, z }) {
    const { position: hole } = state.holeData;
    const terrain = getTerrainData();
    const limit = Math.hypot(x - hole.x, z - hole.z) - 0.05;
    const isDry = (px, pz) => getSurfaceAt(px, pz) !== 'water' && !isOutOfBounds({ x: px, z: pz });
    for (let reach = DROP_CLEARANCE; reach <= DROP_REACH; reach += 0.75) {
        for (let i = 0; i < 24; i++) {
            const angle = i / 24 * Math.PI * 2, px = x + Math.cos(angle) * reach, pz = z + Math.sin(angle) * reach;
            if (Math.hypot(px - hole.x, pz - hole.z) < limit || !isDry(px, pz) || terrain.getNormalAt(px, pz).y < DROP_MAX_TILT) continue;
            const isClear = [0, 1, 2, 3, 4, 5, 6, 7].every(k => isDry(px + Math.cos(k * Math.PI / 4) * DROP_CLEARANCE, pz + Math.sin(k * Math.PI / 4) * DROP_CLEARANCE));
            if (isClear) return { x: px, z: pz };
        }
    }
    return null;
}

/**
 * Evaluate the shot result
 */
function evaluateShot() {
    setGameState(GameState.EVALUATING);
    recordShotDistance();

    const distanceToHole = Math.sqrt(
        Math.pow(state.ball.position.x - state.holeData.position.x, 2) +
        Math.pow(state.ball.position.z - state.holeData.position.z, 2)
    );

    if (state.ballPhysics.inHole || distanceToHole < 0.15) {
        state.ball.position.x = state.holeData.position.x;
        state.ball.position.z = state.holeData.position.z;
        state.ball.position.y = state.holeData.position.y - 0.05;

        logger.info("HOLE COMPLETE! Ball is in the hole.");
        completeHole();
        return;
    }

    const { x, z } = state.ball.position;
    const inWater = state.ballPhysics.inWater || getSurfaceAt(x, z) === 'water';
    if ((inWater || isOutOfBounds(state.ball.position)) && state.shotOrigin) {
        state.strokes++;
        const drop = inWater && state.lastDry ? findDrop(state.lastDry) : null;
        if (drop) state.ball.position.set(drop.x, getTerrainData().getHeightAt(drop.x, drop.z) + TEE_BALL_POSITION.y, drop.z);
        else state.ball.position.set(state.shotOrigin.x, state.shotOrigin.y, state.shotOrigin.z);
        eventBus.emit('outOfBounds', { inWater, dropped: Boolean(drop), strokes: state.strokes, fullState: getFullState() });
    }

    if (state.strokes >= MAX_STROKES_PER_HOLE) {
        state.strokes = MAX_STROKES_PER_HOLE;
        completeHole({ pickedUp: true });
        return;
    }

    prepareForNextShot();
}

function recordShotDistance() {
    if (!state.shotOrigin) return;

    const dx = state.ball.position.x - state.shotOrigin.x;
    const dz = state.ball.position.z - state.shotOrigin.z;
    state.shotInfo = {
        ...state.shotInfo,
        distanceYards: Math.round(Math.sqrt(dx * dx + dz * dz) / YARDS_TO_UNITS)
    };
}

/**
 * Complete the current hole
 */
function completeHole({ pickedUp = false } = {}) {
    // Calculate score relative to par
    const relativeToPar = state.strokes - state.holeData.par;
    
    // Update score card
    state.scoreCard.push({
        hole: state.currentHole,
        par: state.holeData.par,
        distance: state.holeData.distance,
        strokes: state.strokes,
        toPar: relativeToPar
    });
    
    // Set game state to complete
    setGameState(GameState.COMPLETE);
    
    // Set camera to show result
    Camera.setResultMode(state.ball.position, state.holeData.position);
    
    // Determine score name
    let scoreName;
    if (pickedUp) scoreName = "Picked up";
    else if (relativeToPar <= -3) scoreName = "Albatross";
    else if (relativeToPar === -2) scoreName = "Eagle";
    else if (relativeToPar === -1) scoreName = "Birdie";
    else if (relativeToPar === 0) scoreName = "Par";
    else if (relativeToPar === 1) scoreName = "Bogey";
    else if (relativeToPar === 2) scoreName = "Double Bogey";
    else scoreName = "Triple+ Bogey";
    
    // Emit hole complete event
    eventBus.emit('holeComplete', {
        scoreName,
        pickedUp,
        strokes: state.strokes,
        relativeToPar,
        shotInfo: { ...state.shotInfo },
        scoreCard: state.scoreCard,
        fullState: getFullState()
    });
}

function setupAimingFromBall() {
    state.direction = 0;

    if (state.directionArrow) {
        state.directionArrow.position.set(state.ball.position.x, state.ball.position.y + ARROW_LIFT, state.ball.position.z);
        state.directionArrow.visible = true;
    }

    autoSelectClub();
    updateDirectionArrow();
    updateShotSetupCamera();
    setGameState(GameState.AIMING);
}

/**
 * Prepare for the next shot
 */
function prepareForNextShot() {
    setupAimingFromBall();

    const distanceToHole = Math.sqrt(
        Math.pow(state.ball.position.x - state.holeData.position.x, 2) +
        Math.pow(state.ball.position.z - state.holeData.position.z, 2)
    );
    eventBus.emit('shotComplete', {
        distanceToHole,
        strokes: state.strokes,
        fullState: getFullState()
    });
}

function getBallSnapshot() {
    return {
        x: state.ball.position.x,
        y: state.ball.position.y,
        z: state.ball.position.z,
        strokes: state.strokes,
        holed: state.gameState === GameState.COMPLETE
    };
}

function loadBallSnapshot({ x, y, z, strokes }) {
    if (state.gameState === GameState.IN_FLIGHT) return false;
    state.flagChoice = null;

    state.ball.position.set(x, y, z);
    state.ball.rotation.set(0, 0, 0);
    state.strokes = strokes;
    setupAimingFromBall();
    return true;
}

/**
 * Move to the next hole
 * @returns {boolean} True if there are more holes, false if the round is complete
 */
function nextHole() {
    state.flagChoice = null;
    // Check if we've finished all holes
    if (state.currentHole === lastHole()) {
        // Round complete
        return false;
    }
    
    // Increment hole number
    state.currentHole++;
    
    // Reset ball position
    if (state.ball) {
        state.ball.position.set(TEE_BALL_POSITION.x, TEE_BALL_POSITION.y, TEE_BALL_POSITION.z);
        state.ball.rotation.set(0, 0, 0);
    }
    
    // Reset direction arrow
    if (state.directionArrow) {
        state.directionArrow.position.set(0, 0.3, 0);
        state.directionArrow.rotation.x = Math.PI / 2;
        state.directionArrow.rotation.z = 0;
        state.directionArrow.visible = true;
    }
    
    // Reset game variables
    state.direction = 0;
    state.power = 0;
    state.accuracy = 0;
    state.shotInfo = { power: 0, accuracy: 0, direction: 0, club: '', controlMode: CONTROL_MODES.CLASSIC };
    state.currentClub = 'driver'; // Default to driver for tee shot
    
    // Set camera to overview mode
    Camera.setOverviewMode();
    
    // Reset game state
    setGameState(GameState.AIMING);
    
    return true;
}

/**
 * Auto-select appropriate club based on distance to hole
 */
function autoSelectClub() {
    // Calculate distance to hole
    const distanceToHole = Math.sqrt(
        Math.pow(state.ball.position.x - state.holeData.position.x, 2) +
        Math.pow(state.ball.position.z - state.holeData.position.z, 2)
    );
    
    // Get recommended club
    state.currentClub = recommendClub(distanceToHole, getSurfaceAt(state.ball.position.x, state.ball.position.z));
}

/**
 * Set the current club
 * @param {string} clubName - Name of the club
 */
function setCurrentClub(clubName) {
    state.currentClub = clubName;

    if (state.gameState === GameState.AIMING) {
        updateShotSetupCamera();
    }
    
    eventBus.emit('clubSelected', { clubName: state.currentClub, fullState: getFullState() });
    
    // Update UI information (this will be handled by event listeners now)
    // updateInfo(); // No longer needed directly here
}

/**
 * Get the current club
 * @returns {string} Current club name
 */
function getCurrentClub() {
    return state.currentClub;
}



/**
 * Get current score card data
 * @returns {Array} Score card data
 */
function getScoreCard() {
    return [...state.scoreCard];
}

/**
 * Reset the entire game
 */
function resetGame() {
    state.flagChoice = null;
    // Reset to first hole
    state.currentHole = state.firstHole;
    
    // Clear score card
    state.scoreCard = [];
    state.strokes = 0;
    state.shotOrigin = null;
    
    // Reset ball position
    if (state.ball) {
        state.ball.position.set(TEE_BALL_POSITION.x, TEE_BALL_POSITION.y, TEE_BALL_POSITION.z);
        state.ball.rotation.set(0, 0, 0);
    }
    
    // Reset direction arrow
    if (state.directionArrow) {
        state.directionArrow.position.set(0, 0.3, 0);
        state.directionArrow.rotation.x = Math.PI / 2;
        state.directionArrow.rotation.z = 0;
        state.directionArrow.visible = true;
    }
    
    // Reset game variables
    state.direction = 0;
    state.power = 0;
    state.accuracy = 0;
    state.shotInfo = { power: 0, accuracy: 0, direction: 0, club: '', controlMode: CONTROL_MODES.CLASSIC };
    state.currentClub = 'driver';
    
    // Set camera to overview mode
    Camera.setOverviewMode();
    
    // Reset game state
    setGameState(GameState.AIMING);
}

function takeShotFromIntent(intentData) {
    if (state.gameState !== GameState.AIMING) return false;

    const intent = normalizeShotIntent(intentData);
    if (intent.source !== state.currentControlMode) return false;

    state.strokes++;
    takeShot(normalizeShotIntent({
        ...intent,
        directionOffset: state.direction + intent.directionOffset
    }));
    return true;
}

function setControlMode(controlMode) {
    if (state.gameState !== GameState.AIMING) return false;
    if (!Object.values(CONTROL_MODES).includes(controlMode)) return false;

    state.currentControlMode = controlMode;
    eventBus.emit('controlModeChanged', { controlMode, fullState: getFullState() });
    updateInfo();
    return true;
}

function getControlMode() {
    return state.currentControlMode;
}

function isRoundComplete() {
    return state.currentHole === lastHole() && state.gameState === GameState.COMPLETE;
}

/**
 * Choose which holes make up the round, before it starts
 */
function setRound({ firstHole = 1, totalHoles = 9 } = {}) {
    state.firstHole = firstHole;
    state.totalHoles = totalHoles;
    state.currentHole = firstHole;
}

/** Adds holes to a finished round, on the same card */
function extendRound(more) {
    state.totalHoles += more;
}

function getHolePosition() {
    return { ...state.holeData.position };
}

function getRound() {
    return { first: state.firstHole, count: state.totalHoles };
}

function lastHole() {
    return state.firstHole + state.totalHoles - 1;
}

function getCurrentHole() {
    return state.currentHole;
}

function getTotalHoles() {
    return state.totalHoles;
}

function getShotInfo() {
    return { ...state.shotInfo };
}

// Export the module functions
export {
    GameState,
    TEE_BALL_POSITION,
    isRoundComplete,
    setRound,
    getCurrentHole,
    initGameState,
    setGameState,
    getGameState,
    setHoleData,
    generateWind,
    adjustDirection,
    setBite,
    getFlag,
    setFlagIn,
    setDirection,
    startPowerMeter,
    setPower,
    setAccuracy,
    updateBallPhysics,
    nextHole,
    setCurrentClub,
    getCurrentClub,
    // registerCallbacks removed
    getScoreCard,
    resetGame,
    extendRound,
    takeShotFromIntent,
    setControlMode,
    getControlMode,
    getShotInfo,
    getTotalHoles,
    getRound,
    getHolePosition,
    getBallSnapshot,
    loadBallSnapshot
};
