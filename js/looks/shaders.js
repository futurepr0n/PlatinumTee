// shaders.js - Pieces added to the ordinary materials for the enhanced look
import { SKY_LOOKUP } from './skyBake.js';

export const HAZE = `
uniform sampler2D uSky;
uniform float uHaze;
${SKY_LOOKUP}
// Distance fades into the very sky behind it, warm toward the sun
vec3 hazed(vec3 colour, vec3 ray, float away) {
    vec3 air = textureLod(uSky, skyUv(normalize(vec3(ray.x, max(ray.y, 0.0) + 0.03, ray.z))), 5.0).rgb;
    return mix(colour, air, 1.0 - exp(-pow(away / uHaze, 1.25)));
}
`;

export const APPLY_HAZE = `
gl_FragColor.rgb = hazed(gl_FragColor.rgb, inverseTransformDirection(normalize(-vViewPosition), viewMatrix), length(vViewPosition));`;

/** Sunlight coming through blades and leaves toward the eye; directLight is already shadowed */
export const sunThrough = strength => `
#if NUM_DIR_LIGHTS > 0
{
    float against = clamp(dot(-directLight.direction, normalize(vViewPosition)), 0.0, 1.0);
    vec3 through = diffuseColor.rgb * vec3(1.0, 1.12, 0.55) * (0.18 + 0.82 * against * against * against);
    reflectedLight.directDiffuse += directLight.color * through * RECIPROCAL_PI * float(${strength});
}
#endif`;

/** Turf and soil have no polish */
export const MATTE = `
reflectedLight.indirectSpecular *= 0.15;
reflectedLight.directSpecular *= 0.25;`;
