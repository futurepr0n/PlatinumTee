// clubs.js - Manages golf clubs, their specifications and behavior

// Import utility functions
import { YARDS_TO_UNITS } from './physics.js';

// Club types and their distances (at 100% power)
const CLUBS = {
    driver: { 
        name: 'driver',
        displayName: 'Driver',
        maxDistance: 400, 
        height: 0.8,
        accuracy: 0.7   // Lower = harder to hit accurately
    },
    wood3: { 
        name: 'wood3',
        displayName: '3 Wood',
        maxDistance: 300, 
        height: 0.7,
        accuracy: 0.75
    },
    hybrid: { 
        name: 'hybrid',
        displayName: 'Hybrid',
        maxDistance: 250, 
        height: 0.6,
        accuracy: 0.8
    },
    iron5: { 
        name: 'iron5',
        displayName: '5 Iron',
        maxDistance: 200, 
        height: 0.55,
        accuracy: 0.82
    },
    iron7: { 
        name: 'iron7',
        displayName: '7 Iron',
        maxDistance: 170, 
        height: 0.5,
        accuracy: 0.85
    },
    iron9: { 
        name: 'iron9',
        displayName: '9 Iron',
        maxDistance: 140, 
        height: 0.45,
        accuracy: 0.87
    },
    pitchingWedge: { 
        name: 'pitchingWedge',
        displayName: 'Pitching Wedge',
        maxDistance: 120, 
        height: 0.4,
        accuracy: 0.9
    },
    sandWedge: { 
        name: 'sandWedge',
        displayName: 'Sand Wedge',
        maxDistance: 90, 
        height: 0.35,
        accuracy: 0.92
    },
    putter: { 
        name: 'putter',
        displayName: 'Putter',
        maxDistance: 45, 
        height: 0.1,
        accuracy: 0.95
    }
};

// Total travel in yards at 0%, 5%, ... 100% power: flat ground, no wind, neutral shape.
// Measured from BallPhysics; regenerate with `node tests/helpers/clubTravel.mjs` after physics changes.
const TRAVEL_POWER_STEP = 0.05;
const CLUB_TRAVEL_YARDS = {
    driver: [8.04, 13.88, 21.06, 28.42, 37.59, 47.21, 57.42, 68.8, 79.7, 91.45, 104.52, 117.09, 130.37, 143.89, 156.77, 171.13, 185.38, 199.88, 213.96, 228.48, 243.24],
    wood3: [6.8, 11.52, 17.09, 23.4, 30.75, 38.5, 46.39, 55.61, 64.9, 74.03, 85.43, 95.5, 106.99, 117.61, 129.32, 140.93, 152.65, 164.83, 176.85, 189.63, 202.82],
    hybrid: [5.66, 9.25, 13.82, 18.81, 24.07, 30.58, 36.96, 44.5, 52.09, 60.51, 68.62, 77.76, 85.67, 95.55, 105.59, 114.25, 124.9, 134.54, 145.2, 154.91, 166.43],
    iron5: [4.78, 7.83, 11.27, 15.46, 20.26, 25.03, 30.75, 36.84, 42.81, 49.23, 56.75, 63.24, 71.07, 78.72, 86.33, 94.9, 102.81, 111.3, 119.7, 128.87, 137.59],
    iron7: [3.91, 6.31, 9.43, 12.52, 16.29, 20.19, 24.63, 29.35, 34.68, 39.93, 45.56, 51.32, 57.43, 63.64, 69.95, 76.54, 83.56, 90.5, 97.05, 104.54, 111.93],
    iron9: [3.16, 5.13, 7.44, 10.1, 12.67, 15.91, 19.2, 22.99, 26.8, 31.14, 35.61, 39.65, 44.62, 49.67, 54.46, 59.84, 64.97, 70.65, 75.7, 82.26, 87.82],
    pitchingWedge: [2.46, 3.78, 5.59, 7.34, 9.62, 11.85, 14.38, 17.31, 19.99, 22.93, 26.4, 29.77, 33.02, 36.6, 41.07, 44.7, 48.43, 52.8, 56.74, 61.77, 65.91],
    sandWedge: [1.8, 2.75, 3.91, 5.21, 6.73, 8.27, 10, 11.96, 13.88, 16.09, 18.38, 20.55, 22.82, 25.46, 27.99, 30.91, 33.8, 36.82, 39.6, 42.54, 45.8],
    putter: [0.45, 0.84, 1.47, 2.24, 3.13, 4.12, 5.18, 6.32, 7.53, 8.8, 10.13, 11.51, 12.94, 14.42, 15.95, 17.52, 19.13, 20.79, 22.48, 24.21, 25.98]
};

// Shortest reach first, so recommendClub can return the first club that gets there.
const CLUBS_BY_REACH = Object.keys(CLUB_TRAVEL_YARDS).sort((a, b) => getClubReach(a) - getClubReach(b));

/**
 * Returns the current club selection
 * @param {string} clubName - The name of the club to get
 * @returns {Object} The club object
 */
function getClub(clubName) {
    return CLUBS[clubName] || CLUBS.driver;
}

/**
 * Recommends the appropriate club based on distance to the hole
 * Picks the shortest club whose measured full-power travel reaches the target.
 * @param {number} distanceToHole - Distance to hole in game units
 * @param {string} [surface] - What the ball lies on; the putter is only for the green
 * @returns {string} The recommended club name
 */
function recommendClub(distanceToHole, surface = 'green') {
    const distanceYards = toYards(distanceToHole);
    const club = CLUBS_BY_REACH.find(name => (name !== 'putter' || surface === 'green') && getClubReach(name) >= distanceYards);
    return club || 'driver';
}

/**
 * Calculates the recommended power percentage for a shot
 * Interpolates the measured travel table; beyond the club's reach it suggests full power.
 * @param {string} clubName - The name of the current club
 * @param {number} distanceToHole - Distance to hole in game units
 * @returns {number} Recommended power percentage (0-100)
 */
function calculateRecommendedPower(clubName, distanceToHole) {
    const samples = CLUB_TRAVEL_YARDS[clubName];
    if (!samples) return 100;

    const distanceYards = toYards(distanceToHole);
    if (distanceYards <= samples[0]) return 0;

    for (let i = 1; i < samples.length; i++) {
        if (distanceYards <= samples[i]) {
            const t = (distanceYards - samples[i - 1]) / (samples[i] - samples[i - 1]);
            return Math.round((i - 1 + t) * TRAVEL_POWER_STEP * 100);
        }
    }
    return 100;
}

/**
 * Measured neutral travel at 100% power
 * @param {string} clubName - The name of the club
 * @returns {number} Yards the club travels at full power on flat ground, or 0 if unknown
 */
function getClubReach(clubName) {
    const samples = CLUB_TRAVEL_YARDS[clubName];
    return samples ? samples[samples.length - 1] : 0;
}

function toYards(distanceInUnits) {
    return Number.isFinite(distanceInUnits) ? Math.max(0, distanceInUnits / YARDS_TO_UNITS) : 0;
}

/**
 * Get all available clubs
 * @returns {Object} All clubs
 */
function getAllClubs() {
    return CLUBS;
}

export { 
    getClub, 
    recommendClub, 
    calculateRecommendedPower,
    getClubReach,
    getAllClubs
};
