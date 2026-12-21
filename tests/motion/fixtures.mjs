// Shared synthetic swing fixtures for the motion tests.
// `arc` is the pendulum stroke from putt's test/motion.js: one rate axis follows
// amplitude * w * cos(w t), so the angle peaks at `amplitude` degrees at 300 ms
// and crosses back through zero at 600 ms.

export function arc(amplitude = 20, hz = 60, axis = 'x') {
    return Array.from({ length: Math.round(hz * 0.9) + 1 }, (_, i) => {
        const t = i / hz, w = 2 * Math.PI / 1.2;
        return { t: t * 1000, x: 0, y: 0, z: 0, [axis]: amplitude * w * Math.cos(w * t) };
    });
}
