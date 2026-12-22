// themes.js - Colours, trees, grass, water and sky for each kind of course
const CLEAR = { horizon: 0xd3e4ef, zenith: 0x3f7fc4 };

export const THEMES = Object.freeze({
    cypress: { rough: 0x46642b, roughDry: 0x6f7a3c, fairway: 0x5f9a3c, fairwayLight: 0x74ad48, green: 0x7dbb58, sand: 0xe9dcc0, far: 0x55693c, tree: 'cypress', grassHeight: 0.3 },
    links: { rough: 0xa3914f, roughDry: 0xc4ad6b, fairway: 0x86994c, fairwayLight: 0x98aa59, green: 0x8fb35a, sand: 0xd9ccb0, far: 0x5c6b45, tree: 'pine', grassHeight: 0.42 },
    parkland: { rough: 0x3f6b2c, roughDry: 0x5b7f38, fairway: 0x5da23f, fairwayLight: 0x72b54c, green: 0x7cc45a, sand: 0xeee0c2, far: 0x4d7238, tree: 'mixed', grassHeight: 0.28 },
    florida: { rough: 0x3d7030, roughDry: 0x6d7f3e, fairway: 0x4fa03d, fairwayLight: 0x64b44a, green: 0x74c159, sand: 0xf0e6cf, far: 0x4b6a3a, tree: 'florida', grassHeight: 0.22, water: 0x2c4f4c, sky: { horizon: 0xdfeaf0, zenith: 0x4a92d2 } },
    lakeshore: { rough: 0x8d8a4c, roughDry: 0xb9a567, fairway: 0x5f9440, fairwayLight: 0x73a64d, green: 0x80b75a, sand: 0xe2d3b1, far: 0x64784a, tree: 'mixed', grassHeight: 0.46, water: 0x3f8296, sky: { horizon: 0xd6e6ee, zenith: 0x4789c6 } },
    monterey: { rough: 0x5b7434, roughDry: 0x8e8a50, fairway: 0x62963f, fairwayLight: 0x77a84c, green: 0x83b85d, sand: 0xe8dcc3, far: 0x5a6b41, tree: 'cypress', grassHeight: 0.24, water: 0x1f6480, sky: { horizon: 0xdbe5ea, zenith: 0x5089bd } },
    tropical: { rough: 0x5f7a34, roughDry: 0xa39455, fairway: 0x55a03c, fairwayLight: 0x69b447, green: 0x79c257, sand: 0xf0dfbd, far: 0x56703a, tree: 'tropical', grassHeight: 0.4, water: 0x14708c, sky: { horizon: 0xcfe6f2, zenith: 0x2b78c8 } },
    georgia: { rough: 0x3f7a30, roughDry: 0x4f8638, fairway: 0x48a03a, fairwayLight: 0x5fb648, green: 0x70c556, sand: 0xfaf6ee, far: 0x446a36, tree: 'georgia', forestFloor: 0x8a5f3c, grassHeight: 0.14, water: 0x2d5a50, sky: { horizon: 0xe3ebee, zenith: 0x4b90d0 } },
    capeBreton: { rough: 0x94904e, roughDry: 0xb8a163, fairway: 0x6d9546, fairwayLight: 0x80a654, green: 0x88b35c, sand: 0xdccbad, far: 0x48603a, tree: 'spruce', grassHeight: 0.42, water: 0x255d77, sky: { horizon: 0xd2e0e9, zenith: 0x4a7fb4 } },
    mountain: { rough: 0x49703a, roughDry: 0x77854b, fairway: 0x569a42, fairwayLight: 0x6bad4f, green: 0x7abb5d, sand: 0xefe8da, far: 0x35502f, tree: 'spruce', forestFloor: 0x5b5236, grassHeight: 0.26, water: 0x2f8a8c, sky: { horizon: 0xcfe2f0, zenith: 0x2f6fbb } },
    georgianBay: { rough: 0x7f8646, roughDry: 0xb0a060, fairway: 0x5c9440, fairwayLight: 0x70a74c, green: 0x7db658, sand: 0xe6dabd, far: 0x506b3c, tree: 'mixed', grassHeight: 0.4, water: 0x2b6f8e, sky: { horizon: 0xd3e3ee, zenith: 0x3f82c2 } },
    muskoka: { rough: 0x4d7038, roughDry: 0x7d8049, fairway: 0x55983f, fairwayLight: 0x69ab4b, green: 0x79ba5b, sand: 0xe9dfc8, far: 0x3c5a33, tree: 'mixed', forestFloor: 0x5f5138, rock: 0xa49c94, grassHeight: 0.24, water: 0x24454f, sky: { horizon: 0xd2e2ec, zenith: 0x3b7bbd } },
    riverValley: { rough: 0x456f33, roughDry: 0x71803f, fairway: 0x579c40, fairwayLight: 0x6cae4d, green: 0x7abd5b, sand: 0xf1e7d1, far: 0x44643a, tree: 'mixed', forestFloor: 0x5d5638, grassHeight: 0.26, water: 0x4a6a5c, sky: { horizon: 0xd6e4ee, zenith: 0x437fc2 } },
    capeLinks: { rough: 0x7d8152, roughDry: 0xb7a877, fairway: 0x6b9a48, fairwayLight: 0x7eab54, green: 0x85b65c, sand: 0xf0e7d2, far: 0x6f7650, tree: 'cape', grassHeight: 0.4, water: 0x1e6a86, sky: { horizon: 0xd8e6ee, zenith: 0x357cc4 } },
    capeParkland: { rough: 0x5a7a37, roughDry: 0x9a8f55, fairway: 0x5f9b41, fairwayLight: 0x73ad4c, green: 0x7ebb5b, sand: 0xeee3c9, far: 0x5f7044, tree: 'cape', grassHeight: 0.2, water: 0x35605f, sky: { horizon: 0xd6e5ef, zenith: 0x3b80c6 } },
    winelands: { rough: 0x53783a, roughDry: 0x928d52, fairway: 0x559a40, fairwayLight: 0x69ac4c, green: 0x79bb5b, sand: 0xf0e6d0, far: 0x4f6b3c, tree: 'cape', forestFloor: 0x6a5a3c, grassHeight: 0.26, water: 0x31605c, sky: { horizon: 0xd9e5ec, zenith: 0x3578c0 } },
    oldLinks: { rough: 0x8c8b4d, roughDry: 0xb5a368, fairway: 0x7f9a4c, fairwayLight: 0x8da656, green: 0x86ab57, sand: 0xdccfae, far: 0x6a7a4a, tree: 'mixed', shrub: 'gorse', grassHeight: 0.3, water: 0x3b5f70, sky: { horizon: 0xd8dfe4, zenith: 0x7b9cbc } },
    irishLinks: { rough: 0x6f8a42, roughDry: 0xa89f5e, fairway: 0x629a42, fairwayLight: 0x76ab4e, green: 0x7cb457, sand: 0xe0d2b0, far: 0x567a40, tree: 'mixed', grassHeight: 0.5, water: 0x375f74, sky: { horizon: 0xd5dee5, zenith: 0x6b93b9 } }
});

export const themeOf = name => THEMES[name] ?? THEMES.parkland;
export const skyOf = theme => theme.sky ?? CLEAR;
