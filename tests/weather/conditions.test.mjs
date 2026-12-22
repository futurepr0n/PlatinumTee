import test from 'node:test';
import assert from 'node:assert/strict';
import { sunPosition, momentOf, TIMES } from '../../js/weather/sun.js';
import { conditionsFrom, conditionsQuery, conditionsOnHole, readingFrom, skyName, describeReading, windOnHole, SKIES } from '../../js/weather/conditions.js';
import { RoundConditions } from '../../js/weather/RoundConditions.js';
import { WeatherDesk } from '../../server/weather.js';

const OAKVILLE = [43.453, -79.717], CAPE_TOWN = [-33.743, 18.447];
const answer = (current = {}) => ({
    utc_offset_seconds: -18000,
    current: { interval: 900, temperature_2m: 5.3, precipitation: 0, weather_code: 2, cloud_cover: 53, visibility: 27800, wind_speed_10m: 12.8, wind_direction_10m: 101, wind_gusts_10m: 17.9, ...current }
});
const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} is not within ${by} of ${b}`);

test('the sun stands where almanacs put it', () => {
    const toronto = sunPosition(Date.UTC(2026, 5, 21, 17, 19), 43.65, -79.38);
    near(toronto.elevation, 69.8, 0.2);
    near(toronto.azimuth, 180, 1.5);
    near(sunPosition(Date.UTC(2026, 11, 21, 10, 44), -33.92, 18.42).elevation, 79.5, 0.3); // Cape Town noon, midsummer
});

test('times of day come from the real sun, on both sides of the equator', () => {
    const now = Date.UTC(2026, 11, 22, 18);
    for (const at of [OAKVILLE, CAPE_TOWN, [52.883, -118.048]]) {
        const up = Object.fromEntries(TIMES.map(time => [time, sunPosition(momentOf(time, ...at, now), ...at)]));
        assert.ok(up.sunrise.elevation > 2 && up.sunrise.elevation < 8);
        assert.ok(up.sunrise.azimuth < 180 && up.sunset.azimuth > 180);
        assert.ok(up.morning.elevation > up.sunrise.elevation && up.midday.elevation > up.afternoon.elevation);
        assert.ok(up.night.elevation < -10);
    }
    near(sunPosition(momentOf('midday', ...OAKVILLE, now), ...OAKVILLE).azimuth, 180, 2);
    const noon = sunPosition(momentOf('midday', ...CAPE_TOWN, now), ...CAPE_TOWN).azimuth;
    assert.ok(noon < 15 || noon > 345, `northern sun, got ${noon}`);
});

test('a choice survives the trip through the address, and nonsense becomes classic', () => {
    for (const choice of [{ mode: 'live' }, { mode: 'custom', sky: 'rain', time: 'sunset', wind: 0, from: 'SW' }, { mode: 'custom', sky: 'fog', time: 'night', wind: 'varies', from: 'varies' }]) {
        const read = conditionsFrom(`?solo${conditionsQuery({ ...conditionsFrom(''), ...choice })}`);
        for (const [key, value] of Object.entries(choice)) assert.equal(read[key], value);
    }
    assert.equal(conditionsQuery(conditionsFrom('')), '');
    assert.deepEqual(conditionsFrom('?weather=hail&sky=x&wind=900&from=UP'), conditionsFrom(''));
});

test('wind keeps its compass direction as the holes turn', () => {
    const westerly = { from: 270, speed: 12.4, gust: 20 };
    assert.deepEqual(windOnHole(westerly, 90), { direction: 0, speed: 12, gust: 20 }); // Playing east: behind you
    assert.equal(windOnHole(westerly, 270).direction, 180); // Playing west: in your face
    assert.equal(windOnHole(westerly, 0).direction, 90); // Playing north: left to right
});

test('the sun is placed relative to the hole', () => {
    const now = Date.UTC(2026, 5, 21, 17, 19), reading = readingFrom(answer());
    const live = conditionsFrom('?weather=live');
    near(conditionsOnHole(live, { reading, at: OAKVILLE, bearing: 170, now }).sky.azimuth, 10, 3);
    near(conditionsOnHole(live, { reading, at: OAKVILLE, bearing: 90, now }).sky.azimuth, 90, 3);
});

test('classic rounds, and live rounds without a reading, keep the usual light and a rolled wind', () => {
    assert.deepEqual(conditionsOnHole(conditionsFrom('')), { sky: null, wind: null });
    assert.deepEqual(conditionsOnHole(conditionsFrom('?weather=live')), { sky: null, wind: null });
    const custom = conditionsOnHole(conditionsFrom('?weather=custom&sky=rain'));
    assert.equal(custom.sky.rain, SKIES.rain.rain);
    assert.equal(custom.wind, null);
});

test('weather reports become clear, rain, snow and fog', () => {
    assert.equal(skyName(readingFrom(answer())), 'Partly cloudy');
    assert.equal(skyName(readingFrom(answer({ weather_code: 0, cloud_cover: 3 }))), 'Clear');
    const rain = readingFrom(answer({ weather_code: 63, precipitation: 1, cloud_cover: 100 }));
    assert.ok(rain.rain > 0.6 && rain.snow === 0);
    const snow = readingFrom(answer({ weather_code: 73, precipitation: 0.4, temperature_2m: -3 }));
    assert.ok(snow.snow > 0.3 && snow.rain === 0);
    const fog = readingFrom(answer({ weather_code: 45, visibility: 40 }));
    assert.equal(skyName(fog), 'Fog');
    assert.equal(fog.visibility, 250, 'the player can always see where to aim');
    assert.equal(readingFrom(answer({ wind_speed_10m: null })), null);
    assert.equal(readingFrom({ error: true }), null);
    assert.match(describeReading(readingFrom(answer()), Date.UTC(2026, 11, 22, 18, 15)), /^Partly cloudy, 5 °C, 1:15\sPM there$/);
});

test('the weather desk asks once, keeps answers, and only knows listed courses', async () => {
    let asked = 0, clock = 0, works = true;
    const desk = new WeatherDesk(async () => new Map([['glen-abbey', OAKVILLE]]), {
        now: () => clock,
        fetch: async url => { asked++; assert.match(url, /latitude=43\.453&longitude=-79\.717/); return { ok: works, status: works ? 200 : 503, json: async () => answer() }; }
    });
    const [a, b] = await Promise.all([desk.read('glen-abbey'), desk.read('glen-abbey')]);
    assert.deepEqual(a, b);
    assert.equal(asked, 1);
    assert.equal(await desk.read('elsewhere'), null);
    clock = 11 * 60_000;
    works = false;
    assert.deepEqual(await desk.read('glen-abbey'), a, 'an older reading stands in while the service is down');
    await desk.read('glen-abbey');
    assert.equal(asked, 2, 'a failure is not retried at once');
    clock = 90 * 60_000;
    assert.equal(await desk.read('glen-abbey'), null);
});

test('a live round starts without its weather and says so', async () => {
    const round = new RoundConditions(conditionsFrom('?weather=live'), { id: 'glen-abbey', at: OAKVILLE }, { load: async () => { throw new Error('offline'); } });
    await round.refresh();
    assert.equal(round.failed, true);
    assert.deepEqual(round.onHole(20), { sky: null, wind: null });
    assert.equal(round.note, '');
    round.load = async () => readingFrom(answer());
    await round.refresh();
    assert.equal(round.failed, false);
    assert.ok(round.onHole(20).sky && round.note, 'the weather joins the round once it is back');
});
