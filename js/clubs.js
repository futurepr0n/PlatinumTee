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
    driver: [8.98, 15.12, 22.32, 29.45, 38.76, 47.75, 57.85, 69.62, 79.56, 90.41, 103.95, 117.02, 129.73, 142.94, 156.59, 170.99, 185.06, 200.45, 212.93, 228.14, 243.22],
    wood3: [7.44, 12.15, 18.04, 24.82, 31.18, 39.47, 47.34, 55.74, 65.48, 74.91, 85.63, 95.33, 105.41, 116.91, 127.99, 140.77, 152, 164.73, 176.3, 188.94, 202.84],
    hybrid: [6.3, 9.94, 14.67, 19.93, 25.65, 32.32, 38.22, 45.71, 53.29, 60.85, 69.59, 78.27, 86.39, 95.87, 105.59, 114.88, 125.75, 134.57, 145.51, 155.75, 166.37],
    iron5: [5.12, 8.31, 11.9, 16.44, 21.23, 26.16, 31.99, 38.09, 43.35, 49.99, 56.89, 64.17, 71.85, 79.71, 86.59, 95.12, 103.23, 111.22, 120.37, 129.08, 137.62],
    iron7: [4.23, 6.71, 9.92, 13.24, 16.94, 21.12, 25.51, 30.55, 35.73, 41.04, 46.78, 52.6, 58.16, 64.39, 70.56, 77.58, 84.41, 91.65, 97.63, 105.39, 111.96],
    iron9: [3.39, 5.38, 7.73, 10.32, 13.14, 16.36, 19.98, 23.76, 27.46, 31.85, 36.32, 40.44, 45.47, 50.53, 55.02, 60.95, 65.86, 70.95, 76.67, 82.86, 87.89],
    pitchingWedge: [2.61, 3.95, 5.79, 7.59, 9.98, 12.15, 14.59, 17.46, 20.38, 23.36, 26.9, 30.03, 33.46, 37.15, 41.19, 44.83, 48.58, 52.98, 56.95, 61.61, 65.84],
    sandWedge: [1.87, 2.88, 4.05, 5.39, 6.9, 8.59, 10.19, 12.16, 14.17, 16.4, 18.54, 20.91, 23.23, 25.67, 28.34, 31.22, 33.81, 36.88, 39.44, 42.54, 45.85],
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

/** Yards the club travels on flat ground at a power from 0 to 1 */
function getClubTravel(clubName, power) {
    const samples = CLUB_TRAVEL_YARDS[clubName];
    if (!samples) return 0;
    const at = Math.max(0, Math.min(1, power)) / TRAVEL_POWER_STEP, low = Math.min(samples.length - 2, Math.floor(at));
    return samples[low] + (samples[low + 1] - samples[low]) * (at - low);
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
    getClubTravel,
    getAllClubs
};
