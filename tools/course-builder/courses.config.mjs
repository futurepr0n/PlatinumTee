// Courses to build. Names are ours: clubs own their own names, so we describe the place instead.
// sea: water level in metres. trees: 'imagery' (US photos), 'surface' (measured heights) or 'none'.
const CANADA = 'Natural Resources Canada (Open Government Licence – Canada), Copernicus DEM';
const SCOTLAND = 'Scottish Government LiDAR (Open Government Licence v3.0), Copernicus DEM';
const IRELAND = 'Geological Survey Ireland & the Office of Public Works (CC BY 4.0), Copernicus DEM';
const CAPE_TOWN = 'City of Cape Town open data, Copernicus DEM';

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
        id: 'glen-abbey',
        name: 'Abbey Valley',
        location: 'Oakville, Ontario',
        blurb: 'Championship parkland that drops into a wooded river valley.',
        theme: 'riverValley',
        credit: CANADA,
        region: 'canada',
        bbox: [-79.7265, 43.4460, -79.7075, 43.4595],
        within: 'Glen Abbey',
        horizon: true,
        trees: 'surface'
    },
    {
        id: 'table-bay-links',
        name: 'Table Bay Links',
        location: 'Melkbosstrand, Cape Town',
        blurb: 'Windswept dunes with Table Mountain standing across the bay.',
        theme: 'capeLinks',
        credit: CAPE_TOWN,
        region: 'capetown', // Prepared by fetch_capetown.py
        bbox: [18.4360, -33.7565, 18.4585, -33.7295],
        within: 'Atlantic Beach Links',
        sea: 0,
        horizon: true,
        trees: 'surface'
    },
    {
        id: 'old-cape',
        name: 'Old Cape',
        location: 'Wynberg, Cape Town',
        blurb: 'Flat, historic parkland under the back of Table Mountain.',
        theme: 'capeParkland',
        credit: CAPE_TOWN,
        region: 'capetown', // Prepared by fetch_capetown.py
        bbox: [18.4800, -34.0285, 18.4975, -34.0095],
        within: 'Royal Cape Golf Club',
        horizon: true,
        trees: 'surface'
    },
    {
        id: 'helderberg-estate',
        name: 'Helderberg Estate',
        location: 'Somerset West, Western Cape',
        blurb: 'Fairways climbing toward the Helderberg peaks.',
        theme: 'winelands',
        credit: CAPE_TOWN,
        region: 'capetown', // Prepared by fetch_capetown.py
        bbox: [18.8730, -34.0795, 18.8920, -34.0515],
        within: 'Erinvale Estate',
        horizon: true,
        trees: 'surface'
    },
    {
        id: 'tygerberg-hills',
        name: 'Tygerberg Hills',
        location: 'Durbanville, Western Cape',
        blurb: 'Rolling parkland in the hills north of the city.',
        theme: 'capeParkland',
        credit: CAPE_TOWN,
        region: 'capetown', // Prepared by fetch_capetown.py
        bbox: [18.6510, -33.8455, 18.6700, -33.8295],
        within: 'Durbanville Golf Club',
        horizon: true,
        trees: 'surface'
    },
    {
        id: 'berg-river-valley',
        name: 'Berg River Valley',
        location: 'Paarl, Western Cape',
        blurb: 'Lakeside parkland among the vineyards, ringed by mountains.',
        theme: 'winelands',
        credit: 'Copernicus DEM',
        region: 'satellite', // No survey here: 30 m heights
        bbox: [18.9650, -33.8330, 18.9930, -33.8110],
        within: 'Pearl Valley',
        reversed: [5, 6, 12, 13, 14, 15, 16], // Drawn from green to tee, judged by mapped tees and the walk between holes
        estimate: true, // The map has every hole line but not every green and fairway yet
        pars: { 1: 4, 2: 4, 3: 3, 4: 5, 5: 4, 6: 3, 7: 4, 8: 4, 9: 5, 10: 4, 11: 4, 12: 5, 13: 3, 14: 5, 15: 4, 16: 4, 17: 3, 18: 4 }, // From length; the map has none
        horizon: true,
        trees: 'none'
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
