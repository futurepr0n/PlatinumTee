// flag.js - The pin's flag: it hangs in still air, lifts and ripples as the wind grows, and points downwind
import * as THREE from 'three';

const LONG = 1.6, TALL = 0.95; // units
const COLUMNS = 14, ROWS = 5;
const FLYING_MPH = 17; // By this speed the cloth streams straight out
const HANGING = 1.38; // radians below level in still air

const smooth = (value, low, high) => {
    const t = Math.min(1, Math.max(0, (value - low) / (high - low)));
    return t * t * (3 - 2 * t);
};

/**
 * Where one spot of the cloth is, before it turns downwind
 * @param {number} u - 0 at the pole to 1 at the free edge
 * @param {number} v - 0 at the top to 1 at the bottom
 * @param {number} speed - Wind in mph
 * @param {number} time - Seconds
 * @returns {Object} {x: out from the pole, y: up from the top corner, z: sideways}
 */
export function clothAt(u, v, speed, time) {
    const lift = smooth(speed, 0, FLYING_MPH);
    const breath = Math.sin(time * 0.9) * 0.5 + Math.sin(time * 2.3 + 1) * 0.3; // Gusts lift and drop it
    const droop = Math.max(0.04, HANGING * (1 - lift) - breath * 0.16 * smooth(speed, 1, 8));
    const beat = time * (1.6 + speed * 0.62);
    const ripple = (0.05 + 0.13 * smooth(speed, 1, 12) * (1 - 0.35 * lift)) * u;
    const wave = Math.sin(u * (4.2 + lift * 2.4) - beat + v * 0.7) + 0.35 * Math.sin(u * 9.5 - beat * 1.7 + v * 1.9);
    const fold = (1 - lift) * 0.16 * Math.sin(u * 7 + v * 2.2) * u; // Slack cloth gathers
    const out = u * LONG;
    return {
        x: out * Math.cos(droop) + v * TALL * 0.12 * (1 - lift) * u,
        y: -out * Math.sin(droop) - v * TALL * (1 - 0.18 * u * (1 - lift)) + ripple * 0.35 * Math.cos(u * 5 - beat),
        z: wave * ripple + fold
    };
}

/**
 * @param {Object} options - {time: {value: seconds}, wind: {value: Vector2 in mph, blowing toward x, z}}
 * @returns {Mesh} Place it at the top of the pole
 */
export function createFlag({ time, wind }) {
    const cloth = new THREE.PlaneGeometry(LONG, TALL, COLUMNS, ROWS);
    const spots = cloth.attributes.position, uvs = cloth.attributes.uv;
    spots.setUsage(THREE.DynamicDrawUsage);
    const flag = new THREE.Mesh(cloth, new THREE.MeshStandardMaterial({ color: 0xe5342b, side: THREE.DoubleSide, emissive: 0x5a0f0b, roughness: 0.8 }));
    flag.frustumCulled = false;
    let heading = null;
    flag.update = () => {
        const { x, y: z } = wind.value, speed = Math.hypot(x, z);
        const seconds = time.value;
        for (let i = 0; i < spots.count; i++) {
            const at = clothAt(uvs.getX(i), 1 - uvs.getY(i), speed, seconds);
            spots.setXYZ(i, at.x, at.y, at.z);
        }
        spots.needsUpdate = true;
        cloth.computeVertexNormals();
        if (speed > 0.2 || heading === null) heading = speed > 0.2 ? Math.atan2(-z, x) : 0;
        flag.rotation.y = heading + Math.sin(seconds * 0.7) * 0.09 + Math.sin(seconds * 1.9) * 0.04;
    };
    flag.update();
    return flag;
}
