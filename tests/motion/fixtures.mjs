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

// Synthetic full swing built from position segments. Each segment moves the swing
// angle from its start to `to` degrees over `ms` with a half-cosine ease, so the
// rate is continuous and zero at every segment boundary. Rates are analytic.
export function path(segments, { hz = 60, axis = 'x', extra = {} } = {}) {
    const plan = [];
    let at = 0, angle = 0;
    for (const { to = angle, ms } of segments) {
        plan.push({ from: angle, to, start: at, ms });
        at += ms;
        angle = to;
    }
    const samples = [];
    for (let i = 0; i * 1000 / hz <= at; i++) {
        const t = i * 1000 / hz;
        const seg = plan.find(s => t < s.start + s.ms) || plan[plan.length - 1];
        const u = Math.min(1, (t - seg.start) / seg.ms);
        const rate = (seg.to - seg.from) * Math.PI / (2 * seg.ms / 1000) * Math.sin(Math.PI * u);
        samples.push({ t, x: 0, y: 0, z: 0, ...extra, [axis]: rate });
    }
    return samples;
}

// Still at address, back to `amplitude`, then through the ball to a follow-through.
// Impact (zero crossing) is at stillMs + backMs + downMs / 2, at speed amplitude * pi / downMs.
export function swing({ amplitude, backMs, downMs, hz = 60, axis = 'x', stillMs = 200, holdMs = 300, extra } = {}) {
    return path([
        { ms: stillMs },
        { to: amplitude, ms: backMs },
        { to: -amplitude, ms: downMs },
        { ms: holdMs }
    ], { hz, axis, extra });
}

export function shake({ amplitude = 25, frequency = 5, ms = 1000, hz = 60, axis = 'x' } = {}) {
    const w = 2 * Math.PI * frequency;
    return Array.from({ length: Math.round(hz * ms / 1000) + 1 }, (_, i) => {
        const t = i / hz;
        return { t: t * 1000, x: 0, y: 0, z: 0, [axis]: amplitude * w * Math.cos(w * t) };
    });
}
