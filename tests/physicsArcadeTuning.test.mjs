import test from 'node:test';
import assert from 'node:assert/strict';

import { HOLE_RADIUS_VISUAL } from '../js/course.js';
import { BallPhysics, HOLE_RADIUS, YARDS_TO_UNITS } from '../js/physics.js';
import { calculateRecommendedPower, getClub, getClubReach, recommendClub } from '../js/clubs.js';
import { buildTravelTable, travelYards } from './helpers/clubTravel.mjs';

function makeBall() {
    return {
        position: { x: 0, y: 0.2, z: 0 },
        rotation: { x: 0, y: 0, z: 0 }
    };
}

test('putter power remains player-controlled across the expanded green', () => {
    const softPutt = new BallPhysics(
        { x: 0, y: 0.2, z: 0 },
        0,
        0.2,
        getClub('putter'),
        { direction: 0, speed: 0 },
        { x: 0, y: 0, z: -30 * YARDS_TO_UNITS }
    );

    const firmPutt = new BallPhysics(
        { x: 0, y: 0.2, z: 0 },
        0,
        0.8,
        getClub('putter'),
        { direction: 0, speed: 0 },
        { x: 0, y: 0, z: -30 * YARDS_TO_UNITS }
    );

    assert.ok(Math.abs(softPutt.velocity.z) < Math.abs(firmPutt.velocity.z) * 0.4);
    assert.ok(Math.abs(softPutt.velocity.z) < 0.09);
});

test('a full putt crosses a big green, and the putter is only suggested on the green', () => {
    const { yards } = travelYards(getClub('putter'), 1);
    assert.ok(yards > 24 && yards < 30, `${yards}`);
    assert.equal(recommendClub(20 * YARDS_TO_UNITS), 'putter');
    assert.equal(recommendClub(20 * YARDS_TO_UNITS, 'rough'), 'sandWedge');
    assert.equal(recommendClub(30 * YARDS_TO_UNITS), 'sandWedge');
});

test('committed travel table matches the current physics', () => {
    const measured = buildTravelTable();
    for (const [name, row] of Object.entries(measured)) {
        assert.ok(Math.abs(getClubReach(name) - row[row.length - 1]) < 0.01, name);
        for (let step = 0; step < row.length; step++) {
            const power = calculateRecommendedPower(name, row[step] * YARDS_TO_UNITS);
            assert.ok(Math.abs(power - step * 5) <= 1, `${name} ${row[step]} yd -> ${power}%`);
        }
    }
});

test('recommended club and power finish near every target', () => {
    for (const target of [3, 7, 8, 30, 46, 100, 150, 250]) {
        const clubName = recommendClub(target * YARDS_TO_UNITS);
        const power = calculateRecommendedPower(clubName, target * YARDS_TO_UNITS) / 100;
        const reachable = Math.min(target, getClubReach(clubName));
        const { yards } = travelYards(getClub(clubName), power);
        const tolerance = Math.max(1, reachable * 0.05);
        assert.ok(Math.abs(yards - reachable) <= tolerance,
            `${target} yd: ${clubName} at ${power} travelled ${yards.toFixed(2)} yd`);
    }
});

test('above driver range the recommendation is a full drive', () => {
    assert.equal(recommendClub(400 * YARDS_TO_UNITS), 'driver');
    assert.equal(calculateRecommendedPower('driver', 400 * YARDS_TO_UNITS), 100);
});

test('recommended power on short putts captures the cup', () => {
    for (const target of [1, 2, 3, 5, 7]) {
        const power = calculateRecommendedPower('putter', target * YARDS_TO_UNITS) / 100;
        const { inHole } = travelYards(getClub('putter'), power, { x: 0, y: 0, z: -target * YARDS_TO_UNITS });
        assert.equal(inHole, true, `${target} yd putt at ${power}`);
    }
});

test('invalid distances fall back to the shortest club and no power', () => {
    assert.equal(recommendClub(Number.NaN), 'putter');
    assert.equal(calculateRecommendedPower('putter', -5), 0);
    assert.equal(calculateRecommendedPower('unknown', 10), 100);
});

test('arcade putts roll for several frames instead of stopping abruptly', () => {
    const ball = makeBall();
    const putt = new BallPhysics(
        { x: 0, y: 0.2, z: 0 },
        0,
        0.55,
        getClub('putter'),
        { direction: 0, speed: 0 },
        { x: 0, y: 0, z: -14 * YARDS_TO_UNITS }
    );

    let frames = 0;
    while (frames < 20 && putt.update(ball, null)) {
        frames++;
    }

    assert.equal(putt.isInFlight, true);
    assert.ok(frames >= 20);
});

test('full driver launches with arcade hang-time power', () => {
    const drive = new BallPhysics(
        { x: 0, y: 0.2, z: 0 },
        0,
        1,
        getClub('driver'),
        { direction: 0, speed: 0 },
        { x: 0, y: 0, z: -200 * YARDS_TO_UNITS }
    );

    assert.ok(Math.abs(drive.velocity.z) > 0.9);
    assert.ok(drive.velocity.y > 0.9);
});

test('arcade cup uses a larger matching visual and capture radius', () => {
    assert.equal(HOLE_RADIUS, 0.1875);
    assert.equal(HOLE_RADIUS_VISUAL, HOLE_RADIUS);
});

test('slow putt catches at the enlarged cup edge', () => {
    const ball = makeBall();
    ball.position.x = HOLE_RADIUS * 0.98;
    ball.position.z = 0;
    ball.position.y = 0.08;

    const putt = new BallPhysics(
        { x: ball.position.x, y: ball.position.y, z: ball.position.z },
        0,
        0.05,
        getClub('putter'),
        { direction: 0, speed: 0 },
        { x: 0, y: 0, z: 0 }
    );
    putt.velocity = { x: 0, y: 0, z: 0.01 };

    assert.equal(putt.update(ball, null), true);
    assert.equal(putt.inHole, true);
});
