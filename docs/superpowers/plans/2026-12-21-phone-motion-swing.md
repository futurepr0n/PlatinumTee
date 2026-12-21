# Phone swing controls and shared sessions for PlatinumTee

**Goal** — Up to four people join one PlatinumTee session from any browser by scanning a QR code. Each player picks how they swing: Classic meter, Trackball swipe, Motion Arcade or Motion Pro. A small, comfortable motion swing should launch one ball as the player's hands pass the imaginary ball. Putts, iron shots and drives each have their own calibration. Anyone who joins without a name watches as a spectator. Picking up the phone should cost zero strokes.

**Recommendation** — Port the motion pipeline from the putt game instead of designing a recognizer from scratch. It already ships sensor adapters, apex and crossing detection, guided calibration with an on-screen demo, and Arcade and Pro schemes. Extend it from one swing kind (putting) to three: Driver, Iron and Putting. Build the session work (landing page, QR join, captain start, spectators, input picker) first, because Classic and Trackball players benefit from it without any sensor work. Fix club selection alongside, so a player who reaches full power can trust the result. Keep Swipe available as a fallback throughout.

**Architecture** — The host screen stays authoritative for turns, club, physics and score. Phones and browsers recognize input locally and send one normalized shot through the existing WebSocket room. The relay server owns room membership: player slots, the captain and spectators. This fits the existing browser ES modules, Three.js, Node, `ws` and `node:test` stack.

## What the game does today

On December 21, 2026, the local checkout and production checkout both pointed at `6ddc4fc`. Both phone controllers implement **touch input only**. The [multiplayer plan](2026-10-08-multiplayer-rooms.md#follow-up-plans-not-in-this-plan) lists device motion as future work. There are no phone sensor traces or measured swing detection results in this review.

| Stage | Finding | Consequence for the player |
| --- | --- | --- |
| Capture | [controller.html](../../../controller.html) and [controller.js](../../../js/controller/controller.js) collect pointer coordinates until release. Invalid swipes silently disappear. | Moving the phone alone cannot strike the ball. Motion needs an explicit ready cue and a reason when no shot fires. |
| Interpretation | [TrackballGesture.js](../../../js/shotControls/TrackballGesture.js) combines forward pixels, swipe speed and pullback with a 2.25 multiplier. Straight 200 ms flicks of 90, 120 and 150 px gave 79%, 100% and 100% power in a local probe. | The touch scale saturates early. Converting acceleration into fake pixels would discard differences in effort and tie impact to release. |
| Turn handling | [ControllerClient.js](../../../js/controller/ControllerClient.js) predicts flight immediately. Any game update clears the pending shot. After 2 seconds without one it restores the old turn. [The relay](../../../server/index.js) has a 500 ms cooldown. | A roster update or timeout can make the phone look ready again. Neither tells the player whether a specific strike counted. |
| Host | [HostSession.js](../../../js/net/HostSession.js) checks player and phase, sets the source to `remote-phone` and sends phase and standings. It omits club and remaining distance. [GameManager](../../../js/gameManager.js) blocks local gameplay controls while hosting. | The phone cannot distinguish a putt from a drive or compensate for a poor automatic club choice. |
| Launch | The [current host test](../../../tests/net/HostSession.test.mjs) explicitly expects a null intent to fire at zero power. [Game state](../../../js/gameState.js) increments strokes before launch. [Physics](../../../js/physics.js) gives even zero power some velocity. | Reject invalid input before normalization. A failed gesture must never become a zero-power shot. |

### A club mismatch can look like a sensor problem

I ran the current `BallPhysics` to rest with no wind, flat ground and neutral shot shape. The [club catalog](../../../js/clubs.js) and simulated total travel disagree across all nine clubs.

| Club | Listed maximum (yd) | Simulated at 100% (yd) |
| --- | ---: | ---: |
| Driver | 400 | 242.88 |
| 3 Wood | 300 | 202.22 |
| Hybrid | 250 | 165.66 |
| 5 Iron | 200 | 136.64 |
| 7 Iron | 170 | 111.12 |
| 9 Iron | 140 | 87.13 |
| Pitching wedge | 120 | 65.38 |
| Sand wedge | 90 | 45.45 |
| Putter | 45 | 7.81 |

At 30 yards the game recommends a putter and 70% power. That rolled **5.45 yards** in the same test. Increasing motion sensitivity cannot get past the 100% cap. A player might reasonably try swinging harder when the game should have handed them a wedge.

Reproduce from the repository root with `node --input-type=module` and the following input. This is a controlled comparison. Terrain, wind, ball height and spin can change actual outcomes.

```js
import { getAllClubs } from './js/clubs.js'
import { BallPhysics, YARDS_TO_UNITS as u } from './js/physics.js'
import { backspinForClub } from './js/shotShape.js'

function travel(club, yards = club.maxDistance, power = 1) {
  const ball = { position: { x: 0, y: 0.1, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
  const shot = new BallPhysics(ball.position, 0, power, club, undefined,
    { x: 0, y: 0, z: -yards * u }, { side: 0, back: backspinForClub(club, 0) })
  for (let i = 0; i < 1000; i++) {
    if (!shot.update(ball, null)) return (-ball.position.z / u).toFixed(2)
  }
  throw Error('Shot did not settle')
}
const clubs = getAllClubs()
for (const club of Object.values(clubs)) console.log(club.name, travel(club))
console.log('30 yd recommendation', travel(clubs.putter, 30, 0.7))
```

## How a turn should feel

1. **Choose** — Show club, yards remaining and left/right aim buttons. Select Swipe or Swing. Default to Swipe until motion works on this phone.
2. **Set up** — On first use, show a short grip illustration. Use a secure grip, clear space and a compact waist-height arc. Practice twice at comfortable effort with scoring disabled. Offer a shorter seated motion. Never ask for maximum force.
3. **Arm** — Tap Ready once, then settle at the imaginary ball. After a steady hold, play a ready tone and light the host's ball marker if a ready signal is enabled. No finger needs to stay on a button. Cancel remains available.
4. **Strike** — Move back and through the starting position. Play a short local contact sound or optional haptic at recognition. Launch on the host immediately upon acceptance. Follow-through and lowering the phone cannot fire again.
5. **Learn** — Show “76% · Straight” when accepted. If recognition fails, show one actionable cue such as “Hold still before starting” or “Finish through the ball.” No stroke, no automatic retry. Keep the phone usable without watching it during the swing.

## What the putt game already solves

The putt repository (`futurepr0n/putt`, reviewed at `642993c`) ships tested phone motion controls for putting. Its `MOTION_CONTROLS.md` documents the pipeline, and `npm test` runs a 536-line replay suite in `test/motion.js`. The core modules use plain samples and have no dependency on the browser, sockets or Three.js. That makes them portable.

| putt source | What it does | PlatinumTee destination | Change needed |
| --- | --- | --- | --- |
| `public/sensors.js` (67 lines) | Prefers a fresh Gyroscope stream, then DeviceMotion, then rates derived from orientation. Pins one source per attempt. | `js/motion/sensors.js` | Convert to an ES module. Add the secure-context check, the permission flow and the frozen-reading detection from Task 1. |
| `public/motion.js` (166) | Integrates angular rate into a quaternion. Detects apex and forward zero crossing. Latches one result per attempt. Provides `learnSwing`, `learnPose`, `fitGrip` and `stroke`. | `js/motion/Motion.js` | Convert to an ES module. Replace the hard-coded putt normalizers (40° backswing, 208°/s speed) and stillness limits with a per-kind `SWING_KINDS` table. |
| `public/pro.js` (91) | Steering before takeaway, face twist after it, nine-putt axis fit, power anchors | `js/motion/Pro.js` | Make the warm-up and stroke prompts depend on the swing kind. Scale face correction by club (see below). |
| `public/hold.js` (72) | The first pointer owns the hold. Extra fingers are ignored. Cancelling the owning pointer aborts the attempt. | `js/motion/hold.js` | ES module only |
| `public/calibration.js` (261) and the `#calibration` dialog in `controller.html` | Guided steps with high and low tones, a stillness gate, retry and skip, an animated SVG phone demo (pendulum, backswing, twist, mirrored for left hand, reduced-motion fallback), and profile storage | `js/controller/calibration.js`, `controller.html`, `controller.css` | Add Driver and Iron demo animations and step lists. Key profiles by scheme and swing kind. |
| `public/diagnostics.js` and server `diagnostics.js` | Bounded 96-row attempt trace with a server receipt. Up to 24 local captures for JSON export. | `js/controller/diagnostics.js` and a `motion:attempt` relay message | Remains opt-in. Remove room codes, tokens and names before export. |
| Lobby: `index.html` landing, QR on the game screen via `qrcodejs` | Start a game or join one by code. The QR encodes `/controller.html?room=ID`. | `index.html` landing, the host lobby panel and `controller.html` | Use a vendored QR encoder rather than a CDN. Encode the configured public HTTPS origin (see Task 4). |

Port by copying with attribution in the commit message, then convert to ES modules. Bring the matching cases from `test/motion.js` across as `node:test` files before changing behavior. A green suite on unchanged logic proves the port, and later diffs then show only the PlatinumTee changes.

**What does not transfer as-is.** putt was tuned for a pendulum putt of a few dozen degrees. A full swing differs in three ways.

1. **Range.** Backswing rotation and peak angular rate are several times larger. Phone gyroscopes commonly clip around 2000°/s, and a hard swing can saturate them. Coach a compact three-quarter motion. The original constraint still holds: never ask for maximum force.
2. **Grip.** The phone is held in two hands with the wrists hinging, so the dominant rotation axis may not match the putt axis. Each kind learns its own stroke axis.
3. **Face.** A ±12° Pro face correction is fine on a 3-yard putt. On a 250-yard drive it sends the ball roughly 50 yards offline. For full swings, split the delivered face angle into a small start-direction offset and a curve value for the existing [shot shape](../../../js/shotShape.js) system. Cap both per club.

## Calibration matrix

Every motion player can calibrate six profiles: two schemes, each with three swing kinds.

| | **Putting** (putter) | **Iron** (5 iron to sand wedge) | **Driver** (driver, 3 wood, hybrid) |
| --- | --- | --- | --- |
| **Arcade** — set aim with buttons, swing for power | putt's routine unchanged: gentle, normal and firm putt | Half, three-quarter and comfortable full iron swing | Same three strengths as Iron, with a longer takeaway demo |
| **Pro** — one held gesture that steers, swings and squares the face | putt's 13-prompt routine: two backswing rehearsals, left and right twist, then 3 × 3 strokes | Twist prompts shared with Putting if available, then 3 × 3 iron swings | Shared twist prompts, then 3 × 3 driver swings |

- **Club to kind.** Derive the kind from the club the host broadcasts with each turn (Task 3). The phone switches profile automatically and shows the kind on screen ("Driver · Pro").
- **Shared data.** Within one scheme, hand, sensor source and screen angle, the twist axis and rate bias describe the grip, not the club. Learn them once and reuse them across kinds. This shortens Pro Iron and Driver to roughly ten prompts after the first calibration.
- **Calibrate when needed.** Do not force all six routines up front. When a turn hands the player a kind with no profile, offer **Calibrate now** (no stroke is consumed and the turn waits), **Use defaults** (Arcade only; standard power curve, as in putt), or **Swipe this shot**. Pro without a matching profile is not playable, as in putt.
- **Storage.** Key each profile `platinumtee.motion.v1.<scheme>.<kind>.<source>.<hand>.<angle>`. Store the active scheme in `platinumtee.motion.scheme`. If storage fails, keep a tab-only profile, as putt does. Recalibrating one kind never touches the others.
- **Power.** Keep putt's anchor method: the median raw value of each strength group, mapped to 24%, 54% and 90%, with interpolation and a 0–100% clamp. Normalize raw power with per-kind constants measured in Task 1, not putt's fixed 40° and 208°/s. Combined with Task 2, a "normal" iron swing should land near the recommended carry.
- **Visual guide.** Reuse putt's dialog: step title, progress bar, live reading, stillness indicator, tones, and gold-back / green-through arrows mirrored for a left-handed grip. Add `data-kind="iron"` and `data-kind="driver"` SVG animations with a wider arc and a hinge. Keep the reduced-motion static poses.

## Sessions, landing page and roles

**What exists.** [RoomRegistry](../../../server/RoomRegistry.js) already caps rooms at four players. [HostSession](../../../js/net/HostSession.js) runs the lobby and turns, and [TurnManager](../../../js/net/TurnManager.js) orders tee shots and then the player farthest from the hole. The host screen starts the round from [LobbyPanel](../../../js/ui/LobbyPanel.js). Phones join at `controller.html` by typing a four-letter code. There is no QR code, no spectator role and no captain. The [multiplayer plan](2026-10-08-multiplayer-rooms.md#follow-up-plans-not-in-this-plan) lists QR codes and HTTPS as follow-ups.

| Role | How it starts | Can | Cannot |
| --- | --- | --- | --- |
| **Host screen** | Landing page → **Host a game on this screen** | Run course, physics, turns and score. Show the code, the QR code and the roster. | Shoot (`REMOTE` control mode stays). |
| **Captain** | The first client to register a name | Everything a player can do, plus **Start round** on their own controller at any time with whoever is connected | Start with zero connected players |
| **Player** (up to 4, captain included) | Scan the QR code or enter the code, then enter a name | Choose an input mode, calibrate and shoot on their own turn | Act on another player's turn |
| **Spectator** | Join without a name, or arrive when the room is full or the round is locked | Watch live: standings, hole, whose turn, ball flight | Send shots or start the round |

Decisions taken as safe defaults (change them if you disagree):

- **Captain handover.** If the captain disconnects and has not rejoined after a 30-second grace period, the role passes to the next connected player in join order. A rejoin within the grace period keeps it. The server owns this decision; clients only render it.
- **Host-screen Start stays.** It is a fallback when the captain cannot start, for example a lost phone. The host screen shows "Waiting for Alex to start".
- **Roster locks at Start.** After Start, new arrivals join as spectators. Today, a ghost slot is evicted when a full room gets a new joiner. That would delete a disconnected player's scorecard mid-round, so allow it only in the lobby. Reconnecting by token keeps a slot all round.
- **Spectator cap.** 16 per room, to bound broadcast fan-out. Spectators receive state but have no shot handler.
- **Remote players need a view.** "Any browser" means some players will not be in front of the host screen. Players and spectators get the same live 3D watch view of the course (Task 5). Players see it above their controls.

**Landing page.** Today `index.html` boots straight into single-player. Add a landing view at `/` with three options: **Play solo** (today's game), **Host a game on this screen** (today's `?host`) and **Join a game** (code box, then `controller.html?room=CODE`). Keep `?host` and `controller.html?room=` as direct links so QR codes and bookmarks skip the landing view. Phones opening `/` see Join first.

**QR code.** The production site, `https://platinumtee.futurepr0n.com`, already serves PlatinumTee with valid TLS certificates. Phones that open it get a secure context, so the motion APIs and the iOS permission prompt work. The host lobby renders a QR code encoding `https://platinumtee.futurepr0n.com/controller.html?room=CODE`, and that page connects back over `wss://platinumtee.futurepr0n.com/ws`. Do not use the LAN `http://` address the server reports today. Make this the default `PUBLIC_ORIGIN` in `server/index.js`, sent to the host in `room:created`. An environment variable overrides it for staging or another trusted HTTPS hostname. Only an explicit local-development setting falls back to the LAN URL, labelled "Classic and Trackball only". Vendor a pinned, MIT-licensed QR encoder under `js/vendor/` next to the import map, rather than loading `qrcodejs` from a CDN as putt does.

## Controller input choices

| Mode | Available when | What the device sends | Notes |
| --- | --- | --- | --- |
| **Classic** | Any browser | Power and accuracy from a phone-side meter | Port the AIMING → POWER → ACCURACY timing from [PowerMeter](../../../js/ui/PowerMeter.js) and [AccuracyMeter](../../../js/ui/AccuracyMeter.js). The meter runs locally, so network delay cannot affect timing. |
| **Trackball** | Any browser with touch or mouse | Today's swipe intent via [TrackballGesture](../../../js/shotControls/TrackballGesture.js) | Already implemented. It becomes one choice among four. |
| **Motion Arcade** | Secure context, readings verified (Task 1), and a profile or defaults for the current kind | Button aim plus motion power | Hidden when unsupported, with a one-line reason |
| **Motion Pro** | As Arcade, plus a Pro profile for the current kind | Steered line, face and power in one self-contained shot | Hidden or disabled with **Calibrate** shown |

Store the choice per device. Send it to the host as `player:mode`, so the roster and standings show "Alex · Motion Pro". The host never changes physics by mode. Every mode produces the same normalized intent through [normalizeShotIntent](../../../js/shotControls/ShotIntent.js). Players can switch mode between turns. Switching never consumes a stroke.

## Global constraints

- Keep raw readings on the phone by default. Practice and calibration have no path to `sendShot`. Exports are explicit and contain no room codes, tokens, names or absolute timestamps.
- Preserve the solo game, the classic meter, trackball, remote swipe and existing scoring. A phone input choice stays separate from [host control modes](../../../js/shotControls/controlModes.js).
- The server derives identity and role from the socket, never from the payload. It validates every field before relaying, and spectators have no shot handler.
- Treat all detection windows, mapping weights and release targets below as hypotheses until real-device testing. This includes values ported from putt, which were tuned only for putting. Record the build and settings with each trial.

## Review focus

| Situation | Expected behavior | Task |
| --- | --- | --- |
| Permission granted but readings missing or frozen | Explain and offer Swipe | 1 |
| Full power still falls short of an ordinary approach | Recommend a reachable club | 2 |
| Rejoin or late packet on the same player's next turn | Old strike cannot count | 3 |
| Captain drops, a fifth person scans, someone joins mid-round | Captain hands over after grace. The extra person spectates. No scorecard is lost. | 4 |
| Spectator or remote player on any browser, including joining mid-hole | Sees the same 3D hole, whose turn it is, standings and the ball's flight without the host screen | 5 |
| Four players on four different input modes | Same physics, one shot per turn each | 6 |
| Ported putt logic changes behavior | Ported replay tests stay green before any edits | 7 |
| Picking up, shaking, stopping halfway or following through twice with a driver | Zero unintended strokes | 7, 8 |
| Left-handed player, short seated stroke or new club kind without a profile | Calibration adapts. The turn waits without consuming a stroke. | 8 |

## Implementation order

Tasks 1–3 are prerequisites. Tasks 4–6 deliver multi-browser sessions for Classic and Trackball and can ship before any motion work. Tasks 7–9 add motion. Each task is one reviewable commit or PR.

### 1 · Capture real swings without affecting a round

- [ ] Add `tests/motion/sensors.test.mjs`. With a fake event target, assert that denial, exceptions, missing APIs, all-null readings and a two-second no-data timeout leave no active listener. Accept valid acceleration with null rotation. Test repeated start and stop, hiding the page and late permission resolution. Verify practice sends zero messages.
- [ ] Port putt's `sensors.js` to `js/motion/sensors.js` with `start(onSample)` and `stop()`. Check `isSecureContext` and feature-detect `DeviceMotionEvent`. When `requestPermission()` exists, call it directly from the Enable button. Otherwise, listen and verify usable readings. See [MDN's permission guidance](https://developer.mozilla.org/en-US/docs/Web/API/DeviceMotionEvent/requestPermission_static). If readings stay constant through a prompted movement, offer Swipe.
- [ ] Add a standalone `motion-test.html` that reuses putt's local capture ring (24 attempts, JSON export). Add a swing-kind label for putt, iron and driver. Store elapsed milliseconds, angular rate in °/s, acceleration with and without gravity in m/s², screen angle and the label. Preserve unavailable fields as null. Show sample intervals, gaps and any rate near the sensor's clip value. See the [W3C motion event definitions](https://www.w3.org/TR/orientation-event/#devicemotion).
- [ ] Use these captures to measure the per-kind backswing and speed normalizers and the clip rate that Task 7 needs. Run `node --test tests/motion/sensors.test.mjs` before and after. Commit the recorder separately.

### 2 · Make club recommendations reachable

- [ ] Extend `tests/physicsArcadeTuning.test.mjs` with the travel probe. Demonstrate the 30-yard failure, then test 3, 7, 8, 30, 46, 100, 150 and 250 yards. Replace the old assertion requiring a putter at 40 yards once the new behavior is agreed.
- [ ] In `js/clubs.js`, use a measured neutral-distance table at 5% power intervals. Select the shortest club that can reach the target and interpolate suggested power between adjacent samples. Above driver range, suggest a full drive and display the remaining distance. Keep `maxDistance` unchanged initially, because spin and wind also use it. Retain the game-unit inputs of `recommendClub` and `calculateRecommendedPower`.
- [ ] Verify suggested power finishes within 1 yard or 5% of the reachable target, whichever is larger, in the flat fixture. Check short putts separately for cup capture. Run `node --test tests/physicsArcadeTuning.test.mjs tests/physicsSpin.test.mjs tests/physicsWind.test.mjs`. Commit this gameplay change on its own, so it can be evaluated across every input mode.

### 3 · Protect the turn before adding more inputs

- [ ] Extend `tests/net/HostSession.test.mjs`, `tests/controller/ControllerClient.test.mjs` and `tests/server/server.test.mjs`. First demonstrate a null shot, an unrelated roster broadcast, a stale turn, duplicate delivery and a lost acknowledgment. Assert zero launches for rejected input and exactly one launch across retries.
- [ ] In `js/net/HostSession.js`, assign a fresh `turnId` for each aiming opportunity, including consecutive turns for one player. Broadcast it with `game.getCurrentClub()`, its swing kind, and the yards remaining (computed from the loaded ball snapshot, hole position and `YARDS_TO_UNITS`). Roster refreshes preserve the ID. Do not serialize game state.
- [ ] Extend `js/net/protocol.js` and `server/index.js` to relay `{turnId, shotId, mode, intent}` with server-derived player identity. Add a targeted shot result carrying both IDs and an accepted or rejected status. Validate player, phase, turn, finite fields and power in (0, 1] before normalization. Preserve the host's `REMOTE` override. Cache the last result per player, so duplicate IDs return the same outcome without replaying physics. Give rate-limited requests a recoverable result.
- [ ] In `js/controller/ControllerClient.js`, distinguish pending from accepted. Resolve only on a matching result or an authoritative turn change. On timeout, request current state and the last result. Never restore an old aiming snapshot or resend automatically. Clear stale updates on disconnect, and require fresh state before rearming. Version the protocol and prompt cached clients to reload on mismatch.
- [ ] Run `node --test tests/controller/ControllerClient.test.mjs tests/net/*.test.mjs tests/server/server.test.mjs` where local socket binding is allowed. Commit the protocol change as one unit.

### 4 · Landing page, QR join and captain start

- [ ] Extend `tests/server/RoomRegistry.test.mjs`. The first registered player is captain. A fifth named joiner becomes a spectator with `ROOM_FULL` as the reason. Ghost eviction happens only in the lobby. Joins after Start become spectators. Captain handover after a 30-second grace uses an injected clock, and a rejoin within grace keeps the role. The spectator cap is enforced. Leaving as a spectator never touches the roster.
- [ ] In `server/RoomRegistry.js`, add `room.phase` (`lobby` or `playing`), `room.captainId`, a join-order list and a `spectators` set. Add `joinSpectator(code, connId)` and `promote(connId, name)` for a spectator who registers a name while slots are free in the lobby. Extend `publicPlayers` with `captain`, `mode` and `connected`.
- [ ] Add these messages to `js/net/protocol.js`: `spectator:join`, `room:start` (captain to server to host), `room:state` (phase, captain, roster, spectator count, sent to everyone in the room) and `player:mode`. The server accepts `room:start` only from the current captain while the room is in the lobby with at least one connected player. It then forwards the start to the host, which calls `HostSession.startRound()`. A start from the host screen goes through the same server check, so the two can never race.
- [ ] Add `PUBLIC_ORIGIN` handling to `server/index.js`, defaulting to `https://platinumtee.futurepr0n.com`. Accept an override only if it is an `https://` origin without a path; reject anything else at startup. Include it in `room:created` and log it at startup. A test confirms the QR text for room `ABCD` is `https://platinumtee.futurepr0n.com/controller.html?room=ABCD` by default. The controller derives its `wss://` URL from `location`, so a phone that opens the QR link reaches the same origin.
- [ ] Add the landing view in `index.html` with Play solo, Host a game and Join a game. Add a QR code and the public URL to `LobbyPanel`, using the vendored encoder. Add a Start button and the captain badge to `controller.html`, plus a **Watch only** link that skips the name. Show "Waiting for <captain> to start" on the host screen and on everyone else's devices.
- [ ] Run `npm test`. Manually, scan the QR code with four phones and a fifth device, then start from the captain's phone. Commit.

### 5 · Spectators and the remote watch view

Course generation uses unseeded `Math.random` in [course.js](../../../js/course.js), so another browser cannot rebuild the hole today. This task makes every hole reproducible from a seed. Watchers then build the same 3D course locally and replay the ball path streamed from the host. The host stays the only place physics runs. Variable-timestep physics will not match across devices; that is the headless-simulation follow-up in the multiplayer plan.

- [ ] **Seeded holes.** Add `tests/courseSeed.test.mjs`. The same seed must give an identical par, distance, hole position, hills, trees and bunkers. Different seeds must differ. Single-player without a seed must still vary per hole. Add a small seeded generator (`js/random.js`, mulberry32 or similar) and pass it through `generateNewHole`, `addDecorativeElements` and terrain height. Replace every `Math.random` call in course generation with it. The host draws a fresh 32-bit seed per hole. Run the course and terrain tests before and after to show unchanged behavior when unseeded.
- [ ] **Hole and ball messages.** Add `game:hole` with the seed, hole number, par, yards and every player's ball position. Add `game:ball` with flight samples from the host's animation loop at about 15 Hz (sequence number, `x`, `y`, `z` and player ID) and a final rest position. Add `game:camera` hints (tee, flight, putting) so watchers follow the same moments. The server caches the latest `game:hole` and rest positions per room. A watcher who joins mid-hole receives them immediately. Keep each message under `MAX_MESSAGE_BYTES`. Relay only to sockets in the room, and drop samples for a socket that cannot keep up.
- [ ] **3D watch view.** Create `js/watch/WatchView.js`. It builds the course from the seed with the existing Three.js course, lighting and camera modules. It draws each player's ball and interpolates streamed samples about 100 ms behind live, so jitter stays hidden. It follows the shot with the existing chase camera, and overlays whose turn it is, club, yards and standings. Serve it as `watch.html?room=CODE` for spectators. Embed it in `controller.html` above the controls for players.
- [ ] **Phone budget.** On the player's own motion turn, pause rendering (or drop to a static frame) between arming and the shot result. This keeps the main thread free for sensor events. Cap the pixel ratio at 1.5 on phones. If WebGL is unavailable or context creation fails, fall back to a top-down 2D map drawn from the same seed and samples (`js/watch/WatchMap.js`).
- [ ] **Tests.** Add `tests/watch/WatchView.test.mjs` for the sample buffer: out-of-order samples, missing samples, late join and rest snap. Add server tests: watchers receive `game:*` and the cached hole, and get `BAD_MESSAGE` for `player:shot`. Run `npm test`. Manually, watch a full hole on a desktop browser and a phone side by side with the host screen, and compare each rest position. Commit.

### 6 · Input picker: Classic and Trackball on any browser

- [ ] Add `tests/controller/inputModes.test.mjs`. Availability rules come from capabilities (secure context, readings verified, profile present for kind). An unavailable mode shows its reason. A mode switch mid-turn cancels any armed input without sending. Classic produces the same intent as the host meter for the same timings.
- [ ] Create `js/controller/inputModes.js` and a `ClassicMeter` controller widget that ports the timing logic of `PowerMeter` and `AccuracyMeter`, without the DOM, into a testable module. Trackball keeps the existing swipe pad. Show only one input surface at a time, so an active swipe and another mode can never both submit.
- [ ] Send `player:mode` on change. The host shows the mode in the lobby and standings. Run `npm test`. Manually, play a hole with one Classic phone and one Trackball laptop browser. Commit.

### 7 · Port putt's motion core and extend it to three swing kinds

- [ ] Port the relevant `test/motion.js` cases to `tests/motion/Motion.test.mjs` and `tests/motion/Pro.test.mjs`, including the runnable example in putt's `MOTION_CONTROLS.md`. Port `motion.js`, `pro.js` and `hold.js` to `js/motion/` as ES modules without behavior changes. All ported tests must pass before the next step.
- [ ] Introduce `SWING_KINDS = { putt, iron, driver }` with backswing and speed normalizers, stillness limit, minimum backswing, gap tolerance and face caps. `putt` reproduces putt's constants exactly. `iron` and `driver` take their values from the Task 1 captures. Thread `kind` through `learnSwing`, `fitGrip`, `stroke` and `Pro.fit`.
- [ ] Add labeled full-swing fixtures in `tests/fixtures/motion/` (consented and anonymized, or synthetic equivalents). Include gentle, medium and firm swings at different cadences, plus shakes, pickup, aborted backswing, double peaks, clipped peaks and gaps. Assert one impact per valid attempt, zero for negatives and no impact before reversal. Treat a clipped peak as "too hard, try a smaller swing", not as 100% power.
- [ ] Map Pro face for full swings to `{directionOffset, curve}` within the per-club caps. Keep putt's direction-only face for putting. Assert in tests that the steering turn is never applied twice, as in putt's direction example.
- [ ] Run `node --test tests/motion/*.test.mjs`. Keep at least one person or device out of tuning. Commit.

### 8 · Calibration matrix with the on-screen guide

- [ ] Add `tests/controller/calibration.test.mjs`. Profile keys include scheme and kind. Recalibrating Iron leaves Putting and Driver untouched. Shared twist and bias are reused within the same scheme, hand, source and angle, and never across them. Closing mid-routine keeps the previous profile. Storage failure falls back to tab-only. Practice and calibration send zero gameplay messages.
- [ ] Port putt's `calibration.js` and `#calibration` dialog. Replace its fixed step lists with ones per kind (see the calibration matrix). Add `iron` and `driver` SVG demo animations, the mirrored left-hand variant and reduced-motion poses. Keep tones, the stillness gate (85% of readings within the kind's limit over 450 ms), retry, **Skip to swings** and the progress count.
- [ ] Add the turn-time prompt: when the broadcast club's kind has no profile, offer Calibrate now, Use defaults (Arcade) or Swipe this shot. The host keeps the turn in `aiming`, and nothing is sent until the player shoots.
- [ ] Add a **Calibration** screen listing all six profiles with their status (✓, defaults, or missing) and buttons to recalibrate or reset each. Run `npm test`. Commit.

### 9 · Enable live motion shots

- [ ] Add `tests/controller/MotionPlay.test.mjs`. Assert one send per arm or hold, and cancellation on turn loss, mode switch, screen rotation, disconnect, hidden page or a sensor gap over 200 ms. Assert monotonic power within each kind and mirrored grip parity.
- [ ] Arcade: left and right aim buttons in 1° steps, up to ±10°, then putt's tap-to-arm or hold-and-swing for power. Use `normalizeShotIntent` with `accuracy = 0.5`, `directionOffset = aim + capped face`, `curve = 0` and `source = 'remote-phone'`. Pro: one hold as in putt; send `{scheme: 'pro', kind, turnId, shotId, aimDeg, face, curve, power}`. Note that an accuracy change of 0.1 already adds 9° in `takeShot`, so never penalize the same wobble twice.
- [ ] Gate arming and sending on `client.isMyTurn()` and the captured `turnId`. Show "76% · Straight · Iron" on accept and one actionable cue on reject ("Hold still before starting", "Finish through the ball", "Smaller swing — sensor maxed"). Put live motion behind an opt-in switch at first. Run `node --test tests/motion/*.test.mjs tests/controller/*.test.mjs` and `npm test`. Commit after the device checks pass.

## Real-phone test and release criteria

**Capture first.** On iPhone Safari and Android Chrome, use `https://platinumtee.futurepr0n.com`. Open the recorder directly, grant permission and record one labeled action per clip. Include stillness before and after. Capture ten examples per device of each of these: putt, half iron, comfortable iron, comfortable drive, pickup, shake and aborted backswing. Include both hands and a seated player. Export only chosen clips. For timing, use synchronized video of the hands crossing a visible marker and the host screen. An acceleration peak alone cannot label true impact.

**Then test a session.** Open `https://platinumtee.futurepr0n.com/` on a laptop, then choose Host. Scan the QR code with four devices: two phones on Motion Arcade and Motion Pro, one phone on Classic and one desktop browser on Trackball. Open a fifth device with Watch only, then try a sixth named join. Verify `wss` upgrades at `/ws`. Test captain start, captain drop and handover, permission denial, locking mid-swing, reconnect, consecutive turns, a mode switch, a turn where a new club kind is missing a profile, and a full nine-hole round.

| Proposed release gate | How to evaluate |
| --- | --- |
| At least 95% of deliberate strokes recognized | Score each device, scheme and swing kind separately on at least 20 fresh attempts per class. Count missed and duplicate detections separately. |
| Zero accidental shots or duplicate strokes | Try 100 negative actions per device, armed and unarmed. Replay delayed and repeated packets. Any false launch blocks release. |
| Repeatable power | For ten comparable swings, median absolute deviation ≤8 power percentage points per kind. Median soft, medium and firm results must increase, with at least 15 points between bands for the same club. |
| Responsive contact | Target ≤150 ms from visible crossing to first host ball movement at the 95th percentile on local Wi-Fi. Use one video clock. Log detector delay and round-trip time separately to locate lag. |
| Graceful fallback | Denial, absent readings, clipped sensors or an unsupported sensor profile leave Classic and Swipe playable without rejoining. Switching modes never consumes a stroke. |
| Session integrity | Across the nine-hole session test, no scorecard is lost, exactly one captain exists at any time, spectators never shoot, every watcher's hole layout matches the host's for the same seed, and each watcher's ball rest position matches the host within 0.5 yards. |

Roll out in this order: sessions with Classic and Trackball (Tasks 4–6), then motion practice and calibration, then one opt-in room for live strikes. Keep a switch that disables motion while preserving the other modes. Schedule any relay restart between rounds, because the [room registry](../../../server/RoomRegistry.js) lives in memory. Expand availability only after recorded results meet the gates above.
