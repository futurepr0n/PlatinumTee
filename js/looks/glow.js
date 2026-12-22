// glow.js - Draws the scene in high range, then lets bright light bleed like a camera lens does
import * as THREE from 'three';
import { Painter, FULL_SCREEN } from './skyBake.js';

const SAMPLES = 4;

const FRAGMENT = `
varying vec2 vUv;
uniform sampler2D uScene;
// Smooth lookup of a shrunken copy, without its square pixels
vec3 soft(float level) {
    vec2 size = vec2(textureSize(uScene, int(level)));
    vec2 at = vUv * size - 0.5, f = fract(at);
    at -= f;
    vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w3 = f * f * f / 6.0;
    vec2 w1 = 2.0 / 3.0 - 0.5 * f * f * (2.0 - f), w2 = 1.0 - w0 - w1 - w3;
    vec2 a = w0 + w1, b = w2 + w3;
    vec2 low = (at - 0.5 + w1 / a) / size, high = (at + 1.5 + w3 / b) / size;
    return a.y * (a.x * textureLod(uScene, low, level).rgb + b.x * textureLod(uScene, vec2(high.x, low.y), level).rgb)
        + b.y * (a.x * textureLod(uScene, vec2(low.x, high.y), level).rgb + b.x * textureLod(uScene, high, level).rgb);
}
void main() {
    vec3 colour = textureLod(uScene, vUv, 0.0).rgb;
    vec3 bleed = soft(3.0) * 0.3 + soft(4.0) * 0.27 + soft(5.0) * 0.24 + soft(6.0) * 0.19;
    colour = mix(colour, bleed, 0.055) + max(bleed - 1.0, 0.0) * 0.16;
    vec2 off = vUv - 0.5;
    colour *= 1.0 - dot(off, off) * 0.38;
    gl_FragColor = vec4(colour, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // Half a step of grain hides banding in the sky
    gl_FragColor.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 160.0;
}`;

export class Glow {
    constructor(renderer) {
        this.renderer = renderer;
        this.size = new THREE.Vector2();
        this.target = new THREE.WebGLRenderTarget(1, 1, {
            type: THREE.HalfFloatType,
            samples: SAMPLES,
            generateMipmaps: true,
            minFilter: THREE.LinearMipmapLinearFilter
        });
        this.painter = new Painter(new THREE.ShaderMaterial({
            vertexShader: FULL_SCREEN,
            fragmentShader: FRAGMENT,
            depthTest: false,
            depthWrite: false,
            uniforms: { uScene: { value: this.target.texture } }
        }));
    }

    render(scene, camera) {
        const { renderer, target } = this;
        renderer.getDrawingBufferSize(this.size);
        if (target.width !== this.size.x || target.height !== this.size.y) target.setSize(this.size.x, this.size.y);
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
        renderer.setRenderTarget(null);
        this.painter.paint(renderer, null);
    }

    dispose() {
        this.target.dispose();
        this.painter.dispose();
    }
}
