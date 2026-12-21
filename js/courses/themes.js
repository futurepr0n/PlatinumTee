// themes.js - Colours for each kind of course
export const THEMES = Object.freeze({
    cypress: { rough: 0x46642b, roughDry: 0x6f7a3c, fairway: 0x5f9a3c, fairwayLight: 0x74ad48, green: 0x7dbb58, sand: 0xe9dcc0, far: 0x55693c, tree: 'cypress', leaf: 0x2f4a29 },
    links: { rough: 0xa3914f, roughDry: 0xc4ad6b, fairway: 0x86994c, fairwayLight: 0x98aa59, green: 0x8fb35a, sand: 0xd9ccb0, far: 0x5c6b45, tree: 'pine', leaf: 0x34502c },
    parkland: { rough: 0x3f6b2c, roughDry: 0x5b7f38, fairway: 0x5da23f, fairwayLight: 0x72b54c, green: 0x7cc45a, sand: 0xeee0c2, far: 0x4d7238, tree: 'mixed', leaf: 0x33602b }
});

export const themeOf = name => THEMES[name] ?? THEMES.parkland;
