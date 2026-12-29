// Look.js - Switches one 3D view between graphics looks
import * as THREE from 'three';
import { bakeSky, SKY_LOOKUP } from './skyBake.js';
import { SunGlow } from './sunGlow.js';
import { Glow } from './glow.js';
import { placeOf, naturalTheme } from './places.js';
import { STARS } from './weatherLight.js';
import { HAZE, APPLY_HAZE, MATTE, sunThrough } from './shaders.js';
import { automaticLook, chosenLook, isTelevision, rememberedAutomatic } from './preference.js';
import { simplifySky } from '../sky.js';
import { themeOf } from '../courses/themes.js';

const SKY_WIDTH = 4096, SKY_WIDTH_LOW = 2048;
const DOME_RADIUS = 1800;
const SUN_DISTANCE = 150;
const ORIGINAL_SUN_DISTANCE = 100;
const ORIGINAL_EXPOSURE = 1.08, EXPOSURE = 0.9;
const SUN_STRENGTH = 5.2;
const FINE_SHADOWS = 4096, SHADOW_REACH = 80;

const DOME_VERTEX = `
varying vec3 vRay;
void main() { vRay = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const DOME_FRAGMENT = `
varying vec3 vRay;
uniform sampler2D uSky;
uniform vec3 uSun, uSunColour;
uniform float uDisc, uStars;
${SKY_LOOKUP}${STARS}
void main() {
    vec3 d = normalize(vRay);
    vec3 colour = textureLod(uSky, skyUv(d), 0.0).rgb;
    colour += vec3(0.8, 0.87, 1.0) * starlight(d) * uStars;
    colour += uSunColour * uDisc * 26.0 * smoothstep(0.99978, 0.99988, dot(d, uSun)); // Kept out of the bake, or it would light things twice
    gl_FragColor = vec4(colour, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;

function gpuName(renderer) {
    try {
        const gl = renderer.getContext();
        const info = gl.getExtension('WEBGL_debug_renderer_info');
        return info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    } catch {
        return '';
    }
}

export class Look {
    /**
     * @param {Object} options - {scene, renderer, light, low}; light comes from addLights
     */
    constructor({ scene, renderer, light, low = false }) {
        Object.assign(this, { scene, renderer, light, low });
        this.supported = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
        const chosen = chosenLook();
        this.isAutomatic = !chosen;
        this.gpu = gpuName(renderer);
        const remembered = this.isAutomatic ? rememberedAutomatic(this.gpu) : null;
        this.isRemembered = Boolean(remembered);
        this.name = this.allowed(chosen ?? remembered ?? automaticLook({ touch: low, television: isTelevision(), gpu: this.gpu }));
        this.sky = { value: null };
        this.haze = { value: 1500 };
        this.place = null;
        this.placeName = null;
        this.original = {
            fog: scene.fog,
            sun: light.color.clone(),
            strength: light.intensity,
            castShadow: light.castShadow,
            ambient: scene.getObjectByName('ambient')?.intensity ?? 1,
            shadowSize: light.shadow.mapSize.x,
            shadowReach: light.shadow.camera.right,
            shadowFar: light.shadow.camera.far
        };
        this.repaint = this.repaint.bind(this);
        renderer.domElement?.addEventListener?.('webglcontextrestored', this.repaint);
        this.apply();
    }

    get rich() {
        return this.name === 'enhanced' || this.name === 'super';
    }

    /** Simple ground, trees and light, for weak graphics */
    get simple() {
        return this.name === 'light';
    }

    /** For AdaptiveResolution: whether smoothness comes before sharpness */
    get pace() {
        if (this.name === 'super') return 0; // Paced like enhanced, but moving between them starts sharpness afresh
        return this.rich ? false : this.simple ? 'light' : 'fast';
    }

    allowed(name) {
        if (name === 'super') {
            const caps = this.renderer.capabilities;
            if (!this.supported || this.shaderFailed || caps?.precision !== 'highp' || caps.maxTextureSize < SKY_WIDTH || caps.maxTextures < 8 || caps.maxSamples < 4) name = 'enhanced';
        }
        return name === 'enhanced' && !this.supported ? 'original' : name;
    }

    /** The caller redraws the hole afterwards, since its materials belong to a look */
    set(name) {
        const next = this.allowed(name);
        if (this.name !== next && (next === 'super' || this.name === 'super')) {
            this.glow?.dispose();
            this.glow = null;
        }
        this.name = next;
        this.apply();
    }

    apply() {
        const { scene, renderer, light, original, rich } = this;
        const sky = scene.getObjectByName('sky'), ambient = scene.getObjectByName('ambient');
        if (sky) sky.visible = !rich;
        if (sky) simplifySky(sky, this.simple);
        light.castShadow = original.castShadow && !this.simple;
        globalThis.document?.body?.classList.toggle('light-graphics', this.simple);
        if (ambient) ambient.visible = !rich;
        scene.fog = rich ? null : original.fog;
        renderer.toneMappingExposure = rich ? EXPOSURE : ORIGINAL_EXPOSURE;
        this.shadows(rich ? FINE_SHADOWS : original.shadowSize, rich ? SHADOW_REACH : original.shadowReach, rich ? 340 : original.shadowFar);
        this.watchShaders();
        if (rich) {
            if (this.placeName) this.applySkyLight();
            return;
        }

        scene.environment = null;
        this.clear();
        this.lightOriginal(null);
    }

    /**
     * Lights the original look for some weather
     * @param {Object|null} place - From placeOf; null brings back its usual light
     */
    lightOriginal(place) {
        const { scene, renderer, light, original } = this;
        const ambient = scene.getObjectByName('ambient');
        light.color.copy(place?.lightColour ?? original.sun);
        light.intensity = original.strength * (place?.direct ?? 1);
        light.userData.offset = place ? place.sun.clone().multiplyScalar(ORIGINAL_SUN_DISTANCE) : null;
        if (ambient) ambient.intensity = original.ambient * (place?.ambient ?? 1);
        renderer.toneMappingExposure = ORIGINAL_EXPOSURE * (place?.exposure ?? 1);
    }

    shadows(size, reach, far) {
        const { shadow } = this.light;
        if (shadow.mapSize.x !== size) {
            shadow.mapSize.set(size, size);
            shadow.map?.dispose();
            shadow.map = null;
        }
        Object.assign(shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, far });
        shadow.camera.updateProjectionMatrix();
    }

    // Defer the redraw until the next tick, outside Three's render loop.
    watchShaders() {
        this.restoreDebug?.();
        const { debug } = this.renderer;
        if (this.name !== 'super' || !debug) return;
        const previous = debug.onShaderError;
        debug.onShaderError = (gl, program, vertex, fragment) => {
            this.shaderFailed = true;
            if (previous) previous.call(debug, gl, program, vertex, fragment);
            else console.warn('SuperGFX shader failed', gl.getProgramInfoLog(program), gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment));
        };
        this.restoreDebug = () => {
            debug.onShaderError = previous;
            this.restoreDebug = null;
        };
    }

    applySkyLight() {
        this.renderer.toneMappingExposure = EXPOSURE * this.place.exposure;
        this.haze.value = this.name === 'super' ? Math.min(720, this.place.haze) : this.place.haze;
    }

    clear() {
        this.target?.dispose();
        this.lighting?.dispose();
        this.dome?.removeFromParent();
        this.dome?.geometry.dispose();
        this.dome?.material.dispose();
        this.glow?.dispose();
        this.target = this.lighting = this.dome = this.glow = this.placeName = null;
    }

    /**
     * Paints the sky for a kind of course and lights the scene with it
     * @param {Object} [sky] - Weather and sun from conditionsOnHole
     */
    goTo(themeName, sky = null) {
        const placeName = JSON.stringify([themeName, sky]);
        if (!this.rich || this.placeName === placeName) return;
        this.placeName = placeName;
        this.place = placeOf(themeOf(themeName), themeName, sky);
        const { scene, renderer, light, place } = this;
        this.target?.dispose();
        this.lighting?.dispose();
        this.target = bakeSky(renderer, place, this.low ? SKY_WIDTH_LOW : SKY_WIDTH);
        this.sky.value = this.target.texture;
        const prefilter = new THREE.PMREMGenerator(renderer);
        this.lighting = prefilter.fromEquirectangular(this.target.texture);
        prefilter.dispose();
        scene.environment = this.lighting.texture;
        scene.environmentIntensity = 0.85;

        light.color.copy(place.lightColour);
        light.intensity = SUN_STRENGTH * place.direct;
        this.applySkyLight();
        light.userData.offset = place.sun.clone().multiplyScalar(SUN_DISTANCE);
        if (!this.dome) this.addDome();
        this.dome.material.uniforms.uSun.value = place.sun;
        this.dome.material.uniforms.uSunColour.value = place.sunColour;
        this.dome.material.uniforms.uDisc.value = place.disc;
        this.dome.material.uniforms.uStars.value = place.stars;
    }

    /** A graphics reset, such as after sleep, wipes the painted sky */
    repaint() {
        const { placeName } = this;
        if (!placeName) return;
        this.placeName = null;
        this.goTo(...JSON.parse(placeName));
    }

    addDome() {
        this.dome = new THREE.Mesh(new THREE.SphereGeometry(DOME_RADIUS, 48, 32), new THREE.ShaderMaterial({
            vertexShader: DOME_VERTEX,
            fragmentShader: DOME_FRAGMENT,
            side: THREE.BackSide,
            depthWrite: false,
            uniforms: { uSky: this.sky, uSun: { value: null }, uSunColour: { value: null }, uDisc: { value: 1 }, uStars: { value: 0 } }
        }));
        this.dome.frustumCulled = false;
        this.dome.renderOrder = -1;
        this.dome.onBeforeRender = (renderer, scene, camera) => {
            this.dome.position.copy(camera.position);
            this.dome.updateMatrixWorld();
            this.dome.modelViewMatrix.multiplyMatrices(camera.matrixWorldInverse, this.dome.matrixWorld);
        };
        this.scene.add(this.dome);
    }

    themeFor(theme) {
        return this.rich ? naturalTheme(theme) : theme;
    }

    /**
     * Adds haze and light coming through leaves to an ordinary material
     * @param {string} kind - Names the shader; materials that differ need different names
     * @param {Object} [options] - through: share of sunlight passing through; shade: darkens the material's own colour
     */
    finish(material, kind, { through = 0, matte = true, shade = 1 } = {}) {
        if (!this.rich) return material;
        const before = material.onBeforeCompile;
        material.onBeforeCompile = (shader, renderer) => {
            before.call(material, shader, renderer);
            shader.uniforms.uSky = this.sky;
            shader.uniforms.uHaze = this.haze;
            const lit = (through ? sunThrough(through.toFixed(3)) : '');
            shader.fragmentShader = shader.fragmentShader
                .replace('void main() {', `${HAZE}\nvoid main() {`)
                .replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>${lit}`)
                .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>${matte ? MATTE : ''}`)
                .replace('#include <roughnessmap_fragment>', `diffuseColor.rgb *= float(${shade.toFixed(3)});\n#include <roughnessmap_fragment>`)
                .replace('#include <opaque_fragment>', `#include <opaque_fragment>${APPLY_HAZE}`);
        };
        material.customProgramCacheKey = () => `enhanced:${kind}:${through}:${matte}:${shade}`;
        return material;
    }

    render(scene, camera) {
        if (!this.rich || this.low) {
            this.renderer.render(scene, camera);
            return;
        }
        this.glow ??= this.name === 'super' ? new SunGlow(this.renderer) : new Glow(this.renderer);
        this.glow.render(scene, camera, this.place);
    }

    dispose() {
        this.restoreDebug?.();
        this.renderer.domElement?.removeEventListener?.('webglcontextrestored', this.repaint);
        this.clear();
    }
}
