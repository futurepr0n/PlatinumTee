"""Prepares elevation outside the USA in the form build.mjs reads.

Usage: uv run --no-project --python 3.12 --with rasterio python tools/course-builder/fetch_lidar.py <id> <canada|scotland|ireland|satellite> <west,south,east,north>
Writes <id>.dem.tif, <id>.far.tif, <id>.horizon.tif and, where a surface model exists, <id>.dsm.tif to .cache
"""
import json
import math
import pathlib
import sys
import urllib.parse
import urllib.request

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_bounds
from rasterio.warp import reproject, transform_bounds

CACHE = pathlib.Path(__file__).parent / '.cache'
METRES_PER_DEGREE = 111320
FAR_PAD, HORIZON_PAD = 0.022, 0.25
VOID = -9999.0
STAC = 'https://datacube.services.geo.ca/stac/api/collections/hrdem-mosaic-1m/items'
SCOTLAND = 'https://srsp-open-data.s3.eu-west-2.amazonaws.com/lidar'
IRELAND = 'https://gsi.geodata.gov.ie/server/rest/services/Lidar/IE_GSI_LiDAR_Coverage_OPW_NASC_IE26_ITM/MapServer'


def get_json(url):
    with urllib.request.urlopen(url, timeout=40) as response:
        return json.load(response)


def canada(box):
    items = get_json(f"{STAC}?bbox={','.join(map(str, box))}")['features']
    pick = lambda kind: ['/vsicurl/' + item['assets'][kind]['href'] for item in items]
    return pick('dtm'), pick('dsm'), None


def scotland(box):
    # National Grid tiles; newer phases are finer, so they are tried first
    west, south, east, north = transform_bounds('EPSG:4326', 'EPSG:27700', *box)
    found = {'dtm': [], 'dsm': []}
    for e in range(int(west // 5000), int(east // 5000) + 1):
        for n in range(int(south // 5000), int(north // 5000) + 1):
            tile = grid_square(e * 5000, n * 5000)
            quarter = ('N' if n % 2 else 'S') + ('E' if e % 2 else 'W')
            for kind in found:
                names = [f'phase-{p}/{kind}/27700/gridded/{tile}{quarter}_50CM_{kind.upper()}_PHASE{p}.tif' for p in (5, 4, 6, 3)]
                names += [f'phase-{p}/{kind}/27700/gridded/{tile}_1M_{kind.upper()}_PHASE{p}.tif' for p in (2, 1)]
                found[kind] += [f'/vsicurl/{SCOTLAND}/{name}' for name in names if exists(f'{SCOTLAND}/{name}')]
    return found['dtm'], found['dsm'], 'EPSG:27700'


def grid_square(east, north):
    e, n = east // 100000, north // 100000
    first, second = (19 - n) - (19 - n) % 5 + (e + 10) // 5, (19 - n) * 5 % 25 + e % 5
    letter = lambda i: chr(65 + i + (i > 7))
    return f'{letter(first)}{letter(second)}{east % 100000 // 10000}{north % 100000 // 10000}'


def exists(url):
    try:
        return urllib.request.urlopen(urllib.request.Request(url, method='HEAD'), timeout=20).status == 200
    except OSError:
        return False


def ireland(box):
    west, south, east, north = box
    query = urllib.parse.urlencode({
        'geometry': json.dumps({'xmin': west, 'ymin': south, 'xmax': east, 'ymax': north, 'spatialReference': {'wkid': 4326}}),
        'geometryType': 'esriGeometryEnvelope', 'spatialRel': 'esriSpatialRelIntersects', 'returnGeometry': 'false', 'outFields': '*', 'f': 'json'})
    layers = [layer['id'] for layer in get_json(f'{IRELAND}?f=json')['layers'] if not layer.get('subLayerIds')]
    urls = {f['attributes']['DATA_URL'] for i in layers for f in get_json(f'{IRELAND}/{i}/query?{query}').get('features', [])}
    rasters = []
    for url in sorted(urls):
        archive = CACHE / url.rsplit('/', 1)[1]
        if not archive.exists():
            with urllib.request.urlopen(url, timeout=90) as response:
                archive.write_bytes(response.read())
        import zipfile
        names = zipfile.ZipFile(archive).namelist()
        rasters += [f'/vsizip/{archive}/{name}' for name in names if name.lower().endswith(('.tif', '.asc', '.img'))]
    print('Irish rasters:', rasters)
    dtm = [r for r in rasters if 'dsm' not in r.lower()]
    dsm = [r for r in rasters if 'dsm' in r.lower()]
    return dtm, dsm, 'EPSG:2157'


def satellite(box):
    return [], [], None  # No survey: 30 m satellite heights only


def soften(data, metres):
    from scipy.ndimage import gaussian_filter
    return gaussian_filter(data, metres).astype('float32')


def copernicus(box):
    west, south, east, north = box
    urls = []
    for lat in range(math.floor(south), math.floor(north) + 1):
        for lon in range(math.floor(west), math.floor(east) + 1):
            name = f"Copernicus_DSM_COG_10_{'N' if lat >= 0 else 'S'}{abs(lat):02d}_00_{'E' if lon >= 0 else 'W'}{abs(lon):03d}_00_DEM"
            url = f'https://copernicus-dem-30m.s3.amazonaws.com/{name}/{name}.tif'
            if exists(url):  # Tiles that are all sea do not exist
                urls.append('/vsicurl/' + url)
    return urls


def warp(urls, box, width, height, crs=None):
    """The first raster with data wins at every pixel"""
    out = np.full((height, width), VOID, 'float32')
    target = from_bounds(*box, width, height)
    for url in urls:
        if not (out == VOID).any():
            break
        layer = np.full((height, width), VOID, 'float32')
        with rasterio.open(url) as source:
            source_crs = source.crs or crs
            reach = transform_bounds('EPSG:4326', source_crs, *box)
            window = source.window(*reach).intersection(rasterio.windows.Window(0, 0, source.width, source.height)) if overlaps(source.bounds, reach) else None
            if window is None:
                continue
            # Reads at about the target resolution, so overviews keep huge mosaics cheap
            scale = max(1.0, min(window.width / width, window.height / height))
            shape = (max(1, round(window.height / scale)), max(1, round(window.width / scale)))
            data = source.read(1, window=window, out_shape=shape, resampling=Resampling.average).astype('float32')
            nodata = source.nodata
            bad = ~np.isfinite(data) | (data < -500) | (data > 9000)
            if nodata is not None:
                bad |= data == nodata
            data[bad] = VOID
            origin = source.window_transform(window) * rasterio.Affine.scale(window.width / shape[1], window.height / shape[0])
            reproject(data, layer, src_transform=origin, src_crs=source_crs, src_nodata=VOID, dst_transform=target, dst_crs='EPSG:4326', dst_nodata=VOID, resampling=Resampling.bilinear)
        out = np.where(out == VOID, layer, out)
    return out


def overlaps(a, b):
    return a.left < b[2] and a.right > b[0] and a.bottom < b[3] and a.top > b[1]


def save(name, data):
    height, width = data.shape
    with rasterio.open(CACHE / name, 'w', driver='GTiff', width=width, height=height, count=1, dtype='float32', compress='none', BIGTIFF='NO') as out:
        out.write(data, 1)
    print(name, data.shape, 'range', round(float(data[data > VOID].min()), 1), round(float(data.max()), 1), 'void', round(float((data == VOID).mean()), 3))


def main():
    course, region, box = sys.argv[1], sys.argv[2], tuple(map(float, sys.argv[3].split(',')))
    CACHE.mkdir(exist_ok=True)
    west, south, east, north = box
    size = round((east - west) * METRES_PER_DEGREE), round((north - south) * METRES_PER_DEGREE)
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_TIMEOUT='40', GDAL_HTTP_MAX_RETRY='3'):
        wide = (west - HORIZON_PAD * 1.4, south - HORIZON_PAD, east + HORIZON_PAD * 1.4, north + HORIZON_PAD)
        world = copernicus(wide)
        dtm, dsm, crs = {'canada': canada, 'scotland': scotland, 'ireland': ireland, 'satellite': satellite}[region](box)
        ground = warp(dtm, box, *size, crs)
        print('lidar covers', round(float((ground != VOID).mean()), 3))
        surface = warp(dsm, box, *size, crs) if dsm else None
        coarse = warp(world, box, *size)
        if region == 'satellite':
            coarse = soften(coarse, 28)  # Rounds off the 30 m cells, along with trees and roofs
        if surface is not None:
            save(f'{course}.dsm.tif', np.where((surface == VOID) | (ground == VOID), VOID, surface - ground))
        save(f'{course}.dem.tif', np.where(ground == VOID, coarse, ground))
        far = (west - FAR_PAD, south - FAR_PAD, east + FAR_PAD, north + FAR_PAD)
        save(f'{course}.far.tif', warp(world, far, 256, round(256 * (far[3] - far[1]) / (far[2] - far[0]))))
        save(f'{course}.horizon.tif', warp(world, wide, 700, round(700 * (wide[3] - wide[1]) / (wide[2] - wide[0]))))


if __name__ == "__main__":
    main()
