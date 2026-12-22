// skyBake.js - Paints an evening sky with lit clouds once; it then lights the scene and is mirrored in water
import * as THREE from 'three';

export const SKY_LOOKUP = `
vec2 skyUv(vec3 d) { return vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5); }
`;

const FRAGMENT = `
varying vec2 vUv;
uniform vec3 uHorizon, uZenith, uSun, uSunColour, uGround;
uniform float uClouds, uDrift;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
const mat2 TURN = mat2(0.8, 0.6, -0.6, 0.8);
float fbm(vec2 p) {
    float sum = 0.0, size = 0.5;
    for (int i = 0; i < 6; i++) { sum += noise(p) * size; p = TURN * p * 2.03 + 11.7; size *= 0.5; }
    return sum;
}
float thickness(vec2 p) {
    vec2 drift = vec2(fbm(p * 0.7 + 3.1), fbm(p * 0.7 + 17.0)) * 0.9;
    float cover = fbm(p * vec2(0.8, 1.15) + drift);
    return smoothstep(0.76 - uClouds * 0.36, 0.92 - uClouds * 0.28, cover);
}
void main() {
    float turn = (vUv.x - 0.5) * 6.2831853, tilt = (vUv.y - 0.5) * 3.14159265;
    vec3 d = vec3(cos(turn) * cos(tilt), sin(tilt), sin(turn) * cos(tilt));
    float up = max(d.y, 0.0);
    float mu = max(dot(d, uSun), 0.0);
    float toward = max(dot(normalize(d.xz + 1e-5), normalize(uSun.xz)), 0.0);

    vec3 colour = mix(uHorizon, uZenith, 1.0 - exp(-up * 4.6));
    colour = mix(colour, uSunColour * 1.05, exp(-up * 9.0) * (0.05 + 0.6 * toward * toward * toward));
    vec3 glow = uSunColour * (pow(mu, 6.0) * 0.16 + pow(mu, 40.0) * 0.45 + pow(mu, 420.0) * 2.2);

    vec2 p = d.xz / (up + 0.13) * 0.95 + 4.0 + uDrift;
    float cloud = thickness(p) * smoothstep(0.012, 0.13, d.y);
    if (cloud > 0.001) {
        vec2 stride = normalize(uSun.xz) * 0.07;
        float between = 0.0;
        for (int i = 1; i <= 5; i++) between += thickness(p + stride * float(i));
        float lit = exp(-between * 0.8);
        vec3 shade = mix(uHorizon, uZenith, 0.4) * 0.8;
        vec3 body = shade + uSunColour * (0.12 + 1.15 * lit);
        body += uSunColour * pow(mu, 10.0) * (1.0 - cloud) * 1.4; // Thin edges light up against the sun
        body = mix(colour, body, smoothstep(0.02, 0.3, d.y) * 0.4 + 0.6);
        colour = mix(colour, body, cloud * 0.92);
        glow *= 1.0 - cloud * 0.7;
    }
    colour += glow;
    colour = mix(colour, uGround, smoothstep(0.0, -0.06, d.y));
    gl_FragColor = vec4(colour, 1.0);
}`;

/** Runs one fragment shader over a whole target; a null target is the screen */
export class Painter {
    constructor(material) {
        this.scene = new THREE.Scene();
        this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
        this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
        this.quad.frustumCulled = false;
        this.scene.add(this.quad);
    }

    paint(renderer, target) {
        const before = renderer.getRenderTarget();
        renderer.setRenderTarget(target);
        renderer.render(this.scene, this.camera);
        renderer.setRenderTarget(before);
    }

    dispose() {
        this.quad.geometry.dispose();
        this.quad.material.dispose();
    }
}

export const FULL_SCREEN = 'varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/**
 * @param {Object} place - {horizon, zenith, sun, sunColour, ground, clouds, drift}
 * @returns {Object} Render target holding the whole sky, wide as the horizon and tall as zenith to nadir
 */
export function bakeSky(renderer, place, width) {
    const target = new THREE.WebGLRenderTarget(width, width / 2, {
        type: THREE.HalfFloatType,
        depthBuffer: false,
        generateMipmaps: true,
        minFilter: THREE.LinearMipmapLinearFilter,
        wrapS: THREE.RepeatWrapping
    });
    target.texture.mapping = THREE.EquirectangularReflectionMapping;
    const painter = new Painter(new THREE.ShaderMaterial({
        vertexShader: FULL_SCREEN,
        fragmentShader: FRAGMENT,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        uniforms: {
            uHorizon: { value: place.horizon },
            uZenith: { value: place.zenith },
            uSun: { value: place.sun },
            uSunColour: { value: place.sunColour },
            uGround: { value: place.ground },
            uClouds: { value: place.clouds },
            uDrift: { value: place.drift }
        }
    }));
    painter.paint(renderer, target);
    painter.dispose();
    return target;
}
