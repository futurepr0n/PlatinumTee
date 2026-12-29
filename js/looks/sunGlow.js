// Look towards the light through the resolved scene. Gaps in the canopy let warm shafts through.
import * as THREE from 'three';
import { Glow } from './glow.js';

const SCATTER = `
    vec2 toSun = uLight.xy - vUv;
    float reach = length(toSun * vec2(uLight.z, 1.0));
    if (reach < 0.63 && uLight.w > 0.0) {
        float openSky = 0.0;
        float jitter = fract(dot(gl_FragCoord.xy, vec2(0.75488, 0.56984)));
        for (int i = 0; i < 10; i++) {
            float along = (float(i) + jitter) * 0.089;
            vec2 p = vUv + toSun * along;
            vec3 sampleLight = textureLod(uScene, p, 3.0).rgb;
            openSky += smoothstep(0.29, 0.95, dot(sampleLight, vec3(0.42, 0.52, 0.06)));
        }
        float fade = 1.0 - smoothstep(0.0, 0.63, reach);
        colour += uTint * uLight.w * fade * fade * (0.018 + 0.012 * openSky);
    }
`;

export class SunGlow extends Glow {
    constructor(renderer) {
        super(renderer);
        this.light = new THREE.Vector4();
        this.warm = new THREE.Color(1, 0.88, 0.68);
        this.tint = new THREE.Color();
        const { material } = this.painter.quad;
        material.uniforms.uLight = { value: this.light };
        material.uniforms.uTint = { value: this.tint };
        material.fragmentShader = 'uniform vec4 uLight; uniform vec3 uTint;\n' +
            material.fragmentShader.replace('vec2 off =', SCATTER + 'vec2 off =');
    }

    render(scene, camera, place) {
        if (place) {
            camera.updateMatrixWorld();
            const p = this.light.set(place.sun.x, place.sun.y, place.sun.z, 0)
                .applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
            const w = Math.max(p.w, 0.001);
            const x = 0.5 + 0.5 * p.x / w, y = 0.5 + 0.5 * p.y / w;
            const edge = Math.max(Math.abs(x - 0.5) * camera.aspect - camera.aspect / 2, Math.abs(y - 0.5) - 0.5);
            p.set(x, y, camera.aspect, p.w <= 0 ? 0 : place.disc * (1 - THREE.MathUtils.smoothstep(edge, 0, 0.24)));
            this.tint.copy(place.sunColour).multiply(this.warm);
        }
        super.render(scene, camera);
    }
}
