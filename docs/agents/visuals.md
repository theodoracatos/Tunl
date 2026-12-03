# Typography, HUD, depth light

Rules, constants and traps for this area. CLAUDE.md keeps a one-line version of each rule; the measurements and rejected alternatives behind them are in `docs/design-history.md` (the 2026-09-21 condensing moved the removed paragraphs there verbatim, under "Narratives moved out of docs/agents").

## Typography and title accent (2026-09-16, do not revert to Courier)

`src/fonts.js` (loaded second) defines the only two font stacks: `FONT_UI` (Chakra Petch -
logo, labels, buttons, body) and `FONT_NUM` (JetBrains Mono - numbers that count or line
up). Every `ctx.font` interpolates one of them; no literal family name anywhere else.
Study: https://claude.ai/artifact/QPvLrDmGiU6przXNwXLV9y
- **The fonts ship as base64 woff2 inside `fonts.js`**, not as files: a `.js` in `src/` is
  the one thing iOS, Android (`copyGameFiles` copies `src/**/*.js` only) and
  `build-play.mjs` all carry. Subset with fonttools (Latin ranges, + basic Cyrillic for the
  mono); other scripts fall through to the system face. Medium cuts are registered as weight
  400 (code only asks for bold or default).
- `main.js` holds the first frame on `fontsReady`, capped at `FONT_WAIT_MS`. Headless
  Chrome's `--virtual-time-budget` never settles while a FontFace loads - screenshot via
  DevTools protocol with real waits.
- **The TUNL wordmark does not assume a monospace grid.** `drawTitleScreen` measures cap
  height off 'T', stem off 'I' and per-letter advances, and strokes the U channel from the
  real 'U' ink box (chamfered, thinner than the stem). Set `textAlign`/`textBaseline`
  BEFORE those `measureText` calls - bounding boxes are relative to the alignment.
- **The title's left column spaces itself by measured ink**, not only H-fractions (`colGap`
  in `drawTitleScreen`). WebKit and Chromium place `textBaseline 'middle'` differently for
  Chakra Petch (an overlap on a 12 mini looked fine in Chrome). **Test layout on WebKit.**
- **HUD score, BEST and the world intro banner sit on the ALPHABETIC baseline from measured
  ink**, never `textBaseline 'top'`/`'middle'` (WebKit puts the em-box top lower than
  Chromium). The banner never sits above the HUD stack (`hudY`).
- **Centre Devanagari by measured width, never by `textAlign 'center'`/`'right'`.** WebKit
  ignores the alignment for Devanagari (any font, any baseline; Arabic, CJK, Cyrillic, Greek
  are fine) and starts the text at x - the Hindi world line ran into the hero ring at 874x402,
  PLAY AGAIN out of its button. **The fix is global**: i18n.js wraps `fillText`/`strokeText`
  on `CanvasRenderingContext2D.prototype` and, while Hindi is active, draws a centre/right/end
  line holding Devanagari left-aligned from its measured width (maxWidth respected). Plain
  `textAlign 'center'` is therefore safe again; `fillTextCentred()` (draw.js) and the inline
  measured-width maths predate the wrapper and stay as they are.
  Chromium renders correctly, so check Hindi on Playwright `webkit`.
- **Letter spacing goes through `trackPx()`** (i18n.js): Arabic and Devanagari get none,
  tracking breaks their joins and conjuncts. No literal `letterSpacing` px value elsewhere.
- **No `shadowBlur` on text filled with a gradient or pattern.** WebKit draws that shadow as a
  blurred copy of the whole line well below the text, cut off hard (the approach banner's
  glint, iPhone 2026-09-29; Chrome looks right). Put the glow on a solid-colour pass instead.
  Headless WebKit reproduces it: Playwright's `webkit` (global install) on a staged frame.
- **The title's hero stage keeps clear of the left column** (apps, 2026-10-08): `heroR`
  grows with H while the stage sits at `W * 0.60`, so a screen tall for its width (iPhone
  Duo 951x669 / 678x466, SE 667x375) put the left chevron into the stat plate. Where it
  would, the stage slides right toward the rail, then the ring shrinks
  (`titleColRight`, `drawTitleScreen`). 956x440 and 874x402 are unchanged; check those
  two plus the Duo sizes after any title-layout change.
- **Title screen accent = the day's `wallBase`**, same rule as the debriefing (logo halo, the
  U, underline, world line, ALL SHIPS pill, rail rims). Hero ring and ship keep the SKIN
  colour; the planet line is neutral (logo > world > planet). Deliberately NOT done: a PLAY
  button (tapping anywhere starts) and rail text labels (no room at 667x375).

- **Day type line** (2026-10-08, variety concept C): under the planet line, the same size one
  step dimmer, "TODAY: MINE BELT" (`DAY_ARCHETYPES` `name`). The REKORD plate and the challenge
  banner anchor to it. Checked at 667x375, 956x440 and 951x669 in Chrome, not yet on WebKit.
- **Dark stretch** (sector motif `dark`, `drawMotifDark`, `MOTIF_DARK_*`): a radial darkness
  drawn after the wall rims, under every free hazard, coin and the ship, centred a little ahead
  of the ship. Under the rims it was invisible (the void is near black from S4). Same "never
  bright ahead" spirit as the depth light: it only takes light away. Made darker on
  2026-10-10 at the user's request: smaller pool, darker edge (`MOTIF_DARK_*`), step "C" picked
  from six renders (https://claude.ai/artifact/N6KQdyFiVXoMWz8A12BoyS). Darker steps hid the
  crystals half a screen ahead - judge any further step by render, the pilot cannot see the
  dark. Not device-tested.

## HUD instrument, web frame (2026-09-16 design pass, proposals 3, 4, 6)

- **HUD** (`drawHUD`, constants.js `HUD_SPARK_*`): under the live score a thin record rail
  fills toward the all-time best (orange once ON FIRE, pulsing gold once `pbPassed`, gold
  tick = the record); a combo chip `xN` sits right of the score's live width with a bar
  draining over `coinComboWindow`; every coin that pays points sends a spark in its type's
  colour to the score, which "swallows" it (`hudBump`, scale + gold tint). A near-miss
  bumps immediately. All presentation: `bonusScore` is still credited at pickup. The world
  intro banner and the milestone flash are both placed below `hudY`, never over the stack.
- **Energy console** (2026-09-26, `drawEnergyConsole`, constants.js `HUD_LANE_*`; concept https://claude.ai/artifact/Cm7MGTKfpRqtNmfvSZ77mN): the
  bottom HUD is one instrument - hull plates left, power-up lanes centre, magazine right
  (swapped 2026-09-28 on the user's call, to give the star meter room on the left; the hull
  row sits centred between the star meter and the lane icons, `_hudGeo()` `hullX`),
  straight on the rock. **No dark plate behind it** (tried and removed the same day on the
  user's call). Rules: a lane's icon is the coin's own object (`COIN_OBJECTS`), never a
  word; a timed lane divides by the window it was topped up to (`slowTimeMax`,
  `magnetTimeMax`), never a fixed number (the magnet bar sat pinned full while stacked);
  active lanes stack without empty rows; spent rounds and lost plates stay as outlines;
  glow is additive gradients, never `shadowBlur`; varying alpha goes through `globalAlpha`
  so `coinTone()`'s cache stays bounded.
- **The console explains itself** (2026-10-11, HUD legibility concept
  https://claude.ai/artifact/GnApANcpvJyuNaMeFtsJTr, db `picks`, all five taken; a player could
  not read the bottom-left icons). Rules:
  - **First-contact tags** (`hudTag`/`hudLaneTag` in systems.js, `_hudTagsDraw`, `HUD_TAG_*`):
    a word beside an element when it first shows in a run, only on the device's first
    `HUD_TAG_TIMES` runs per element. A guest, never a permanent label - the icon stays the
    coin's object. Lane words are the legend's captions (`T.hiwCoins` via `upperT`), the hull's
    count is read live, a lane squeezed by the magazine moves above the lane stack.
  - **Hull plates read as armour**: a light bevel, not the dark slot (it read as a minus sign);
    the last plate gets a red rim, an empty row pulses red; the scrape notif says what is left
    (`T.hudLeft`). The wrench icon stays (user's design, not reopened).
  - **The star meter shows its goal**: one field per coin, never more than 8 (`frenzy.md`).
  - **YOUR INSTRUMENTS** (`drawHudInfo`): the console's own legend, opened from HOW IT WORKS's
    title-row link and from the death screen's "?" chip while best < `TUTOR_BEST_MAX`. Any key
    or a tap outside closes it, never a restart behind it (`test-sim.js`).
- **No parallax background - tried and removed the same day (do not re-add).** Far rock
  silhouettes read as "extremely confusing" even at near-void contrast: any second set of
  wall-shaped edges moving at another speed competes with the real walls.
- **Web frame** (`tunl.html` `body.web-framed`, `main.js _syncWebFrame`): hairline + glow in
  the day's rock around the canvas, only with >= 32px of letterbox room, `isWeb()` only.

## Depth light (background, 2026-09-13)

`constants.js` `DEPTH_LIGHT_*` doc, `draw.js` `depthLightAt()` / `drawWorld()`. The void
behind the walls is **lifted toward the day's `wallBase` and steps darker at each sector
boundary** (`DEPTH_LIFT` and its per-sector ratios, eased over `DEPTH_STEP_EASE_WX`, plain
`WEEKDAY_BG` from S4), plus a **warm cave-mouth light** from behind the ship off the left
edge (`DEPTH_MOUTH_*`; centre off-screen so its hot core never shows), fading by S4. Three
rules (study: https://claude.ai/code/artifact/ea963ae1-1c8b-4bf4-9587-c2f90286d666):
- **Never literally bright.** A light ground killed the contrast of the PEARL ship, gold
  coins, the white score and every additive glow exactly where beginners fly.
- **Steps, not a fade.** A continuous fade over ~30s is below what a player notices while
  dodging; a step at a sector boundary is not.
- **Light behind the ship, never ahead.** Hazards arrive from the right, and that side
  stays as dark as it was.
Pure function of world-x via `sectorAt`, draw-only, no gameplay value touched, same on every
device and not `isWeb()`-gated. `document.body.style.backgroundColor` follows the lift, which
only changes during a step (a few dozen writes per run, not per frame).


## Frame cost on low-end Android (2026-12-02)

Measured in the **native app** on a Redmi A5 (Mali-G57, `ro.config.low_ram=true`), never in a
browser (method: `reference_perf_bench_method` memory). Absolute frame times drift over a
session there; only an A/B alternated inside one run of a frozen scene counts.
- **No `shadowBlur` on a stroked or large path drawn every frame.** Skia renders the blur
  mask off-screen in the middle of the frame; on that Mali one shield ring doubled a 33 ms
  frame. Bake the shape and its glow into a sprite once and `drawImage` it
  (`_shieldBubbleSprite`). Blurred small rects, filled circles and text measured free.
- **Repeat patterns are sampled 1:1 and unfiltered**: `_stonePattern()` pre-scales the tile
  to device pixels (smoothed once) and fills with `imageSmoothingEnabled = false`. Filtered
  sampling of the logical-px tile was the walls' main cost (deep frame 117 -> 83 ms).
- **No `CanvasPattern` fill on the game canvas in the Android WebView.** Chromium read the
  pattern back from the GPU on every fill (~28 ms blocked in `fillRect`), and the readbacks
  made it demote the whole canvas to software raster on the main thread - the real reason
  everything above (blur, gradients, pixel count) cost so much there. The stone is a
  pre-tiled sheet (`_stoneSheet`, one `drawImage`), the pattern only above
  `_STONE_SHEET_MAX_PX` (3x iPhones). Redmi A5 flight 24 -> 45-57 fps. Check a fresh app
  start: in a trace the canvas's `SkCanvas::drawPath` must sit on the GPU thread, not on
  `CrRendererMain`, and nothing may show `ReadbackImagePixels`. Never `getImageData` the
  game canvas outside a test, and restart the app after a test that did.
- **Big soft gradients are soft layers** (`_softLayer`): the cave-mouth light, the motif
  dark, the Zeitblase and frenzy washes are baked into a canvas at 1/2 or 1/4 of the device
  raster and stretched with `imageSmoothingEnabled = false`; the live strength rides
  `globalAlpha`, so only a geometry change repaints. A gradient evaluated per device pixel
  over a third of the screen or more cost 15-50 ms a frame there (the mouth light alone
  ~45); the layer costs about as much as not drawing it and compares within 2/255. A
  *filtered* stretch saved only a third. A new full-screen gradient goes through it too.
  The frenzy wash stays at 1/2: at 1/4 one pixel row came out up to 28/255 off on the Mali.
  Confirmed on a second GPU (Lenovo Tab M10, PowerVR GE8320) by A/B of the git-HEAD
  function against the new one in one run (S1 200 -> 67/99 ms per 3 draws). The approach's
  sky is one too; **not** the city silhouettes (clip + layer blit was slower than the
  gradient path fill on both devices) nor the entry shadow (mixed) - measure, don't assume.
- **The menu blur snapshot is taken per opening, counted in frames** (`_menuBlurFrame`):
  a 250 ms rule re-captured every frame below 4 fps, ~190 ms of readback + JS blur each.
- Measured free there (Mali): crystals, coins, the HUD, `clip()`; the 3D ship was cheap on the Mali, not on the PowerVR. (An earlier
  "full-screen gradients are free" read was a bisect that never matched the call site.)
- **A static `shadowBlur` draw is a baked draw** (`_bakedDraw`: rendered once offscreen in
  device px with the same transform and sub-pixel phase, then copied 1:1): menu panels,
  active buttons, the hero ring, `drawShip`'s glow, the death screen's rim and PLAY AGAIN. Each cost ~17-22 ms a frame on the Mali
  with the canvas on the GPU; title 7.7 -> 17.8 fps there, pixels within 5/255. Its key must
  name every input; something that moves every frame must not go through it (it would
  rebake each frame) - the flight ship is `drawShip3D`, not `drawShip`.
- **A moving shape with a fixed outline gets a glow stamp** (`_glowStamp`): its shadow is
  rendered once without the shape (drawn off-canvas, shadow offset back) and stamped at the
  nearest device pixel; the crisp outline stays live. The boulder rim: ~11 ms a frame on the
  Mali, sector 8 frozen 79 -> 33 ms per 3 draws. It is baked at full strength and drawn at
  `globalAlpha * blitAlpha` (a shadow scales linearly), so a fade never re-bakes it.
- **A pulsing blur is a crossfade of stamps**: the title's U glow (`logoPulse`) is baked at
  `LOGO_GLOW_LEVELS` steps and the two nearest are crossfaded; the strokes stay live. Its
  pulsing `shadowBlur` was ~28 ms a frame on the Mali (title 50 -> 20 ms per draw), pixels
  within 25/255 on the U's edge.
- **The 3D ship fills each face once, grown by half a hairline** (`_traceGrown`), instead of
  fill + same-colour stroke to hide the seams: ~170 faces, so the strokes doubled the draw
  calls (~2 ms a frame on the Lenovo, edges within anti-aliasing).
- **`draw()` opens with a clearRect of the whole canvas**, untransformed: every frame paints
  every pixel, and the clear lets Chromium drop its copy of the presented frame (Lenovo
  title 21 -> 27.5, flight ~24 -> ~28 fps; pixels identical). An opaque full `fillRect`
  did not do it. Keep it first.
- **The stone blit takes the clip's bounding box** (`_paintStonePattern`'s `box`): same
  pixels; it measured no faster (the clip rejects cheaply) but is not more work.
- **The Lenovo is bound by the GPU thread replaying draw ops** (deserialize + flush ~25 ms a
  frame), not by one hot call: live frame times swing 28-43 ms with the scene, so a gain
  under ~3 ms a frame does not show in live fps there. Judge such a change by the frozen A/B
  with 8 draws per frame (16.7 ms rAF steps hide anything smaller at 3).
- **ON FIRE draws its blur from sprites** (`_fireConeStamp`, `_emberGlow`): the afterburner
  cones' 20 px blur held a Redmi A5 at ~30 fps for the rest of every run that beat the day's
  best (live S7 31.5 -> ~19 ms a frame; Lenovo ~50 -> ~42). The cone sprite carries shape and
  shadow, baked per pulse level (`FIRE_CONE_LEVELS`) and drawn in the pitched frame; edges
  within 45/255 on the Mali, 26/255 in WebKit. Perf tests must cover a run past the best: a
  bench with best 0 never lights ON FIRE and missed this.
- **State rings stamp their glow too** (`_ringGlowStamp`): the magnet ring, the best-run
  marker, the death markers (six on screen: 97 -> 20 ms) and the hit-invulnerability ring (stamped in the unpitched frame: a circle round the pivot ignores
  the pitch). Each blurred stroke was 13-22 ms a frame on the Mali while the state lasted
  (live 39 -> 17, 31 -> 17, marker 29 -> 17 ms). Sweep the run states (`magnetTime`, `invulnT`, `warpTime`,
  `frenzyTime`, `onFire`, ...) when benching: a plain flight shows none of them.
- **A blur that changes every frame goes through `_liveGlow`**: its shadow is rendered in a
  small offscreen layer (shape off the layer, shadow offset back in, `willReadFrequently`)
  and copied in; the shape is drawn live without blur on top. On the game canvas such a blur
  is a mid-frame render pass of its own on a tiler; in the layer it measured as free (frozen,
  per draw: continue arc 25 -> 6, reticle 23 -> 8, ON FIRE / record pops 25 -> 10-15 ms on the
  Mali), pixels within 9/255 there and 7/255 in WebKit. Use it for a new animated glow; a
  glow that only moves or fades is a stamp (`_glowStamp`, `_ringGlowStamp`). Drawing the
  shape itself in the layer changed its edges by up to 75/255 (CPU vs GPU anti-aliasing).
- **The star's contour strokes outline edges only** (`_fzTraceOutline`, frenzy.md): four wide
  strokes of all ~170 faces' edges held an iPad 6 at ~36 fps during a star; ~a quarter of the
  edges look the same (WebKit max 37/255 at ~100 px of round-join anti-aliasing).
- **Low-memory Android devices raster at `LOWMEM_RASTER_MAX`** (`constants.js`, Android app,
  `navigator.deviceMemory <= LOWMEM_DEVICE_MEMORY_MAX`; user's call for 20.0, phones and the
  Lenovo-class tablets): fill rate is their limit. Chromium rounds deviceMemory to a power
  of two, so the 4 GB class includes ~6 GB devices.
- **The apps draw the city skyline flat** (`approach.js`, `CITY_FLAT` per frame, web keeps
  the gradients; user's call for 20.0): a gradient fill/stroke of a big path is the cost.
- Bisect trap: walking `new Error().stack` per canvas call costs more than most draws on
  these CPUs and swamps the A/B. Record the call order once, then skip by call index.
