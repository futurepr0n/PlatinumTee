"""Prepares Cape Town elevation and tree cover from the city's 2 m contours and tree outlines.

Usage: uv run --no-project --python 3.12 --with rasterio --with scipy python tools/course-builder/fetch_capetown.py <id> <west,south,east,north>
"""
import json
import sys
import urllib.parse
import urllib.request

import numpy as np
import rasterio
from rasterio.features import rasterize
from rasterio.transform import from_bounds
from scipy.interpolate import LinearNDInterpolator
from scipy.ndimage import gaussian_filter, zoom

ARGS = sys.argv[1:]
import fetch_lidar as base

CITY = 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services'
COARSE = 3  # metres between heights worked out from the contours, before smoothing
SMOOTH = 5  # metres; takes the creases out along each contour
PAD = 0.002


def features(layer, box):
    found = []
    while True:
        query = urllib.parse.urlencode({'geometry': ','.join(map(str, box)), 'geometryType': 'esriGeometryEnvelope', 'inSR': 4326, 'outSR': 4326,
            'spatialRel': 'esriSpatialRelIntersects', 'outFields': '*', 'orderByFields': 'OBJECTID', 'resultOffset': len(found), 'resultRecordCount': 100 if 'GLM' in layer else 1000,
            'maxAllowableOffset': 0.00001, 'geometryPrecision': 6, 'f': 'json'})  # About 1 m; some contours cross the whole city
        page = base.get_json(f'{CITY}/{layer}/query?{query}')
        if 'error' in page:
            raise SystemExit(page['error'])
        found += page['features']
        if not page['features'] or not page.get('exceededTransferLimit'):
            return found


def ground(box, width, height, coarse):
    west, south, east, north = box
    wide = (west - PAD, south - PAD, east + PAD, north + PAD)
    points, levels = [], []
    for feature in features('GLM_2m/FeatureServer/1', wide):
        for path in feature['geometry']['paths']:
            path = np.array(path)
            steps = np.maximum(1, np.ceil(np.hypot(*np.diff(path, axis=0).T) * base.METRES_PER_DEGREE / 4).astype(int))
            for a, b, n in zip(path[:-1], path[1:], steps):
                line = a + (b - a) * (np.arange(n) / n)[:, None]
                line = line[(line[:, 0] > wide[0]) & (line[:, 0] < wide[2]) & (line[:, 1] > wide[1]) & (line[:, 1] < wide[3])]
                points.append(line)
                levels.append(np.full(len(line), feature['attributes']['ELVT'], float))
    points, levels = np.concatenate(points), np.concatenate(levels)
    print('contour points', len(points), 'levels', levels.min(), levels.max(), flush=True)
    across, down = width // COARSE, height // COARSE
    x = west + (np.arange(across) + 0.5) / across * (east - west)
    y = north - (np.arange(down) + 0.5) / down * (north - south)
    grid = LinearNDInterpolator(points, levels)(*np.meshgrid(x, y))
    # A missing cell spreads when enlarged, which only widens the sea's edge a little
    grid = zoom(grid, (height / down, width / across), order=1, grid_mode=True, mode='nearest')
    missing = np.isnan(grid)
    print('outside the contours', round(float(missing.mean()), 3))
    grid = np.where(missing, np.where(coarse < 1, -3, coarse), grid)
    return gaussian_filter(grid, SMOOTH).astype('float32')


def canopy(box, width, height):
    """City outlines carry no height, so a crown's width sets it"""
    rng, shapes = np.random.default_rng(3), []
    metres = base.METRES_PER_DEGREE ** 2 * np.cos(np.radians(box[1]))
    for feature in features('Tree_Canopies/FeatureServer/' + str(base.get_json(f'{CITY}/Tree_Canopies/FeatureServer?f=json')['layers'][0]['id']), box):
        rings = feature.get('geometry', {}).get('rings', [])
        if not rings:
            continue
        ring = np.array(rings[0])
        area = abs(np.sum(ring[:-1, 0] * ring[1:, 1] - ring[1:, 0] * ring[:-1, 1])) / 2 * metres
        if area > 8:
            shapes.append(({'type': 'Polygon', 'coordinates': rings}, float(np.clip(2.5 + 1.5 * np.sqrt(area / np.pi), 4, 13))))
    print('tree outlines', len(shapes))
    tall = rasterize(shapes, (height, width), transform=from_bounds(*box, width, height), dtype='float32')
    vary = gaussian_filter(rng.standard_normal((height, width)), 4)
    return (tall * np.clip(1 + vary / vary.std() * 0.16, 0.6, 1.4)).astype('float32')


def main():
    course, box = ARGS[0], tuple(map(float, ARGS[1].split(',')))
    base.CACHE.mkdir(exist_ok=True)
    west, south, east, north = box
    width, height = round((east - west) * base.METRES_PER_DEGREE), round((north - south) * base.METRES_PER_DEGREE)
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_TIMEOUT='40', GDAL_HTTP_MAX_RETRY='3'):
        wide = (west - base.HORIZON_PAD * 1.4, south - base.HORIZON_PAD, east + base.HORIZON_PAD * 1.4, north + base.HORIZON_PAD)
        world = base.copernicus(wide)
        coarse = base.warp(world, box, width, height)
        dem = ground(box, width, height, coarse)
        print('mean gap to the satellite heights', round(float(np.mean(dem - coarse)), 2), 'm')
        base.save(f'{course}.dem.tif', dem)
        base.save(f'{course}.dsm.tif', canopy(box, width, height))
        far = (west - base.FAR_PAD, south - base.FAR_PAD, east + base.FAR_PAD, north + base.FAR_PAD)
        base.save(f'{course}.far.tif', base.warp(world, far, 256, round(256 * (far[3] - far[1]) / (far[2] - far[0]))))
        base.save(f'{course}.horizon.tif', base.warp(world, wide, 700, round(700 * (wide[3] - wide[1]) / (wide[2] - wide[0]))))


main()
