# Phone swing controls for PlatinumTee

**Goal** — A small, comfortable swing should launch one ball as the player's hands pass the imaginary ball. A gentle stroke should feel different from a drive. Picking up the phone should cost zero strokes.

**Recommendation** — Build a practice recorder first. Use those recordings to recognize a backswing, reversal and return through the starting pose. Let the player aim before swinging and use motion for power. Keep swipe available throughout. Fix club selection alongside this work so a player who reaches full power can trust the result.

**Architecture** — Recognize motion on the phone. Send one normalized shot through the existing WebSocket room. The host owns the turn, club, physics and score. This fits the existing browser ES modules, Three.js, Node, `ws` and `node:test` stack.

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

## Global constraints

- Keep raw readings on the phone by default. Practice has no path to `sendShot`. Exports are explicit and contain no room codes, tokens, names or absolute timestamps.
- Preserve classic meter, trackball, remote swipe and existing scoring. A phone input choice stays separate from [host control modes](../../../js/shotControls/controlModes.js).
- Treat all detection windows, mapping weights and release targets below as hypotheses until real-device testing. Record the build and settings with each trial.

## Review focus

| Situation | Expected behavior | Task |
| --- | --- | --- |
| Permission granted but readings missing or frozen | Explain and offer Swipe | 1 |
| Full power still falls short of an ordinary approach | Recommend a reachable club | 2 |
| Picking up, shaking, stopping halfway or following through twice | Zero unintended strokes | 3 |
| Rejoin or late packet on the same player's next turn | Old strike cannot count | 4 |
| Left-handed player or short seated stroke | Calibration adapts without requiring a bigger swing | 5 |

## Implementation order

### 1 · Capture real swings without affecting a round

- [ ] Add `tests/controller/MotionCapture.test.mjs`. With a fake event target, assert denial, exceptions, missing APIs, all-null readings and a two-second no-data timeout leave no active listener. Accept valid acceleration with null rotation. Test repeated start/stop, hiding the page and late permission resolution. During prompted practice, offer Swipe if readings remain constant throughout the movement. Verify practice sends zero messages.
- [ ] Create `js/controller/MotionCapture.js` with `start(onSample)` and `stop()`. Check `isSecureContext`, feature-detect `DeviceMotionEvent` and call `requestPermission()` directly from the Enable button when present. Otherwise listen and verify usable readings. See [MDN's permission guidance](https://developer.mozilla.org/en-US/docs/Web/API/DeviceMotionEvent/requestPermission_static).
- [ ] Add a standalone `motion-test.html` and `js/controller/motion-test.js` with Enable, Record, Stop, Discard and Export. Keep a bounded five-second buffer per attempt. Store elapsed milliseconds, acceleration and acceleration including gravity in m/s², rotation rate in °/s, screen angle and a manual label. Preserve unavailable fields as null. Show actual sample intervals and gaps. See the [W3C motion event definitions](https://www.w3.org/TR/orientation-event/#devicemotion).
- [ ] Run `node --test tests/controller/MotionCapture.test.mjs` before and after implementation. Verify the missing module failure becomes a pass. Serve the standalone page on the trusted HTTPS origin and perform the capture protocol below. Commit the recorder separately.

### 2 · Make club recommendations reachable

- [ ] Extend `tests/physicsArcadeTuning.test.mjs` with the travel probe. Demonstrate the 30-yard failure, then test 3, 7, 8, 30, 46, 100, 150 and 250 yards. Replace the old assertion requiring a putter at 40 yards once the new behavior is agreed.
- [ ] In `js/clubs.js`, use a measured neutral-distance table at 5% power intervals. Select the shortest club that can reach the target and interpolate suggested power between adjacent samples. Above driver range suggest a full drive and display remaining distance. Keep `maxDistance` unchanged initially because spin and wind also use it. Retain the game-unit inputs of `recommendClub` and `calculateRecommendedPower`.
- [ ] Verify suggested power finishes within 1 yard or 5% of the reachable target, whichever is larger, in the flat fixture. Check short putts separately for cup capture. Run `node --test tests/physicsArcadeTuning.test.mjs tests/physicsSpin.test.mjs tests/physicsWind.test.mjs`. Commit this gameplay change independently so it can be evaluated across every input mode.

### 3 · Recognize the moment the hands return to the ball

- [ ] Create `tests/shotControls/MotionSwing.test.mjs` and labeled fixtures in `tests/fixtures/motion/`. Replay gentle, medium and firm swings at different cadences, plus shakes, slow tilt, pickup, aborted swings, double peaks and missing data. Assert one impact per valid attempt, zero for negatives and no impact before reversal.
- [ ] Build `createMotionSwing(profile)` in `js/shotControls/MotionSwing.js` with `arm()`, `push(sample)` and `cancel()`. Return phase, rejection reason or a single impact with elapsed time and effort. Use recorded time deltas, reject invalid samples and cancel on gaps over 100 ms. Start with 30 ms smoothing and a 300 ms quiet baseline. Estimate rest noise per axis. Never integrate acceleration twice to infer club position.
- [ ] During practice learn the dominant rotation axis and backswing sign from the first deliberate movement. Project angular rate onto it, subtract rest bias and integrate only over this attempt. Require sustained movement away, a sign reversal and a fast return through the starting angle. Start with a 10° takeaway, 3° return tolerance and four-second arm timeout. Use a shorter calibrated threshold for putting. Latch immediately at crossing. Ignore later peaks until explicitly rearmed.
- [ ] Compare an accelerometer-only recognizer on identical recordings. Look for a smaller preparation pulse, a lull and a stronger strike pulse. Start with the root mean square of linear acceleration magnitude over 60 ms. Trigger on a sustained rise above a practice-derived strike threshold after the lull. Compare its timing against the recorded crossing. Acceleration magnitude cannot distinguish forward from backward on its own. When only gravity-inclusive readings exist, test deviations from resting magnitude separately. Require the same false-trigger gates before enabling each fallback. Otherwise retain Swipe.
- [ ] Run `node --test tests/shotControls/MotionSwing.test.mjs` before and after. Keep at least one person or device out of tuning. Commit the recognizer with consented, anonymized fixtures or synthetic equivalents.

### 4 · Protect the turn before connecting motion to scoring

- [ ] Extend `tests/net/HostSession.test.mjs`, `tests/controller/ControllerClient.test.mjs` and `tests/server/server.test.mjs`. First demonstrate a null shot, unrelated roster broadcast, stale turn, duplicate delivery and lost acknowledgment. Assert zero launches for rejected input and one launch across retries.
- [ ] In `js/net/HostSession.js` assign a fresh `turnId` per aiming opportunity, including consecutive turns for one player. Broadcast it with `game.getCurrentClub()` and yards computed from the loaded ball snapshot, hole position and `YARDS_TO_UNITS`. Roster refreshes preserve the ID. Do not serialize game state.
- [ ] Extend `js/net/protocol.js` and `server/index.js` to relay `{turnId, shotId, intent}` with server-derived player identity. Add a targeted shot result with both IDs and accepted/rejected status. Validate player, phase, turn, finite fields and power in (0, 1] before normalization. Preserve the host's `REMOTE` override. Cache the last result per player so duplicate IDs return the same outcome without replaying physics. Give rate-limited requests a recoverable result.
- [ ] In `js/controller/ControllerClient.js` distinguish pending from accepted. Resolve only a matching result or authoritative turn change. On timeout request current state and last result, never restore an old aiming snapshot or auto-resend. Clear stale updates on disconnect. Require fresh state before rearming. Update swipe and motion together. Version the protocol and prompt cached clients to reload on mismatch.
- [ ] Run `node --test tests/controller/ControllerClient.test.mjs tests/net/*.test.mjs tests/server/server.test.mjs` where local socket binding is allowed. Confirm stale shots leave the next turn playable. Commit the protocol change as one unit.

### 5 · Tune power and feedback in practice, then enable live shots

- [ ] Create `tests/shotControls/MotionIntent.test.mjs` and `tests/controller/MotionPlay.test.mjs`. Assert monotonic power, mirrored grip parity, gentle putt control, one send per arm and cancellation on turn loss, mode switch, screen rotation, disconnect or hidden page. Check that an active swipe and a swing cannot both submit.
- [ ] Implement `motionIntent(impact, profile, aimDegrees, club)` in `js/shotControls/MotionIntent.js`. Start with the average absolute forward angular rate over the final 80 ms before crossing. For acceleration-only use the windowed acceleration energy instead. Normalize each feature against its own quiet floor and median comfortable practice value. Reject profiles with too little separation. Never use a single maximum sample.
- [ ] Start with a piecewise linear effort curve. Map 0, 0.5, 1 and 1.15 times calibrated effort to 0%, 40%, 90% and 100% power. Cap there. For putts use a separate gentle practice stroke and map those same ratios to 0%, 25%, 70% and 100%. Reject below-threshold gestures before mapping. Let players recalibrate without losing a turn.
- [ ] Use [normalizeShotIntent](../../../js/shotControls/ShotIntent.js) with `accuracy = 0.5`, `directionOffset = aimDegrees`, `curve = 0`, `spin = 0`, `launchModifier = 1` and `source = 'remote-phone'`. Start with ±10° manual aim in 1° steps. An accuracy change of 0.1 already adds 9° in `takeShot`. Avoid penalizing the same wobble twice. Defer wrist-driven curve until straight shots are repeatable.
- [ ] Wire the turn flow into `controller.html`, `controller.css` and `js/controller/controller.js` behind an opt-in switch. Gate arming and sending with `client.isMyTurn()` and the captured turn ID. Keep ready feedback local in the first release. Run `node --test tests/shotControls/*.test.mjs tests/controller/*.test.mjs` and `npm test`. Commit after the device checks pass.

## Real-phone test and release criteria

**Capture first.** On iPhone Safari and Android Chrome, use the trusted HTTPS hostname. Open the proposed recorder directly, grant permission and record one labeled action per clip. Include stillness before and after. Capture ten examples each of putt, half swing, comfortable drive, pickup, shake and aborted backswing per device. Include both hands and a seated player. Export only chosen clips. For timing, use synchronized video of the hands crossing a visible marker and the host screen. An acceleration peak alone cannot label true impact.

**Then test a room.** Open `/index.html?host` on the same HTTPS origin and join two phones through `/controller.html?room=CODE`. Verify `wss` upgrades at `/ws`. The existing Node service uses HTTP internally. Its LAN URL alone does not establish a trusted phone origin. Local replay tests need no certificate. Test denial, locking mid-swing, reconnect, consecutive turns, a swipe fallback and a full nine-hole round.

| Proposed release gate | How to evaluate |
| --- | --- |
| At least 95% of deliberate strokes recognized | Score each device and shot class separately on at least 20 fresh attempts per class. Count missed and duplicate detections separately. |
| Zero accidental shots or duplicate strokes | Try 100 negative actions per device including armed and unarmed handling. Replay delayed and repeated packets. Any false launch blocks release. |
| Repeatable power | For ten comparable swings, median absolute deviation ≤8 power percentage points. Median soft, medium and firm results must increase, with at least 15 points between bands for the same club. |
| Responsive contact | Target ≤150 ms from visible crossing to first host ball movement at the 95th percentile on local Wi-Fi. Use one video clock. Log detector delay and round-trip time separately to locate lag. |
| Graceful fallback | Denial, absent readings or an unsupported sensor profile leave swipe playable without rejoining. Switching modes never consumes a stroke. |

Roll out practice first, then invite one opt-in room to test live strikes. Keep a switch that disables motion while preserving swipe. Schedule any relay restart between rounds because the [room registry](../../../server/RoomRegistry.js) lives in memory. Expand availability only after the recorded results meet the gates above.
