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
    driver: [7.17, 13, 19.9, 27.02, 36.12, 45.95, 56.16, 67.35, 78.28, 90.02, 103.21, 116.2, 129.51, 143.06, 155.92, 170.36, 184.76, 199.31, 213.5, 228.05, 242.88],
    wood3: [6.21, 10.68, 16.36, 22.34, 29.59, 37.12, 44.84, 54.08, 63.79, 72.81, 84.25, 94.27, 105.9, 116.74, 128.23, 140.08, 151.91, 164.12, 176.06, 188.98, 202.22],
    hybrid: [5.21, 8.56, 12.92, 17.73, 23.03, 29.36, 35.52, 43.1, 50.55, 59.03, 67.55, 76.56, 84.35, 94.38, 104.43, 113.02, 123.83, 133.71, 144.15, 154.08, 165.66],
    iron5: [4.45, 7.35, 10.58, 14.62, 19.53, 23.86, 29.73, 35.84, 41.68, 47.99, 55.59, 61.95, 70.06, 77.72, 85.29, 93.97, 101.73, 110.34, 118.72, 127.94, 136.64],
    iron7: [3.71, 5.96, 8.96, 11.84, 15.66, 19.53, 23.89, 28.49, 33.85, 39, 44.6, 50.29, 56.46, 62.61, 69.11, 75.67, 82.69, 89.61, 96.14, 103.75, 111.12],
    iron9: [3.03, 4.89, 7.18, 9.71, 12.19, 15.31, 18.5, 22.26, 26.13, 30.54, 34.95, 38.9, 43.83, 48.83, 53.68, 59.03, 64.31, 69.98, 75, 81.68, 87.13],
    pitchingWedge: [2.38, 3.64, 5.33, 7.03, 9.25, 11.46, 13.94, 16.88, 19.47, 22.45, 25.87, 29.19, 32.38, 36.01, 40.47, 44.09, 47.78, 52.23, 56.14, 61.27, 65.38],
    sandWedge: [1.77, 2.68, 3.73, 5.02, 6.48, 8, 9.73, 11.68, 13.54, 15.78, 18.07, 20.2, 22.44, 25.06, 27.55, 30.53, 33.4, 36.44, 39.28, 42.2, 45.45],
    putter: [0.34, 0.72, 1.36, 2.13, 3.02, 4.01, 5.07, 6.21, 7.42, 8.69, 10.02, 11.39, 12.82, 14.3, 15.83, 17.41, 19.02, 20.67, 22.36, 24.1, 25.87]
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
