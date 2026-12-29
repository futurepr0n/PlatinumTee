# PlatinumTee graphics audit

Baseline `2091354` on `feat/supergfx`. References use the working tree with SuperGFX added.
Paths under `js/` omit that prefix. Measurements below use the coordinator's remote Chrome
on the local test server. Visual judgments refer to the named captures. Costs in the ranking are estimates
unless measured in the tables. No external assets or live weather were used.

## What ships on screen

- The 20 choices comprise 19 mapped courses with 18 holes each and generated Open Country.
  See `tests/courses/realCourses.test.mjs:16–19`, `courses/roundOptions.js:7–13` and `courses/generatedHole.js:31–77`.
- The solo and host paths share a renderer. Watch and the menu each create their own renderer, look,
  switch and resolution controller. All redraw via the same course module.
  See `main.js:47–52,65–70`, `gameManager.js:421–429`, `watch/WatchView.js:50–69,161–169`,
  `ui/CourseStage.js:21–31,45–61,125–129` and `course.js:69–83`.
- All looks keep the terrain grid, skirt, surface mask, pole, cup, flag and weather.
  A switch rebuilds the view over the same hole. Collision trees are built separately when showing a hole.
  See `courses/HoleView.js:79–117,125–151,389–421`, `courses/HoleModel.js:40–63`,
  `courses/surfaceMask.js:77–93`, `course.js:76–83,119–125` and `courses/TreeColliders.js:24–39`.
- Detail is a second control. Coarse pointers and TV detection normally select low detail.
  Watch also checks touch points. Low detail skips far trees, 3D grass and renderer shadows.
  Rain drops fall from 3,200 to 900 and snow particles from 2,600 to 800 at full intensity.
  See `sceneSetup.js:17–22,34–39`, `main.js:65–70`, `watch/WatchView.js:19–21,49–52`,
  `courses/HoleView.js:84–86,109,265,355–373` and `weather/Precipitation.js:4–6,58–67`.

| Look | Geometry and materials | Lighting and frame cost |
| --- | --- | --- |
| Light | Forces low detail. Lambert ground with three texture reads, no bump, flat Lambert water. Simplest tree cards. Outer stands beyond 30 units from play appear within 45 units of a tracked point. Four skyline rows. | Hemisphere and directional light, fog, one three-octave cloud field, no shadow caster light, no glow. Ratio capped at 1. |
| Original | Standard ground with procedural cut, rock, sand, path and bump. Ripple normals on water. Lambert trees in cullable near stands. Twelve skyline rows. Full detail adds 15,000 six-blade tufts and far trees. | Hemisphere and directional light, fog, two five-octave cloud fields. Full detail uses 2048² PCF shadows over 96 units. No glow. Ratio capped at 1.25. |
| Enhanced | Same ground function and blade count as Original. Adjusted palette, finer Standard trees and leaf transmission. Sea foam and sky reflections, 13 waves or 7 on low detail. | Replaces hemisphere and fog with a baked sky, filtered environment, directional sun and shader haze. Full detail uses 4096² PCF over 160 units and HDR glow. Uses the view's full ratio ceiling. |
| SuperGFX | Enhanced base plus filtered turf, sharper first cut, rake and stone relief. Full detail replaces the grass with 33,000 eight-blade tufts and varies leaf density by stand. Same playable terrain triangles. | Same sky, exposure, shadow target, HDR target and adaptive limits. Adds terrain lighting, ball contact, stronger distance haze, sun scatter, moving leaf shadows and approximate pond reflections. |

Table sources by subsystem

- Surface and grass work — `courses/HoleView.js:153–191,227–247`, `courses/groundShaders.js:55–159`,
  `courses/grass.js:6–36,83–133`, `looks/places.js:63–77`, `looks/superGround.js:45–123`, `looks/superGrass.js:5–104`.
- Trees and skyline — `courses/trees.js:198–220,248–274`, `courses/foliage.js:76–93`,
  `courses/treePlacement.js:43–77`, `courses/HoleView.js:320–387`, `courses/horizon.js:5–15,25–29`.
- Lighting — `sceneSetup.js:34–65`, `sky.js:29–48,76–94`, `looks/Look.js:81–128,179–222,260–286`,
  `looks/shaders.js:4–31`, `looks/terrainLight.js:8–63`, `looks/superTrees.js:1–111`.
- Water, glow and resolution — `looks/water.js:66–120,128–157`, `looks/pond.js:5–59`, `looks/sunGlow.js:5–48`, `looks/glow.js:5–32,39–61`,
  `adaptiveResolution.js:2–16,51–62`, `main.js:51–52`, `ui/CourseStage.js:21–23`, `watch/WatchView.js:49–52`.

## Where the time and memory go

- Setup includes polygon rasterization and two rounds of separable blur even on Light. A full 2048²
  RGBA8 mask would be 16 MiB before mips. Actual dimensions follow bounds at 0.25 units per pixel.
  See `courses/surfaceMask.js:2–5,58–93` and `courses/HoleView.js:145–151`.
- Enhanced and SuperGFX bake again when theme or sky changes, then run PMREM. A 4096 × 2048
  RGBA16F sky is 64 MiB before mips, roughly 85 MiB with them. Low detail halves both axes.
  These estimates exclude PMREM, driver overhead and temporary targets.
  See `looks/Look.js:13,198–213,226–231` and `looks/skyBake.js:19–52,88–115`.
- At 1920 × 1080 a single RGBA16F colour plane costs about 15.8 MiB. Glow requests four samples,
  a mip chain and a fullscreen pass with 17 colour lookups per output pixel. SuperGFX adds ten near
  the projected sun (`looks/sunGlow.js:5–21`). Low detail bypasses this pass.
  Doubling pixel ratio quadruples pixel count. Shadow dimensions stay fixed when ratio drops.
  See `looks/glow.js:5–32,39–61`, `looks/Look.js:122–125,151–160,279–286` and `adaptiveResolution.js:135–140`.
- The ball already uses a physical clearcoat material, a 48 × 32 sphere and shared 1024 × 512 colour
  and normal maps with 336 dimples. Rebuilding it ranks below improving the ground around it.
  See `sceneSetup.js:74–79` and `effects/ballSkin.js:4–8,18–24,48–63`.

### Measured scene work

Node 25.2.1, local Three.js, full detail, visible HoleView meshes before frustum culling.
SuperGFX detail selected six units behind the tee. Light counted before revealing distant stands.
Counted index or position count divided by three, multiplied by instance count. Includes grass even when
its shader collapses blades. Excludes external sky, game objects, shadow pass, postprocessing and particles.
Light's initially hidden outer stands are excluded. Georgia used rain with elevation 9°, other rows used course light.

| Hole | Light triangles | Original | Enhanced | SuperGFX | Enhanced tree triangles |
| --- | ---: | ---: | ---: | ---: | ---: |
| Muskoka Rock 10 | 114,862 | 677,534 | 1,255,340 | 1,433,576 | 1,081,750 |
| Fife Old Links 4 | 51,246 | 174,686 | 188,486 | 369,258 | 27,176 |
| Maui Ridge 18 | 86,114 | 308,104 | 427,388 | 643,358 | 243,970 |
| Carmel Cliffs 7 | 21,197 | 111,531 | 111,943 | 285,685 | 746 |
| Georgia Pines 1, rain | 50,044 | 185,734 | 251,244 | 457,534 | 115,732 |

- Muskoka 10 tree-only simulation used Three's 60° camera at 16 by 9, six units behind and three above
  the tee or pin, looking along −Z toward a point 30 ahead and one above. Shadow camera followed the
  same focus with the course sun at distance 150. Counted meshes passing Three's frustum tests.
  Enhanced submitted 1,081,750 camera triangles in 16 groups and 634,966 shadow triangles in eight.
  SuperGFX at the tee gave 1,039,616 in 184 and 602,208 in 91 respectively. At the pin it gave
  602,804 in 72 and 702,696 in 90. At mid-flight height 28 it gave 947,476 in 140 and 887,406 in 123.
  More draw calls and shadow triangles can outweigh the savings from distant crowns.
- For the five rows, hashes of visible geometry attributes, instance matrices/colours, selected material
  and shadow flags and material-hook shader sources matched the baseline for all three legacy looks.
  A separate check compares ground indices, pin transforms and every tree matrix between Enhanced
  and SuperGFX on Muskoka 10 (`tests/looks/superCourse.test.mjs:58–84`). Pixel parity remains unverified.

### Browser measurements

Chrome WebGL2, ANGLE Metal, AMD Radeon Pro 5500M. Each pair used the same solo tee and course settings
on localhost. The supplied `pairs-remote.mjs` waited 5.5 s and forced 1920 × 1080 at pixel ratio 1.
It held the scene still, warmed up with two draws, then timed four trials of one draw and five draws.
Each batch ended with a one-pixel readback. Figures use the second fastest (five minus one) / 4.
This estimates render throughput, excluding game updates, adaptive changes and loading.
Wind, flags, water and particles can differ between loads. Both runs used the same browser and helper, with no errors in the page logs.

| Hole and conditions | First Enhanced ms | First SuperGFX ms | Ratio | Repeat Enhanced ms | Repeat SuperGFX ms | Ratio |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Muskoka Rock 10 | 99.2 | 114.3 | 1.15× | 11.4 | 15.0 | 1.32× |
| Fife Old Links 4 | 43.0 | 56.7 | 1.32× | 5.2 | 7.7 | 1.48× |
| Maui Ridge 18 | 63.8 | 87.3 | 1.37× | 7.5 | 10.3 | 1.37× |
| Carmel Cliffs 7, rain at sunset | 38.9 | 50.1 | 1.29× | 4.4 | 5.8 | 1.32× |
| Glen Abbey 4, clear midday | 66.1 | 87.6 | 1.33× | 8.6 | 10.9 | 1.27× |
| Athabasca Pines 10, clear sunset | 65.0 | 83.4 | 1.28× | 7.7 | 11.4 | 1.48× |

Both passes stayed inside the 1.6× relative budget. The first pass missed 33.3 ms at full resolution even in Enhanced. The repeat followed the
performance change described below. Do not compare different holes across passes.

- Files in the coordinator's scratch folder follow `pair-<course>-{enhanced,super}.png`. The first three
  use the course sky. The custom dusk preset is `sunset`. `dusk` silently selects afternoon
  (`weather/sun.js:31–45`, `weather/conditions.js:23–37`). Both clear tests use 5 mph from W.
- In separate solo runs at the same viewport, measured 349 successive gaps at entry to `Look.render`
  using `performance.now()`, with adaptation running. At the 1152 × 648 floor, Fife had 178 SuperGFX
  samples averaging 32.2 ms (p95 33.1 ms). In a previous build with larger tree groups, the same
  procedure on Muskoka produced 135 SuperGFX gaps at the floor averaging 76.9 ms before falling
  back to Enhanced. That build used groups of up to 70 and 110 trees, now 28 and 78
  (`looks/superTrees.js:4–18`).
- During the final Muskoka adaptive run, frame gaps dropped abruptly from a median 118.2 ms at
  1920 × 1080 to 16.7 ms at 1387 × 780. A fresh load stayed at 1920 × 1080 for all 349 gaps
  with a 17.6 ms mean, 17.2 median and 20.0 p95. The page was visible, the renderer still reported
  the 5500M, no context loss was detected and `adapt-last.png` showed the complete scene.
  Both tiers sped up on repeat. The cause of the change in machine performance is unknown.
- Visual checks on Muskoka used a classic drive (`flight-*.png`) and a staged ball six units from the
  hole with the putting camera (`putt-*.png`, `cup-*.png`). The ball, tracer, flag and arrow were distinct.
  A straight arrow can overlay the cup in either mode. Hiding it and lifting the flag exposed the cup
  with no grass over it (`sceneSetup.js:127–162`, `camera.js:113–134`). Flight frames are independent shots.
  A staged Fife ball in rough stayed visible in 30 mph wind (`rough-super.png`).
- The Maui pair shows a diagonal seam in the upper right sky in both looks. Cause unverified.
  Athabasca shows a sun streak in the pond below a distant ridge. The bank model stops inside the
  hole grid and does not test the distant skyline (`looks/pond.js:32–51`, `courses/horizon.js:25–36`).

## Selection, feedback and defects

- The URL overrides storage and persists a valid manual choice. Auto uses a GPU-specific measurement
  for three days. A fresh desktop can start Enhanced. Software, TV or touch start Original.
  Only TVs probe upwards from Original. See `looks/preference.js:2–9,24–74`, `looks/Look.js:55–64`,
  `looks/benchmark.js:33–49` and `looks/LookSwitch.js:28–58`.
- The startup benchmark synchronizes via a one-pixel readback, skips one warm-up and uses the **best**
  of up to four draws. Enhanced above 48 ms retries Original. Original above 24 ms drops to Light.
  A TV probe can accept Enhanced through 28 ms. The HTTP button counts frames over about a second.
  Neither reports sustained percentiles or the active pixel ratio. See `looks/benchmark.js:5–49`
  and `looks/LookSwitch.js:14–16,81–96`.
- Adaptive resolution samples 45 frames on rich looks, drops above 23 ms and bottoms at 60% of the
  starting ratio. Three rounds above 42 ms there, or twelve consecutive visible gaps above 250 ms,
  signal struggle. A steady 35–42 ms at the floor can miss 30 fps without triggering a downgrade.
  See `adaptiveResolution.js:2–16,51–93,125–140`.
- **Stale device hint.** `startsLight` reads cached tier without matching the GPU, while the later look
  selection checks the GPU. After a GPU swap the game can start without canvas antialiasing even when
  the measurement is discarded. See `looks/preference.js:60–68` and `main.js:65–70`.
- **Stationary leaf shadows.** Enhanced moves cards and adjusts alpha coverage only in the visible
  material. Three's default shadow path copies map and alpha test without those hooks. Enhanced crowns
  and trunks also cast without receiving. See `courses/trees.js:228–264`, `courses/HoleView.js:355–365`
  and `node_modules/three/src/renderers/webgl/WebGLShadowMap.js:422–483`.
- **Portability risk.** Sky ground blending uses reversed `smoothstep` edges, whose result is undefined
  in GLSL. Driver behaviour here is unverified. See `looks/skyBake.js:55`.
- **Memory lifetime.** Returning from rich to plain clears the GPU targets but leaves the old sky texture
  referenced by the uniform until the next bake. Shared geometry and foliage caches intentionally persist.
  See `looks/Look.js:131–134,184–193,205–209`, `courses/HoleView.js:410–421` and `courses/foliage.js:76–93`.
  GPU memory growth was not measured. Legacy behaviour remains unchanged.

## Ranked improvements

Ranked by visibility from play and expected cost. SuperGFX implements the first five.

| Rank | Problem and change | Expected gain | Cost and risk |
| --- | --- | --- | --- |
| 1 | Sparse isolated rough on Fife and Maui, bare mown surfaces. Use two overlapping patches, thinning by distance with a short first cut. `courses/grass.js:7–32,88–111`, `looks/superGrass.js:5–104` | High across the whole foreground | 264k vs 90k blade triangles before shader rejection. Medium risk of shimmer and visible patch transitions. |
| 2 | Soft tee edges on Muskoka and blurry putting surface in the cup pair. Enhanced uses level-zero noise, blurred masks and 0.05 green bump. Add filtered grass strokes, sharper edges, directional stripes, rake marks and ball contact. `courses/groundShaders.js:20–27,72–76,108–130`, `looks/superGround.js:9–103` | High on tees and putts | Two turf reads and about 341 KiB with mips. Medium risk of repeating grain. |
| 3 | Large bright cards on Maui, inconsistent shadows on Muskoka. Split nearby sprays, thin distant foliage, light the upper canopy and share wind and alpha with depth. `courses/trees.js:228–264`, `looks/superTrees.js:4–111`, `courses/HoleView.js:355–386` | High in woodland and flight | More groups, wind math and shadow filtering. Medium risk of visible switches. Palms retain their bent strips. |
| 4 | Blotchy Fife path and coarse Muskoka rock. Add filtered crushed stone and seams at two scales. `courses/groundShaders.js:83–90,104–109`, `looks/gravel.js:4–41`, `looks/superGround.js:72–80` | High beside paths | Two reads and about 341 KiB with mips. Low risk of tiling. |
| 5 | Fixed ground shade ignores sun direction. Glen Abbey's pond uses noise for banks. Add hill shadows, hollows, cloud shade, directional glow, depth haze and pond silhouettes. `courses/HoleView.js:58–72,181–184`, `looks/terrainLight.js:8–63`, `looks/Look.js:179–182`, `looks/sunGlow.js:5–48`, `looks/water.js:91–98`, `looks/pond.js:5–59` | High near water and low sun | Two bytes per grid point plus eight on pond holes. Up to 36 steps per pond pixel. Medium risk of missed banks and light bleeding over silhouettes. |
| 6 | Display ratio and sustained median and p95 frame time alongside local fps. `looks/LookSwitch.js:81–96`, `adaptiveResolution.js:65–93` | Indirect gain through better tuning | Low cost with bounded samples. Low risk if kept local. |

## SuperGFX boundaries and remaining checks

- Manual button or `?graphics=super` only. Saved automatic choices exclude it on read and write.
  Missing capabilities or a shader error step back to Enhanced, then Original if HDR is unavailable.
  Slow play saves Enhanced as the manual choice. Existing manual tiers stay fixed.
  See `looks/preference.js:2–3,25–32,43–55`, `looks/Look.js:96–113,163–182,279–292`,
  `looks/LookSwitch.js:61–89` and `tests/looks/super.test.mjs:22–107`.
- Cloud shade is stationary and scaled by weather. Pond trees are height envelopes with a shared tint,
  excluding landmarks, distant stands and individual leaves. See `looks/terrainLight.js:46–63` and
  `looks/pond.js:5–59`. Contact follows the focused ball. Blades clear the cup and up to four watched balls.
  See `gameManager.js:424`, `watch/WatchView.js:162–165`, `looks/superGrass.js:32–47,83–89`,
  `courses/HoleView.js:251–255` and `server/RoomRegistry.js:1–35`.
- Node smoke run built, ticked and disposed 342 mapped holes and one generated hole, rotating the seven
  weather presets and six times, alternating calm and 30 mph. Checked shader hook output for missing
  chunks, unbalanced braces and invalid numeric text. Each hole saw one combination.
- On localhost, the Cypress Bluff menu and a two-player Fife host and spectator rendered SuperGFX.
  Cycled the watch button through Auto, Light, Original, Enhanced and SuperGFX. No logged errors
  (`check-menu.png`, `check-host.png`, `check-watch.png`, `check-resumed.png`, 1200 × 720).
- Unverified on a strong desktop at 60 fps, TVs, real live weather, every weather and course combination,
  prolonged play or driver memory pressure. Next profile the shadow pass and alpha overdraw separately
  on wooded holes, then test cheaper distant casters and measure moving-camera p95 and visible transitions.
