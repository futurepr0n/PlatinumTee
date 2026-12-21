const DRIVER_CLUBS = new Set(['driver', 'wood3', 'hybrid']);

export function clubKind(club) {
    if (typeof club !== 'string' || club.length === 0) return null;
    if (club === 'putter') return 'putt';
    return DRIVER_CLUBS.has(club) ? 'driver' : 'iron';
}
