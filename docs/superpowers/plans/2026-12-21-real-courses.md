# Real courses and visual overhaul

**Goal** — Play holes shaped like real ones: real fairways, greens, bunkers and elevation, drawn well enough to look like golf. Everyone in a session sees the same hole.

**Verdict** — Feasible with open data and the current Three.js and Node stack. Data quality varies a lot by course, so choose courses by their mapping, not their fame. Prove one hole before building the rest.

## Status

Built on `feat/courses-enhancement`, not released. Try it with `PLATINUMTEE_LAN_QR=1 npm start` and open http://localhost:8000.

- **Two courses, 36 holes:** Cypress Bluff (the Lakes holes at Olympic) and Puget Links (Chambers Bay). Chambers Bay replaced Augusta Municipal because every hole there is fully mapped.
- **Rebuild:** `node tools/course-builder/build.mjs`. Downloads are cached in `tools/course-builder/.cache`.
- **Map service trap:** elevation and imagery requests must use pixels that are square in degrees. Otherwise the service widens the box and the ground no longer lines up with the map. A test on the slope at every pin guards this.

- **Nine more courses, 198 holes in all:** five in the USA, two in Canada, one each in Scotland and Ireland. Sources and licences are in `courses/CREDITS.md`.
- **Outside the USA:** run `fetch_lidar.py` (needs `uv`) before `build.mjs`. It also gives measured tree heights.

Still open: frame rate on phones is unmeasured, and the OpenStreetMap attribution guideline and NAIP terms still need reading before release.

## What the data offers

Checked on 2026-12-21 with live requests.

| Source | Olympic Club area, San Francisco | Augusta Municipal ("The Patch"), Georgia |
| --- | --- | --- |
| OpenStreetMap | 45 hole lines, 51 greens, 43 fairways, 171 bunkers, 184 tees, 45 pins. Par on the Lakes and Cliffs holes, missing on the Ocean holes. Only 2 individual trees. | 27 hole lines with par. **No greens, fairways, bunkers or tees.** |
| USGS 1 m elevation (3DEP) | Listed | Listed (2018 and 2019 surveys) |
| USGS aerial imagery (NAIP) | Downloaded; greens, bunkers and tree lines are clearly visible | Downloaded |

So Olympic can be built from data. Augusta Municipal needs its greens, fairways, bunkers and tees traced from imagery first, ideally contributed back to OpenStreetMap.

## Licensing and naming

- **OpenStreetMap (ODbL):** show "© OpenStreetMap contributors", linked to openstreetmap.org/copyright. Treat our processed course files as a derived database: publish them, and the script that makes them, under ODbL. The code licence is unaffected. Read the OSMF attribution guideline for games before release.
- **USGS:** The National Map data is public domain; credit "U.S. Geological Survey, National Geospatial Program". The page we read does not name 3DEP or NAIP, so confirm both before release.
- **Names:** clubs own their names and logos. Use our own course names with a location, no club branding, and no claim of affiliation.
- **Our own work:** use the open data directly. Do not copy models, textures, interface or course files from desktopgolf.app or any other game.

## Design

1. **Offline builder.** `tools/course-builder/` downloads one course, reprojects it to local metres, cuts it into holes and writes small static files: a height grid, surface polygons, tree positions, tee, pin and par. The game never calls map services while playing.
2. **Hole frame.** Rotate each hole so the tee is at the origin and the first leg runs down -z, as today. Keep 1 unit = 2 yards. Existing aim, camera and turn code then still works. Doglegs need an aim target on the hole line, not only the pin.
3. **One terrain interface.** `getTerrainHeightAt` and `getSurfaceAt` keep their signatures. Behind them, real holes read the height grid and polygons and generated holes keep the seed. Physics, host and watchers stay shared.
4. **Sessions.** `game:hole` carries a course id and hole number, or a seed. Watchers load the same static file.
5. **Look.** Terrain mesh with blended textures per surface, mowing stripes, bunker edges, water, instanced trees, distance haze, better sky and shadows. Quality levels for phones. Use only textures we make or that are CC0.

## Physics that must change with it

- **Slopes do nothing today.** The ball sits on the ground height but does not roll downhill or bounce off a slope. Real greens and fairways need surface normals.
- **The putter reaches 7.8 yards.** Real greens need roughly 40. Retune it and re-measure the club table.
- **New surfaces:** rough, tee, water with a drop and penalty, and out of bounds.
- **Lidar does not capture a green's fine contours reliably.** Smooth the grid on greens so putts do not jitter.

## Order

- [x] **1. One-hole prototype.** Build one Lakes hole behind `?course=`. Real terrain, polygons and trees with the new look. Compare it side by side with the aerial image. *Stop here if it does not look clearly better or drops below 30 fps on the test phone.*
- [x] **2. Visual overhaul for generated holes.** Apply the same terrain, textures, trees and sky to today's random holes, so every mode improves.
- [x] **3. Physics.** Slopes, putter, rough, water and out of bounds, each with tests. Re-measure clubs.
- [x] **4. Full course and course picker.** Eighteen holes, 9 or 18 hole rounds, picker for solo and captain, credits screen, session support.
- [ ] **5. More courses.** Score candidates by mapped greens, fairways and bunkers. Trace Augusta Municipal if wanted.

## Risks

| Risk | Handling |
| --- | --- |
| Trees are barely mapped | Derive canopy from USGS lidar points or from imagery, then place instanced trees |
| Phones run the watch view during play | Lower quality level, smaller grid, existing pause during swings |
| Download size | Budget 1 MB per hole, loaded one hole at a time |
| Map server limits | The builder caches downloads. Overpass returned 502 during this check; the OpenStreetMap API worked. |
