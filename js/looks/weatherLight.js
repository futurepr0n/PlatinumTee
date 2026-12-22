// weatherLight.js - Light, sky colours and haze for a time of day and weather, used by both looks
import * as THREE from 'three';

const METRES_PER_UNIT = 1.8288;
const CLEAR_HAZE = 1500; // units; how far the enhanced haze reaches on an ordinary day
const LOWEST_LIGHT = 5; // degrees; lower light would leave the whole course in shadow
const NIGHTFALL = -5; // degrees below the horizon where the moon takes over
const MOON = Object.freeze({ azimuth: -38, elevation: 34 });

const HIGH_SUN = 0xfff2df, LOW_SUN = 0xff9d55, MOONLIGHT = 0x9fbcf0;
const DUSK_HORIZON = 0xf3ad78, NIGHT_HORIZON = 0x22345a, NIGHT_ZENITH = 0x080f24;
const GREY_HORIZON = 0xb9c1c7, GREY_ZENITH = 0x8f9aa4, FOG = 0xc3cacd;

const { smoothstep, lerp } = THREE.MathUtils;

/** Direction toward the sun; the tee looks along -z */
export function sunAt(azimuth, elevation) {
    const [turn, tilt] = [azimuth, elevation].map(THREE.MathUtils.degToRad);
    return new THREE.Vector3(Math.sin(turn) * Math.cos(tilt), Math.sin(tilt), -Math.cos(turn) * Math.cos(tilt));
}

/**
 * @param {Object} sky - {azimuth, elevation, cloud, rain, snow, visibility} from conditionsOnHole
 * @param {Object} usual - {horizon, zenith, ground} colours of this course on a fine day
 * @returns {Object} sun: direction of the light, sun or moon; direct: 0 to 1, how much of it gets through;
 *   haze: distance in units; murk: 0 to 1, how far weather hides the hills
 */
export function weatherLight({ azimuth, elevation, cloud, rain, snow, visibility }, usual) {
    const isNight = elevation < NIGHTFALL;
    const day = smoothstep(elevation, -9, 7);
    const low = (1 - smoothstep(elevation, 2, 30)) * day;
    const grey = smoothstep(cloud, 0.55, 1);
    const fog = 1 - smoothstep(visibility, 500, 5000);
    const falling = Math.max(rain, snow);
    const level = lerp(0.13, 1, day) * (1 - 0.14 * rain * day);

    const tone = value => new THREE.Color(value);
    const mixed = (from, dusk, night, overcast) => tone(from).lerp(tone(dusk), low * 0.6)
        .lerp(tone(night), 1 - day)
        .lerp(tone(overcast).multiplyScalar(level), grey * 0.92)
        .lerp(tone(FOG).multiplyScalar(level * 0.95), fog);
    const horizon = mixed(usual.horizon, DUSK_HORIZON, NIGHT_HORIZON, GREY_HORIZON);
    const zenith = mixed(usual.zenith, 0x6d7fa8, NIGHT_ZENITH, GREY_ZENITH);

    const direct = lerp(1, 0.12, grey) * (1 - 0.75 * fog) * (1 - 0.4 * falling) * (isNight ? 0.17 : lerp(0.2, 1, smoothstep(elevation, -4, 9)));
    const lightColour = tone(HIGH_SUN).lerp(tone(LOW_SUN), low ** 1.4);
    if (isNight) lightColour.set(MOONLIGHT);
    lightColour.lerp(tone(0xe6ebf0), grey * 0.7);

    return {
        sun: isNight ? sunAt(MOON.azimuth, MOON.elevation) : sunAt(azimuth, Math.max(LOWEST_LIGHT, elevation)),
        lightColour,
        sunColour: lightColour.clone().multiplyScalar(direct),
        direct,
        horizon,
        zenith,
        ground: tone(usual.ground).multiplyScalar(level),
        clouds: lerp(lerp(0.12, 1.5, cloud), 0, fog),
        haze: Math.min(CLEAR_HAZE, visibility / METRES_PER_UNIT / 3),
        murk: Math.max(1 - smoothstep(visibility, 1500, 12000), 0.6 * falling),
        exposure: lerp(2.5, 1, day) * lerp(1, 1.12, grey * day),
        ambient: lerp(0.42, 1, day) * lerp(1, 0.92, grey),
        stars: (1 - day) * (1 - smoothstep(cloud, 0.2, 0.9)) * (1 - fog),
        disc: (1 - grey) * (1 - fog)
    };
}

/** Soaked ground is darker; falling snow dusts it */
export function weatheredTheme(theme, sky) {
    if (!sky || !(sky.rain > 0 || sky.snow > 0)) return theme;
    const changed = { ...theme }, white = new THREE.Color(0xeef3f7);
    const dust = { rough: 0.34, roughDry: 0.4, far: 0.36, forestFloor: 0.24, rock: 0.4, fairway: 0.2, fairwayLight: 0.24, sand: 0.3, green: 0.08 };
    for (const [key, share] of Object.entries(dust)) {
        if (theme[key] === undefined) continue;
        changed[key] = new THREE.Color(theme[key]).multiplyScalar(1 - 0.16 * sky.rain).lerp(white, share * Math.min(1, sky.snow * 1.3)).getHex();
    }
    return changed;
}

export const STARS = `
float starlight(vec3 d) {
    vec3 p = d * 150.0, cell = floor(p);
    float chance = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
    return step(0.9962, chance) * (1.0 - smoothstep(0.08, 0.38, length(fract(p) - 0.5))) * smoothstep(0.02, 0.3, d.y) * (0.35 + 0.65 * fract(chance * 9999.0));
}
`;
