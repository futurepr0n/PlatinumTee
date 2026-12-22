const LIGHT_OFFSET = Object.freeze({ x: 52, y: 62, z: 58 });

function followShadowLight(light, position) {
    if (!light) return;

    light.position.set(position.x + LIGHT_OFFSET.x, position.y + LIGHT_OFFSET.y, position.z + LIGHT_OFFSET.z);
    light.target.position.set(position.x, position.y, position.z);
    light.target.updateMatrixWorld();
}

export { followShadowLight };
