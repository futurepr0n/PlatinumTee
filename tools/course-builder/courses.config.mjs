// Courses to build. Names are ours: clubs own their own names, so we describe the place instead.
export const COURSES = [
    {
        id: 'cypress-bluff',
        name: 'Cypress Bluff',
        location: 'San Francisco, California',
        blurb: 'Tight, tree-lined holes tumbling across a coastal hillside.',
        theme: 'cypress',
        bbox: [-122.503, 37.700, -122.485, 37.716],
        holeName: /^Lakes (\d+)$/,
        trees: 'imagery'
    },
    {
        id: 'puget-links',
        name: 'Puget Links',
        location: 'Puget Sound, Washington',
        blurb: 'Wide open fescue, huge dunes and long views over the water.',
        theme: 'links',
        bbox: [-122.586, 47.194, -122.564, 47.212],
        trees: 'none'
    }
];
