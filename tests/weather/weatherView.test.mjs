import test from 'node:test';
import assert from 'node:assert/strict';
import { clothAt } from '../../js/courses/flag.js';
import { windEffect, compassName } from '../../js/ui/WindDial.js';
import { weatherLight } from '../../js/looks/weatherLight.js';
import { SKIES } from '../../js/weather/conditions.js';
import { validateHole } from '../../js/net/watchMessages.js';
import { BallPhysics } from '../../js/physics.js';
import { getClub } from '../../js/clubs.js';

const average = (speed, key) => Array.from({ length: 200 }, (_, i) => clothAt(1, 0, speed, i * 0.11)[key]).reduce((a, b) => a + b) / 200;

test('the flag hangs in still air and streams out in a strong wind', () => {
    assert.ok(average(0, 'x') < 0.6 && average(0, 'y') < -1.3);
    assert.ok(average(20, 'x') > 1.5 && average(20, 'y') > -0.3);
    assert.ok(average(8, 'x') > average(3, 'x'));
    for (const speed of [0, 8, 30]) assert.equal(clothAt(0, 0.5, speed, 3).x, 0, 'the cloth stays on the pole');
});

test('the dial names the wind as the player meets it', () => {
    assert.equal(windEffect(0).text, 'Helping');
    assert.equal(windEffect(180).text, 'Into you');
    assert.equal(windEffect(90).text, 'To the right');
    assert.equal(windEffect(-90).text, 'To the left');
    assert.equal(windEffect(225).text, 'Into you, to the left');
    assert.equal(compassName(0, 90), 'W');
    assert.equal(compassName(180, 0), 'N');
});

test('light fades with cloud, fog and nightfall, but a course is never black', () => {
    const usual = { horizon: 0xd3e4ef, zenith: 0x3f7fc4, ground: 0x4d7238 };
    const light = (sky, elevation) => weatherLight({ azimuth: 40, elevation, ...SKIES[sky] }, usual);
    assert.ok(light('overcast', 40).direct < light('cloudy', 40).direct);
    assert.ok(light('fog', 40).haze < light('rain', 40).haze && light('rain', 40).haze < light('clear', 40).haze);
    const night = light('clear', -40);
    assert.ok(night.sun.y > 0.4 && night.direct > 0.1 && night.stars > 0.9);
    assert.equal(light('clear', 40).stars, 0);
    assert.ok(light('clear', 1).sun.y > 0.08, 'a setting sun still lights the ground');
});

test('watchers accept the weather with a hole and refuse nonsense', () => {
    const point = { x: 0, y: 0, z: 0 };
    const hole = { seed: 1, hole: 1, par: 4, yards: 400, tee: point, holePosition: point, balls: [] };
    const sky = { azimuth: 359.9, elevation: -20, ...SKIES.rain }, wind = { direction: 90, speed: 12 };
    assert.deepEqual(validateHole({ ...hole, sky: { ...sky, extra: 1 }, wind: { ...wind, gust: 20 } }).sky, sky);
    assert.equal(validateHole(hole).sky, null);
    assert.equal(validateHole({ ...hole, sky: { ...sky, rain: 9 } }), null);
    assert.equal(validateHole({ ...hole, wind: { direction: 'up', speed: 3 } }), null);
});

function carryAndTotal(club, wind, wetness = 0) {
    const ball = { position: { x: 0, y: 0.1, z: 0 } };
    const physics = new BallPhysics({ x: 0, y: 0.1, z: 0 }, 0, 1, getClub(club), wind);
    let carry = null;
    for (let i = 0; physics.isInFlight && i < 6000; i++) {
        physics.update(ball, { getHeightAt: () => 0, getSurfaceAt: () => 'fairway', wetness });
        if (physics.hasLanded) carry ??= -ball.position.z * 2;
    }
    return { carry, total: -ball.position.z * 2 };
}

test('a headwind costs more than a tailwind gives, for every full shot', () => {
    for (const club of ['driver', 'iron7', 'sandWedge']) {
        const calm = carryAndTotal(club, { direction: 0, speed: 0 }).carry;
        const lost = calm - carryAndTotal(club, { direction: 180, speed: 15 }).carry, gained = carryAndTotal(club, { direction: 0, speed: 15 }).carry - calm;
        assert.ok(gained > 0 && lost > gained * 1.2, `${club} lost ${lost}, gained ${gained}`);
    }
});

test('wet ground takes run off a drive but not carry', () => {
    const dry = carryAndTotal('driver', { direction: 0, speed: 0 }), wet = carryAndTotal('driver', { direction: 0, speed: 0 }, 1);
    assert.equal(wet.carry, dry.carry);
    assert.ok(wet.total < dry.total - 8, `${wet.total} against ${dry.total}`);
});
