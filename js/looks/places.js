// places.js - Evening light and natural colours for each kind of course
import * as THREE from 'three';
import { skyOf } from '../courses/themes.js';
import { sunAt, weatherLight } from './weatherLight.js';

const USUAL = { azimuth: -42, elevation: 24, clouds: 0.5, sunColour: 0xffdfba };
// azimuth: degrees right of the line from tee to green, so the sun stands ahead and to one side
const PLACES = {
    monterey: { azimuth: 34, elevation: 17, clouds: 0.46, sunColour: 0xffd9ae },
    cypress: { azimuth: -40, elevation: 20, clouds: 0.5 },
    links: { azimuth: -36, elevation: 16, clouds: 0.55, sunColour: 0xffd8aa },
    florida: { azimuth: -48, elevation: 32, clouds: 0.52, sunColour: 0xffeacb },
    tropical: { azimuth: 44, elevation: 30, clouds: 0.42, sunColour: 0xffe8c8 },
    georgia: { azimuth: -46, elevation: 28, clouds: 0.42, sunColour: 0xffe8ca },
    lakeshore: { azimuth: 38, elevation: 19, clouds: 0.5 },
    capeBreton: { azimuth: 38, elevation: 18, clouds: 0.6 },
    mountain: { azimuth: -44, elevation: 26, clouds: 0.45, sunColour: 0xffe8cc },
    georgianBay: { azimuth: 40, elevation: 22, clouds: 0.48 },
    muskoka: { azimuth: -42, elevation: 27, clouds: 0.5, sunColour: 0xffe6c8 },
    oldLinks: { azimuth: -40, elevation: 18, clouds: 0.62 },
    irishLinks: { azimuth: 40, elevation: 20, clouds: 0.62 },
    capeLinks: { azimuth: 42, elevation: 24, clouds: 0.36, sunColour: 0xffe2bd },
    capeParkland: { azimuth: -44, elevation: 27, clouds: 0.38, sunColour: 0xffe8cb },
    winelands: { azimuth: -38, elevation: 22, clouds: 0.42, sunColour: 0xffdfb6 },
    riverValley: { azimuth: -40, elevation: 25, clouds: 0.5, sunColour: 0xffe4c4 }
};

/** Deepens the zenith, which the original keeps pale */
function richer(value) {
    const hsl = {}, colour = new THREE.Color(value);
    colour.getHSL(hsl);
    return colour.setHSL(hsl.h, Math.min(1, hsl.s * 1.25), hsl.l * 0.82);
}

/** @param {Object} [sky] - Weather and sun from conditionsOnHole; the course's own evening light without it */
export function placeOf(theme, name, sky = null) {
    const place = { ...USUAL, ...PLACES[name] };
    const { horizon, zenith } = skyOf(theme);
    const usual = {
        horizon: new THREE.Color(horizon).multiplyScalar(0.8),
        zenith: richer(zenith).multiplyScalar(0.8),
        ground: new THREE.Color(theme.far).multiplyScalar(0.7)
    };
    const sunColour = new THREE.Color(place.sunColour);
    const light = sky ? weatherLight(sky, usual) : {
        ...usual,
        sun: sunAt(place.azimuth, place.elevation),
        sunColour,
        lightColour: sunColour,
        direct: 1,
        clouds: place.clouds,
        haze: 1500,
        murk: 0,
        exposure: 1,
        stars: 0,
        disc: 1
    };
    return {
        ...light,
        drift: Math.max(0, Object.keys(PLACES).indexOf(name)) * 7.3 // Each course has its own clouds
    };
}

const TURF = ['rough', 'roughDry', 'fairway', 'fairwayLight', 'green', 'far'];

/** Real turf is duller and more olive than a paint-box green */
export function naturalTheme(theme) {
    const hsl = {}, colour = new THREE.Color();
    const natural = { ...theme };
    for (const key of TURF) {
        colour.set(theme[key]).getHSL(hsl);
        const green = THREE.MathUtils.smoothstep(hsl.h, 0.14, 0.28);
        colour.setHSL(hsl.h - 0.022 * green, hsl.s * (0.92 - 0.12 * green), hsl.l * 0.9);
        natural[key] = colour.getHex();
    }
    return natural;
}
