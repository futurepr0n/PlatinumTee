// countryFlag.js - Small drawn flags; flag emoji are missing on Windows and many TVs
const COUNTRY_OF = Object.freeze({
    California: 'us', Washington: 'us', Florida: 'us', Wisconsin: 'us', Hawaii: 'us', Georgia: 'us',
    Canada: 'ca', Ontario: 'ca',
    'Cape Town': 'za', 'Western Cape': 'za',
    Scotland: 'scotland',
    Ireland: 'ie'
});

const stars = Array.from({ length: 20 }, (_, i) => `<circle cx="${6 + (i % 5) * 7}" cy="${5 + Math.floor(i / 5) * 7.5}" r="1.5"/>`).join('');
const stripes = [0, 2, 4, 6, 8, 10, 12].map(i => `<path d="M0 ${(i + 0.5) * 60 / 13}H90"/>`).join('');

// Each is 90 by 60
const FLAGS = Object.freeze({
    us: { name: 'United States', art: `<path fill="#fff" d="M0 0h90v60H0z"/><g stroke="#b22234" stroke-width="4.62">${stripes}</g><path fill="#3c3b6e" d="M0 0h40v32.3H0z"/><g fill="#fff">${stars}</g>` },
    ca: { name: 'Canada', art: '<path fill="#d80621" d="M0 0h90v60H0z"/><path fill="#fff" d="M22 0h46v60H22z"/><path fill="#d80621" transform="translate(45 30) scale(.0105)" d="m-90 2030 45-863a95 95 0 0 0-111-98l-859 151 116-320a65 65 0 0 0-20-73l-941-762 212-99a65 65 0 0 0 34-79l-186-572 542 115a65 65 0 0 0 73-38l105-247 423 454a65 65 0 0 0 111-57l-204-1052 327 189a65 65 0 0 0 91-27l332-652 332 652a65 65 0 0 0 91 27l327-189-204 1052a65 65 0 0 0 111 57l423-454 105 247a65 65 0 0 0 73 38l542-115-186 572a65 65 0 0 0 34 79l212 99-941 762a65 65 0 0 0-20 73l116 320-859-151a95 95 0 0 0-111 98l45 863z"/>' },
    za: { name: 'South Africa', art: '<path fill="#e03c31" d="M0 0h90v30H0z"/><path fill="#001489" d="M0 30h90v30H0z"/><path fill="none" stroke="#fff" stroke-width="20" d="M0 0l45 30h45M0 60l45-30"/><path fill="#ffb81c" d="M0 0l45 30L0 60z"/><path fill="none" stroke="#007749" stroke-width="12" d="M0 0l45 30h45M0 60l45-30"/><path d="M0 12l27 18L0 48z"/>' },
    scotland: { name: 'Scotland', art: '<path fill="#005eb8" d="M0 0h90v60H0z"/><path stroke="#fff" stroke-width="12" d="M0 0l90 60M90 0L0 60"/>' },
    ie: { name: 'Ireland', art: '<path fill="#169b62" d="M0 0h30v60H0z"/><path fill="#fff" d="M30 0h30v60H30z"/><path fill="#ff883e" d="M60 0h30v60H60z"/>' }
});

/**
 * @param {string} location - For example "Oakville, Ontario"; the part after the last comma decides
 * @returns {Object|null} {name, svg}, or null for a place without a flag
 */
export function flagFor(location) {
    const flag = FLAGS[COUNTRY_OF[location.split(',').at(-1).trim()]];
    return flag ? { name: flag.name, svg: `<svg viewBox="0 0 90 60" role="img" aria-label="${flag.name}">${flag.art}</svg>` } : null;
}
