// courseMap.js - Draws a whole course as a small map for its card
const SVG = 'http://www.w3.org/2000/svg';
const LAYERS = ['water', 'fairway', 'tee', 'bunker', 'green'];

export function ringsPath(rings) {
    return rings.map(ring => {
        const points = [];
        for (let i = 0; i < ring.length; i += 2) points.push(`${ring[i]} ${ring[i + 1]}`);
        return `M${points.join('L')}Z`;
    }).join('');
}

export function drawCourseMap({ width, height, areas }) {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('aria-hidden', 'true');
    for (const kind of LAYERS) {
        const path = document.createElementNS(SVG, 'path');
        path.setAttribute('class', `map-${kind}`);
        path.setAttribute('fill-rule', 'evenodd');
        path.setAttribute('d', areas[kind].map(ringsPath).join(''));
        svg.appendChild(path);
    }
    return svg;
}
