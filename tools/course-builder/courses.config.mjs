// Courses to build. Names are ours: clubs own their own names, so we describe the place instead.
// sea: water level in metres. trees: 'imagery' (US photos), 'surface' (measured heights) or 'none'.
const CANADA = 'Natural Resources Canada (Open Government Licence – Canada), Copernicus DEM';
const SCOTLAND = 'Scottish Government LiDAR (Open Government Licence v3.0), Copernicus DEM';
const IRELAND = 'Geological Survey Ireland & the Office of Public Works (CC BY 4.0), Copernicus DEM';

export const COURSES = [
    {
        id: 'cypress-bluff',
        name: 'Cypress Bluff',
        location: 'San Francisco, California',
        blurb: 'Tight, tree-lined holes tumbling across a coastal hillside.',
        theme: 'cypress',
        bbox: [-122.503, 37.700, -122.485, 37.716],
        holeName: /^Lakes (\d+)$/,
        sea: 1,
        trees: 'imagery'
    },
    {
        id: 'puget-links',
        name: 'Puget Links',
        location: 'Puget Sound, Washington',
        blurb: 'Wide open fescue, huge dunes and long views over the water.',
        theme: 'links',
        bbox: [-122.586, 47.194, -122.564, 47.212],
        sea: 0,
        trees: 'none'
    },
    {
        id: 'palmetto-marsh',
        name: 'Palmetto Marsh',
        location: 'Atlantic coast, Florida',
        blurb: 'Lagoons and palms, with an island green at 17.',
        theme: 'florida',
        bbox: [-81.403, 30.188, -81.382, 30.207],
        pick: tags => /^Stadium/.test(tags.name ?? ''),
        forwardTees: { 15: 37 }, // metres; a full drive from the back tee cannot clear the pond
        canopy: { light: 100, ndvi: 0.05 }, // Winter photos: paler, browner trees
        trees: 'imagery'
    },
    {
        id: 'lakeshore-dunes',
        name: 'Lakeshore Dunes',
        location: 'Lake Michigan, Wisconsin',
        blurb: 'Tumbling dunes and a thousand bunkers above the lake.',
        theme: 'lakeshore',
        bbox: [-87.740, 43.833, -87.724, 43.8675],
        pick: tags => tags['golf:course:name'] === 'Straits',
        sea: 177,
        trees: 'imagery'
    },
    {
        id: 'carmel-cliffs',
        name: 'Carmel Cliffs',
        location: 'Monterey Peninsula, California',
        blurb: 'Small greens on the edge of the Pacific.',
        theme: 'monterey',
        bbox: [-121.954, 36.555, -121.925, 36.574],
        within: 'Pebble Beach Golf Course',
        sea: 1.1, // The survey caught the bay at this tide
        trees: 'imagery'
    },
    {
        id: 'maui-ridge',
        name: 'Maui Ridge',
        location: 'Maui, Hawaii',
        blurb: 'Huge downhill drives between palms, mountains and ocean.',
        theme: 'tropical',
        bbox: [-156.651, 20.993, -156.630, 21.014],
        sea: 0,
        horizon: true,
        canopy: { light: 48, greenness: 3 }, // Hawaii's photos have no infrared band
        trees: 'imagery'
    },
    {
        id: 'georgia-pines',
        name: 'Georgia Pines',
        location: 'Augusta, Georgia',
        blurb: 'Rolling fairways between tall pines and beds of pine straw.',
        theme: 'georgia',
        bbox: [-82.032, 33.491, -82.015, 33.508],
        pick: tags => tags['golf:course:name'] === 'Augusta National',
        trees: 'imagery'
    },
    {
        id: 'cape-breton-cliffs',
        name: 'Cape Breton Cliffs',
        location: 'Nova Scotia, Canada',
        blurb: 'Fescue, spruce and greens hanging over the sea.',
        theme: 'capeBreton',
        credit: CANADA,
        region: 'canada',
        bbox: [-61.299, 46.241, -61.273, 46.264],
        within: 'Cabot Cliffs',
        sea: 0,
        horizon: true,
        trees: 'surface'
    },
    {
        id: 'athabasca-pines',
        name: 'Athabasca Pines',
        location: 'Rocky Mountains, Canada',
        blurb: 'Fairways aimed at the peaks, through deep spruce forest.',
        theme: 'mountain',
        credit: CANADA,
        region: 'canada',
        bbox: [-118.065, 52.874, -118.031, 52.892],
        horizon: true,
        trees: 'surface'
    },
    {
        id: 'georgian-shore',
        name: 'Georgian Shore',
        location: 'Georgian Bay, Ontario',
        blurb: 'Open fairways stepping down to the blue water of the bay.',
        theme: 'georgianBay',
        credit: CANADA,
        region: 'canada',
        bbox: [-80.940, 44.659, -80.913, 44.687],
        within: 'Cobble Beach Golf Resort',
        sea: 176,
        horizon: true,
        trees: 'surface'
    },
    {
        id: 'muskoka-rock',
        name: 'Muskoka Rock',
        location: 'Muskoka, Ontario',
        blurb: 'Bare granite, deep forest and dark northern lakes.',
        theme: 'muskoka',
        credit: CANADA,
        region: 'canada',
        bbox: [-79.402, 44.892, -79.373, 44.915],
        within: 'Muskoka Bay Club',
        pars: { 14: 5, 18: 4 }, // Swapped in the map data; the scorecard has them this way round
        horizon: true,
        trees: 'surface'
    },
    {
        id: 'fife-old-links',
        name: 'Fife Old Links',
        location: 'Fife, Scotland',
        blurb: 'Shared fairways, double greens, gorse and a burn to cross.',
        theme: 'oldLinks',
        credit: SCOTLAND,
        region: 'scotland',
        bbox: [-2.831, 56.340, -2.797, 56.364],
        within: 'Old Course',
        pick: tags => !tags['golf:course:name'],
        sea: 1.9,
        horizon: true,
        trees: 'surface',
        shrubs: true
    },
    {
        id: 'dublin-strand',
        name: 'Dublin Strand',
        location: 'Dublin, Ireland',
        blurb: 'Low dunes on a narrow spit, with the sea on both sides.',
        theme: 'irishLinks',
        credit: IRELAND,
        region: 'ireland',
        bbox: [-6.132, 53.397, -6.109, 53.417],
        within: 'Portmarnock Golf Club',
        sea: 0,
        horizon: true,
        trees: 'surface'
    }
];
