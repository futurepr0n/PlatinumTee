// swingPaths.js - The nine ball paths: back swing A, B or C, then forward swing 1, 2 or 3
const STRAIGHT_ZONE_DEGREES = 18;
const FULL_LEAN_DEGREES = 42;

const BACK_ZONES = ['A', 'B', 'C']; // Left, straight, right
const FORWARD_ZONES = ['1', '2', '3'];

const PATH_NAMES = {
    A1: 'Starts left, big curve right',
    A2: 'Curves right',
    A3: 'Straight right',
    B1: 'Starts left, curves back',
    B2: 'Straight',
    B3: 'Starts right, curves back',
    C1: 'Straight left',
    C2: 'Curves left',
    C3: 'Starts right, big curve left'
};

/**
 * How far a swing leans: 0 anywhere in the straight zone, then 0.5 to 1 either side (left is negative)
 */
function leanOf(sideways, lengthways) {
    const degrees = Math.atan2(sideways, Math.max(lengthways, 1)) * 180 / Math.PI;
    const beyond = Math.abs(degrees) - STRAIGHT_ZONE_DEGREES;
    if (beyond <= 0) return 0;
    return Math.sign(degrees) * (0.5 + 0.5 * Math.min(1, beyond / (FULL_LEAN_DEGREES - STRAIGHT_ZONE_DEGREES)));
}

const zoneOf = (zones, lean) => zones[Math.sign(lean) + 1];

/**
 * The ball starts where the forward swing points and curves away from the combined lean,
 * so opposite leans (A3, C1) cancel into a straight push
 */
function curveOf(backLean, forwardLean) {
    return -(backLean + forwardLean) / 2 || 0;
}

/** All nine, in chart order, each at full lean */
const SWING_PATHS = BACK_ZONES.flatMap((back, b) => FORWARD_ZONES.map((forward, f) => ({
    id: back + forward,
    name: PATH_NAMES[back + forward],
    start: f - 1,
    curve: curveOf(b - 1, f - 1)
})));

export { BACK_ZONES, FORWARD_ZONES, PATH_NAMES, SWING_PATHS, curveOf, leanOf, zoneOf };
