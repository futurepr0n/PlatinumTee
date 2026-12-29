// HoleView.js - Draws a hole: painted ground, surroundings, water, trees, cup and flag
import * as THREE from 'three';
import { paintSurfaces } from './surfaceMask.js';
import { themeOf, skyOf } from './themes.js';
import { createHorizon } from './horizon.js';
import { createLandmarks, showsLandmarks } from './landmarks.js';
import { createFlag } from './flag.js';
import { setSky } from '../sky.js';
import { placeOf } from '../looks/places.js';
import { weatheredTheme } from '../looks/weatherLight.js';
import { createPrecipitation } from '../weather/Precipitation.js';
import { treeShapes, treeDetail, leafMaterial, leafDepth, barkMaterial } from './trees.js';
import { solidMaterial } from './solidTrees.js';
import { treeAt, standsOf, isRevealed } from './treePlacement.js';
import { createGrass } from './grass.js';
import { Crowns, treeBlocks, shadeTree } from '../looks/superTrees.js';
import { finishTurf } from '../looks/superGround.js';
import { waterMaterial } from '../looks/water.js';
import { noiseUniform, NOISE, GROUND_VERTEX, GROUND_FRAGMENT, SIMPLE_GROUND_FRAGMENT, WATER_FRAGMENT } from './groundShaders.js';

export const CUP_LIFT = 0.012;
const FAR_DROP = 7;
const SKIRT_DROP = 12;
const FLAG_HEIGHT = 4;
const FLAG_RAISED = 1.3, FLAG_FAINT = 0.35; // Out of the hole it hangs above, faintly, to show where the cup is
const SWAY_SECONDS = 1.6, MAX_SWAY = 0.16;
const BREEZE_MPH = 9; // Trees and water were drawn for this wind
const SHADE_RADIUS = 4.5;
const WATER_LIFT = 0.05;

/** Rows of a height grid as a mesh; the diagonal matches HeightGrid.at */
function gridGeometry(xs, zs, heightAt) {
    const positions = new Float32Array(xs.length * zs.length * 3);
    let k = 0;
    for (const z of zs) for (const x of xs) {
        positions[k++] = x;
        positions[k++] = heightAt(x, z);
        positions[k++] = z;
    }
    const index = [];
    for (let r = 0; r < zs.length - 1; r++) {
        for (let c = 0; c < xs.length - 1; c++) {
            const i = r * xs.length + c;
            index.push(i, i + xs.length, i + 1, i + 1, i + xs.length, i + xs.length + 1);
        }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    return geometry;
}

function axis(min, max, spacing) {
    const count = Math.round((max - min) / spacing);
    return Array.from({ length: count + 1 }, (_, i) => min + i * spacing);
}

/** Soft ground shade under trees, cheaper and steadier than far-off shadow maps */
function treeShade(xs, zs, trees) {
    const shade = new Float32Array(xs.length * zs.length);
    const step = xs[1] - xs[0], reach = Math.ceil(SHADE_RADIUS / step);
    for (let t = 0; t < trees.length; t += 3) {
        const c = Math.round((trees[t] + 1 - xs[0]) / step), r = Math.round((trees[t + 1] - 1 - zs[0]) / step);
        for (let dr = -reach; dr <= reach; dr++) for (let dc = -reach; dc <= reach; dc++) {
            if (c + dc < 0 || c + dc >= xs.length || r + dr < 0 || r + dr >= zs.length) continue;
            const near = Math.max(0, 1 - Math.hypot(dr, dc) * step / SHADE_RADIUS);
            const at = (r + dr) * xs.length + c + dc;
            shade[at] = Math.min(0.5, shade[at] + near * 0.35);
        }
    }
    return shade;
}

export class HoleView {
    /**
     * @param {Object} scene - Three.js scene
     * @param {Object} hole - HoleModel or generated hole
     * @param {Object} [options] - { low: true } halves detail for phones; look draws the enhanced version;
     *   sky is the weather from conditionsOnHole, wind blows {direction, speed}
     */
    constructor(scene, hole, { low = false, look = null, sky = null, wind = null } = {}) {
        this.scene = scene;
        this.hole = hole;
        this.simple = Boolean(look?.simple);
        this.superGfx = look?.name === 'super';
        this.low = low || this.simple;
        this.look = look?.rich ? look : null;
        this.sky = sky;
        this.theme = weatheredTheme(look?.themeFor(themeOf(hole.theme)) ?? themeOf(hole.theme), sky);
        this.group = new THREE.Group();
        this.group.name = 'hole';
        this.time = { value: 0 };
        this.clearing = { value: new THREE.Vector2(0, 0) };
        this.wind = { value: new THREE.Vector2() };
        this.breeze = { value: 1 };
        this.setWind(wind ?? { direction: 90, speed: BREEZE_MPH });
        this.place = sky ? placeOf(themeOf(hole.theme), hole.theme, sky) : null;
        if (this.look) {
            this.look.goTo(hole.theme, sky);
        } else {
            setSky(scene, this.place ?? skyOf(this.theme));
            look?.lightOriginal(this.place);
        }
        const ground = this.addGround();
        this.addSurroundings();
        this.addWater();
        this.addLandmarks();
        this.addTrees();
        if (this.look && !this.low) this.addGrass(); // Single blades belong to the enhanced looks
        if (this.superGfx) {
            this.contact = new THREE.Vector3(0, -10000, 0);
            finishTurf(ground.material, this.grass?.mesh.material, hole.grid, look.place, this.contact);
        }
        this.addPin();
        this.addWeather();
        scene.add(this.group);
    }

    add(name, mesh) {
        mesh.name = name;
        this.group.add(mesh);
        return mesh;
    }

    addGround() {
        const { hole, theme } = this;
        const { minX, maxX, minZ, maxZ } = hole.bounds;
        const spacing = (hole.grid?.spacing ?? 1.5);
        const xs = axis(minX, maxX, spacing), zs = axis(minZ, maxZ, spacing);
        // One extra ring drops straight down, hiding the seam with the surroundings
        const edge = values => [values[0], ...values, values.at(-1)];
        const outerX = edge(xs), outerZ = edge(zs);
        const geometry = gridGeometry(outerX, outerZ, (x, z) => hole.heightAt(x, z));
        const position = geometry.attributes.position;
        const shade = new Float32Array(position.count);
        const inner = treeShade(xs, zs, hole.trees);
        for (let r = 0; r < outerZ.length; r++) for (let c = 0; c < outerX.length; c++) {
            const i = r * outerX.length + c;
            const isSkirt = r === 0 || c === 0 || r === outerZ.length - 1 || c === outerX.length - 1;
            if (isSkirt) position.setY(i, position.getY(i) - SKIRT_DROP);
            else shade[i] = inner[(r - 1) * xs.length + c - 1];
        }
        geometry.setAttribute('shade', new THREE.BufferAttribute(shade, 1));

        const { data, width, height } = paintSurfaces(hole);
        this.mask = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
        this.mask.magFilter = THREE.LinearFilter;
        this.mask.minFilter = THREE.LinearMipmapLinearFilter;
        this.mask.generateMipmaps = true;
        this.mask.anisotropy = this.low ? 2 : 8;
        this.mask.needsUpdate = true;

        const { simple } = this;
        const material = this.dull();
        const colour = value => ({ value: new THREE.Color(value) });
        const uniforms = {
            uMask: { value: this.mask },
            uNoise: noiseUniform(),
            uBounds: { value: new THREE.Vector4(minX, minZ, maxX - minX, maxZ - minZ) },
            uFloor: colour(theme.forestFloor ?? theme.rough),
            uRock: colour(theme.rock ?? theme.rough),
            uRocky: { value: theme.rock ? 1 : 0 },
            uRough: colour(theme.rough),
            uRoughDry: colour(theme.roughDry),
            uFairway: colour(theme.fairway),
            uFairwayLight: colour(theme.fairwayLight),
            uGreen: colour(theme.green),
            uSand: colour(theme.sand)
        };
        material.onBeforeCompile = shader => {
            Object.assign(shader.uniforms, uniforms);
            shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${GROUND_VERTEX}`)
                .replace('#include <begin_vertex>', `#include <begin_vertex>
vGround = position.xz; vMaskUv = (position.xz - uBounds.xy) / uBounds.zw; vShade = shade; vSteep = 1.0 - normal.y;`);
            shader.fragmentShader = shader.fragmentShader
                .replace('void main() {', `${simple ? SIMPLE_GROUND_FRAGMENT : GROUND_FRAGMENT}\nvoid main() {`)
                .replace('#include <color_fragment>', 'diffuseColor.rgb = groundColour();');
            if (!simple) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = bumpNormal(normal);');
        };
        this.look?.finish(material, 'ground', { through: 0.55 });
        const ground = this.add('ground', new THREE.Mesh(geometry, material));
        ground.receiveShadow = true;
        if (!this.superGfx) ground.onBeforeRender = () => { this.time.value = performance.now() / 1000 % 3600; };
        ground.frustumCulled = false; // It keeps the clock
        return ground;
    }

    /** An unpolished surface, lit the cheap way in the light look */
    dull(colour = 0xffffff) {
        return this.simple ? new THREE.MeshLambertMaterial({ color: colour }) : new THREE.MeshStandardMaterial({ color: colour, roughness: 0.95, metalness: 0 });
    }

    addSurroundings() {
        const { far, bounds } = this.hole;
        const inset = far.spacing * 0.5;
        const inside = (x, z) => x > bounds.minX - inset * 0.2 && x < bounds.maxX + inset * 0.2 && z > bounds.minZ - inset * 0.2 && z < bounds.maxZ + inset * 0.2;
        const lines = (min, count, low, high) => [...new Set([...Array.from({ length: count }, (_, i) => min + i * far.spacing), low, high])].sort((a, b) => a - b);
        const xs = lines(far.minX, far.columns, bounds.minX, bounds.maxX), zs = lines(far.minZ, far.rows, bounds.minZ, bounds.maxZ);
        // Along the hole's edge follow the fine ground, so the two meet
        const onEdge = (x, z) => (x === bounds.minX || x === bounds.maxX) && z >= bounds.minZ && z <= bounds.maxZ
            || (z === bounds.minZ || z === bounds.maxZ) && x >= bounds.minX && x <= bounds.maxX;
        const geometry = gridGeometry(xs, zs, (x, z) => onEdge(x, z) ? this.hole.heightAt(x, z) - 0.15 : far.at(x, z) - (inside(x, z) ? FAR_DROP : 0));
        const material = this.dull(this.theme.far);
        material.roughness = 1;
        if (!this.simple) material.onBeforeCompile = shader => {
            shader.uniforms.uNoise = noiseUniform();
            shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vGround;')
                .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = position.xz;');
            shader.fragmentShader = shader.fragmentShader.replace('void main() {', `varying vec2 vGround;\n${NOISE}\nvoid main() {`)
                .replace('#include <color_fragment>', 'diffuseColor.rgb *= 0.55 + 0.5 * fbm(vGround * 0.02) + 0.4 * fbm(vGround * 0.16);');
        };
        this.look?.finish(material, 'surroundings', { through: 0.35 });
        this.add('surroundings', new THREE.Mesh(geometry, material));
        if (this.hole.horizon) this.add('horizon', createHorizon(this.hole.horizon, this.theme, this.place?.horizon ?? skyOf(this.theme).horizon, this.look, this.place?.murk, this.simple));
        if (Number.isFinite(this.hole.seaLevel)) {
            const sea = this.add('sea', new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), this.look ? this.richWater(this.hole) : this.waterMaterial()));
            sea.rotation.x = -Math.PI / 2;
            sea.position.set((bounds.minX + bounds.maxX) / 2, this.hole.seaLevel, (bounds.minZ + bounds.maxZ) / 2);
        }
    }

    /** @param {Object} [hole] - Given for the sea, which breaks on this hole's shore */
    richWater(hole = null) {
        const banks = this.superGfx && !hole ? this.hole : null;
        return waterMaterial({ banks, look: this.look, theme: this.theme, time: this.time, low: this.low, hole, breeze: this.breeze });
    }

    waterMaterial() {
        if (this.look) return this.water ??= this.richWater();
        if (this.water) return this.water;
        if (this.simple) return this.water = new THREE.MeshLambertMaterial({ color: new THREE.Color(this.theme.water ?? 0x2f6a80).lerp(new THREE.Color(this.place?.horizon ?? skyOf(this.theme).horizon), 0.3) });
        this.water = new THREE.MeshStandardMaterial({ color: this.theme.water ?? 0x2f6a80, roughness: 0.16 + 0.5 * (1 - (this.place?.disc ?? 1)), metalness: 0.25 });
        this.water.onBeforeCompile = shader => {
            shader.uniforms.uTime = this.time;
            shader.uniforms.uNoise = noiseUniform();
            shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vGround;')
                .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = (modelMatrix * vec4(position, 1.0)).xz;');
            shader.fragmentShader = shader.fragmentShader.replace('void main() {', `${WATER_FRAGMENT}\nvoid main() {`)
                .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = rippled(normal, length(vViewPosition));');
        };
        return this.water;
    }

    addGrass() {
        const { grid, bounds } = this.hole;
        this.grass = createGrass({ grid, bounds, pin: this.hole.pin, mask: this.mask, theme: this.theme, time: this.time, clearing: this.clearing, wind: this.wind, look: this.look });
        this.add('grass', this.grass.mesh);
    }

    /** Keeps the grass short around the ball */
    setClearing({ x, y, z }, positions) {
        this.clearing.value.set(x, z);
        this.contact?.set(x, y ?? -10000, z);
        if (positions) this.grass?.watchClearings?.(positions);
    }

    /** @param {Object} wind - {direction, speed}: degrees it blows toward, 0 being down the hole, and mph */
    setWind({ direction, speed }) {
        const turn = direction * Math.PI / 180;
        this.wind.value.set(Math.sin(turn) * speed, -Math.cos(turn) * speed);
        this.breeze.value = Math.min(2.2, 0.3 + 0.7 * speed / BREEZE_MPH);
    }

    addWeather() {
        const falling = createPrecipitation(this.sky, { wind: this.wind, low: this.low, light: this.place ? Math.max(0.25, this.place.horizon.g) * 1.3 : 1 });
        if (falling) this.add('weather', falling);
    }

    /** Puts the flagstick in the hole, or lifts it out of the way */
    setFlag(isIn) {
        this.stick.position.y = this.stickBase + (isIn ? 0 : FLAG_RAISED);
        for (const { material } of this.stick.children) {
            material.transparent = !isIn;
            material.opacity = isIn ? 1 : FLAG_FAINT;
            material.needsUpdate = true;
        }
        for (const part of this.stick.children) part.castShadow = isIn;
    }

    /** Sets the stick quivering after a ball hits it */
    hitFlag(speed) {
        this.sway = { size: Math.min(MAX_SWAY, 0.03 + speed * 0.3), since: performance.now() };
    }

    /** Moves the flag; call once a frame */
    tick() {
        // Wind must advance before the shadow pass as well as the colour pass.
        if (this.superGfx) this.time.value = performance.now() / 1000 % 3600;
        this.flag.update();
        if (!this.sway) return;
        const seconds = (performance.now() - this.sway.since) / 1000;
        const left = Math.max(0, 1 - seconds / SWAY_SECONDS);
        this.stick.rotation.x = Math.sin(seconds * 34) * this.sway.size * left * left;
        if (!left) this.sway = null;
    }

    addWater() {
        this.hole.areas.water.forEach((rings, i) => {
            const toPoints = ring => Array.from({ length: ring.length / 2 }, (_, i) => new THREE.Vector2(ring[i * 2], -ring[i * 2 + 1]));
            const shape = new THREE.Shape(toPoints(rings[0]));
            shape.holes = rings.slice(1).map(ring => new THREE.Path(toPoints(ring)));
            const pond = this.add('water', new THREE.Mesh(new THREE.ShapeGeometry(shape), this.waterMaterial()));
            pond.rotation.x = -Math.PI / 2;
            pond.position.y = this.hole.waterLevels?.[i] ?? Math.max(...toPoints(rings[0]).map(p => this.hole.heightAt(p.x, -p.y))) + WATER_LIFT;
        });
    }

    addLandmarks() {
        const mesh = showsLandmarks() ? createLandmarks(this.hole) : null;
        if (!mesh) return;
        this.finished(mesh.material, 'landmarks', { matte: false });
        mesh.castShadow = !this.low;
        this.add('landmarks', mesh);
    }

    finished(material, kind, options) {
        return this.look?.finish(material, kind, options) ?? material;
    }

    addTrees() {
        const rich = Boolean(this.look?.rich), plain = !rich;
        const { line, pin } = this.hole, direct = [[0, 0], [pin.x, pin.z]]; // Shots may cut a corner, and the fly button does
        const lines = this.simple ? [direct, line ?? direct] : null;
        this.outer = [];
        const leaves = new Map(), bark = new Map();
        const remember = (map, key, make) => map.get(key) ?? map.set(key, make()).get(key);
        const fine = this.superGfx;
        if (fine && !this.low) this.crowns = new Crowns();
        const depths = fine ? new Map() : null;
        const plant = (trees, heightAt, near) => {
            const shapes = treeShapes(this.theme, treeDetail({ rich, simple: this.simple, low: this.low, near }));
            const placed = shapes.map(() => []);
            for (let i = 0; i < trees.length; i += 3) {
                const tree = treeAt(trees, i, this.theme);
                placed[tree.variant].push(tree);
            }
            const dummy = new THREE.Object3D(), tint = new THREE.Color();
            const stands = trees => {
                if (fine) return treeBlocks(trees, near);
                return rich || !near ? [{ members: trees }].filter(() => trees.length) : standsOf(trees, lines);
            };
            placed.flatMap((trees, v) => stands(trees).map(stand => [stand, v])).forEach(([stand, v]) => {
                const { members } = stand;
                const shape = shapes[v];
                const crown = this.add('trees', new THREE.InstancedMesh(shape.leaves, remember(leaves, shape.texture, () => plain ? solidMaterial() : this.finished(leafMaterial(shape.texture, this.time, this.breeze), 'leaves', { through: 0.75, shade: 0.62 })), members.length));
                const trunk = shape.wood && this.add('trees', new THREE.InstancedMesh(shape.wood, remember(bark, shape.bark, () => this.finished(barkMaterial(shape.bark), 'bark')), members.length));
                const meshes = trunk ? [crown, trunk] : [crown];
                members.forEach(({ x, z, height, spin, wideX, wideZ }, slot) => {
                    dummy.position.set(x, heightAt(x, z) - 0.1, z);
                    dummy.rotation.set(Math.sin(spin * 7) * 0.04, spin, Math.cos(spin * 5) * 0.04);
                    dummy.scale.set(wideX, height, wideZ);
                    dummy.updateMatrix();
                    crown.setMatrixAt(slot, dummy.matrix);
                    trunk?.setMatrixAt(slot, dummy.matrix);
                    const age = Math.abs(Math.sin(spin * 11));
                    crown.setColorAt(slot, tint.setRGB(0.88 + 0.3 * age, 0.9 + 0.2 * age, 0.86 + 0.12 * age));
                });
                for (const mesh of meshes) mesh.castShadow = near && !this.low;
                for (const mesh of meshes) mesh.frustumCulled = plain || fine; // Stands behind the camera cost nothing
                if (fine) {
                    crown.computeBoundingSphere();
                    crown.boundingSphere.radius += 1; // Include the tips blowing outside the still crown.
                    crown.receiveShadow = trunk.receiveShadow = near && !this.low;
                    if (shape.texture !== 'frond') this.crowns?.add(crown, members);
                    if (crown.castShadow) crown.customDepthMaterial = remember(depths, crown.material, () => leafDepth(crown.material, this.time, this.breeze));
                }
                if (stand.outer) {
                    for (const mesh of meshes) mesh.visible = false;
                    this.outer.push({ stand, meshes });
                }
            });
        };
        plant(this.hole.trees, (x, z) => this.hole.heightAt(x, z), true);
        if (!this.low) plant(this.hole.farTrees ?? [], (x, z) => this.hole.far.at(x, z), false);
        if (fine) {
            leaves.forEach(shadeTree);
            bark.forEach(shadeTree);
        }
    }

    /** Shows the trees far from play only while the camera or ball is close to them */
    revealTrees(spots) {
        if (spots[0]) this.crowns?.update(spots[0]);
        for (const { stand, meshes } of this.outer) {
            const isVisible = spots.some(spot => isRevealed(stand, spot));
            for (const mesh of meshes) mesh.visible = isVisible;
        }
    }

    addPin() {
        const { x, z } = this.hole.pin;
        const y = this.hole.heightAt(x, z);
        const cup = this.add('cup', new THREE.Mesh(new THREE.CircleGeometry(this.hole.cupRadius, 32), new THREE.MeshBasicMaterial({ color: 0x0a0a0a, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })));
        cup.position.set(x, y + CUP_LIFT, z);
        const slope = this.hole.normalAt?.(x, z);
        if (slope) cup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(slope.x, slope.y, slope.z));
        else cup.rotation.x = -Math.PI / 2;

        this.stick = this.add('stick', new THREE.Group());
        this.stick.position.set(x, y, z);
        this.stickBase = y;
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, FLAG_HEIGHT, 8), new THREE.MeshStandardMaterial({ color: 0xf8f5e6 }));
        pole.position.y = FLAG_HEIGHT / 2;
        pole.castShadow = true;
        this.flag = createFlag({ time: this.time, wind: this.wind });
        this.flag.position.y = FLAG_HEIGHT - 0.03;
        this.flag.castShadow = true;
        this.stick.add(pole, this.flag);
    }

    dispose() {
        this.scene.remove(this.group);
        const materials = new Set();
        this.group.traverse(object => {
            if (object.name !== 'trees') object.geometry?.dispose(); // Tree shapes are shared between holes
            if (object.material) materials.add(object.material);
            object.dispose?.();
        });
        materials.forEach(material => material.dispose()); // Foliage textures are shared too
        this.mask.dispose();
        this.grass?.dispose();
        this.crowns?.dispose();
    }
}
