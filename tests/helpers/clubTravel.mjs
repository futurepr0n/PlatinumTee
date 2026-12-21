// clubTravel.mjs - Measures neutral club travel with the real BallPhysics.
// Regenerate the CLUB_TRAVEL_YARDS table in js/clubs.js with:
//   node tests/helpers/clubTravel.mjs

import { pathToFileURL } from 'node:url';

import { getAllClubs } from '../../js/clubs.js';
import { BallPhysics, YARDS_TO_UNITS } from '../../js/physics.js';
import { backspinForClub } from '../../js/shotShape.js';

const MAX_FRAMES = 5000;
const POWER_STEPS = 20; // 5% intervals from 0% to 100%

// Flat ground, no wind, neutral shape. The hole sits 50 yards to the side by default,
// which keeps the putter distance assist inactive and the cup out of the ball's path.
function travelYards(club, power, holePosition = { x: 50 * YARDS_TO_UNITS, y: 0, z: 0 }) {
    const ball = { position: { x: 0, y: 0.1, z: 0 }, rotation: { x: 0, y: 0, z: 0 } };
    const shot = new BallPhysics(
        { ...ball.position },
        0,
        power,
        club,
        { direction: 0, speed: 0 },
        holePosition,
        { side: 0, back: backspinForClub(club, 0) }
    );

    for (let i = 0; i < MAX_FRAMES; i++) {
        if (!shot.update(ball, null)) {
            return { yards: -ball.position.z / YARDS_TO_UNITS, inHole: shot.inHole };
        }
    }
    throw new Error(`${club.name} at ${power} did not settle`);
}

function buildTravelTable() {
    const table = {};
    for (const club of Object.values(getAllClubs())) {
        table[club.name] = [];
        for (let step = 0; step <= POWER_STEPS; step++) {
            const { yards } = travelYards(club, step / POWER_STEPS);
            table[club.name].push(Math.round(yards * 100) / 100);
        }
    }
    return table;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
    const table = buildTravelTable();
    for (const [name, row] of Object.entries(table)) {
        console.log(`    ${name}: [${row.join(', ')}],`);
    }
}

export { travelYards, buildTravelTable, POWER_STEPS };
