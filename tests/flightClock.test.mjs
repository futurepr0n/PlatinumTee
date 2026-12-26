import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BallEffects } from '../js/effects/BallEffects.js';
import { FlightClock } from '../js/flightClock.js';

const run = (gaps) => {
    const clock = new FlightClock();
    let now = 1000;
    return [clock.steps(now), ...gaps.map(gap => clock.steps(now += gap))];
};
const total = steps => steps.reduce((sum, value) => sum + value, 0);

test('an ordinary screen takes exactly one step a frame, wobbles included', () => {
    const steps = run(Array.from({ length: 300 }, (_, i) => 16.67 + [0, 1.4, -1.4, 0.5][i % 4]));
    assert.ok(steps.every(value => value === 1));
});

test('a second of flight is a second at any frame rate', () => {
    for (const hz of [10, 24, 30, 50, 60, 90, 120, 144]) {
        const steps = total(run(Array.from({ length: hz * 4 }, () => 1000 / hz)));
        assert.ok(Math.abs(steps - 241) <= 1, `${hz} Hz took ${steps}`);
    }
});

test('a long pause is not made up in one leap, and waiting between shots is forgotten', () => {
    assert.equal(run([5000]).at(-1), 8);
    const clock = new FlightClock();
    clock.steps(0);
    clock.stop();
    assert.equal(clock.steps(60_000), 1);
});

test('the tracer looks the same from a slow TV to a fast monitor', () => {
    const drawn = [8, 30, 60, 120, 144].map((hz) => {
        const effects = new BallEffects(new THREE.Scene(), { heightAt: () => 0, waterLevelAt: () => null });
        const ball = new THREE.Mesh(), clock = new FlightClock(), eye = new THREE.Vector3(0, 5, 10);
        for (let frame = 0; frame < hz * 2; frame++) {
            for (let i = clock.steps(frame * 1000 / hz); i > 0; i--) { // As GameManager.animate does
                ball.position.add(new THREE.Vector3(0, 0.05, -1.2));
                effects.follow('ball', ball, eye);
            }
        }
        const { trail } = effects.balls.get('ball');
        return [trail.mesh.visible, trail.points.length];
    });
    assert.ok(drawn.every(([visible, length]) => visible && length === 44), JSON.stringify(drawn));
});
