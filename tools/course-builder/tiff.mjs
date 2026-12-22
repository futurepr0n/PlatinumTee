// tiff.mjs - Reads the uncompressed, chunky TIFFs that the USGS image services return
export function readTiff(buffer) {
    const u16 = o => buffer.readUInt16LE(o);
    const u32 = o => buffer.readUInt32LE(o);
    if (buffer.toString('latin1', 0, 2) !== 'II' || u16(2) !== 42) throw new Error('Not a little-endian TIFF');

    const tags = new Map();
    const start = u32(4);
    for (let i = 0; i < u16(start); i++) {
        const entry = start + 2 + 12 * i;
        const type = u16(entry + 2);
        const count = u32(entry + 4);
        const size = { 3: 2, 4: 4 }[type];
        if (!size) continue;
        const base = count * size <= 4 ? entry + 8 : u32(entry + 8);
        tags.set(u16(entry), Array.from({ length: count }, (_, k) => size === 2 ? u16(base + 2 * k) : u32(base + 4 * k)));
    }

    const [width] = tags.get(256);
    const [height] = tags.get(257);
    const [bits] = tags.get(258);
    const samples = tags.get(277)?.[0] ?? 1;
    if ((tags.get(259)?.[0] ?? 1) !== 1) throw new Error('Compressed TIFFs are not supported');

    const tiled = tags.has(324);
    const blockWidth = tiled ? tags.get(322)[0] : width;
    const blockHeight = tiled ? tags.get(323)[0] : tags.get(278)[0];
    const offsets = tags.get(tiled ? 324 : 273);
    const across = Math.ceil(width / blockWidth);
    const bytes = bits / 8;
    const data = bits === 32 ? new Float32Array(width * height * samples) : new Uint8Array(width * height * samples);

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const block = Math.floor(y / blockHeight) * across + Math.floor(x / blockWidth);
            const at = offsets[block] + ((y % blockHeight) * blockWidth + (x % blockWidth)) * samples * bytes;
            for (let s = 0; s < samples; s++) {
                data[(y * width + x) * samples + s] = bits === 32 ? buffer.readFloatLE(at + s * 4) : buffer[at + s];
            }
        }
    }
    return { width, height, samples, data };
}
