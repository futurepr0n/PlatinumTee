const LIGHT_OFFSET = Object.freeze({ x: 52, y: 62, z: 58 });

function followShadowLight(light, position) {
    if (!light) return;

    const offset = light.userData?.offset ?? LIGHT_OFFSET;
    light.position.set(position.x + offset.x, position.y + offset.y, position.z + offset.z);
    light.target.position.set(position.x, position.y, position.z);
    light.target.updateMatrixWorld();
}

export { followShadowLight };
