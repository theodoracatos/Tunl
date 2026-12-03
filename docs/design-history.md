# TUNL design history

Long-form rationale for decisions that CLAUDE.md and `docs/agents/*.md` state as rules.
CLAUDE.md is loaded into every session, so it holds only the one-line rule and a pointer;
`docs/agents/<topic>.md` holds the rule, the constants and the "do not revert"; the
measurement narrative, the rejected alternatives and the before/after tables live here.
A `CLAUDE.md: "<Section>"` reference below means that heading in `docs/agents/`.

Read the matching section here before re-opening a decision - the numbers are what stop
a change from being re-litigated on intuition. If you change a rule, update its `docs/agents` file
*and* append here; if a section here contradicts `docs/agents`, `docs/agents` wins and this
file is stale.

---

## Warp portal

CLAUDE.md: "Warp portal (Sog)".

### The 11.0 cadence was 8-13x too frequent (audit 2026-09-12)

Shipped 11.0 ran `portalSpacing() = lerp(5200, 2800, progAt)`. An audit measured that at
**one ring every 1-4 real seconds** past score 100 - denser than boulders at every depth,
8-13x more frequent than the (since removed) warp coin's own 40s clock, and the opposite
of the "rarer than a boulder" intent in its own doc comment.

The shape was the error, not just the scale: spacing *tightened* with depth while
`scrollSpd()` climbs, collapsing the real-time gap twice over. Three things compounded:

1. **The ring needs no aim.** `portalHitTol` was a flat `PR*3.2`, wider than the ring's
   own +/-25%-of-halfGap jitter at every depth, so a player holding the corridor
   centreline logged **0 misses in 42.3 crossings** - and the accuracy-based duration
   added the same day was therefore near-inert.
2. **Warps re-triggered themselves.** One full-length warp sweeps 1900-4300 world-px
   against a 2100-3500 spacing, so a warp carried the player *past* the next ring and
   re-triggered before it ended: 185 re-triggers per run.
3. **Every warp exit grants `HIT_INVULN_SEC`** on top.

Net at a 100% hit rate: **warp live 54.6% of the run, hazard-immune 75.1%**, score 2400
reached in 92s instead of 145s - a **1.58x distance-score rate** on the one metric the
shared daily leaderboard is made of. Same failure the blue coin was retuned for on
2026-09-11, and it breaks the "mines are the only thing that guarantees no run survives
forever" pillar, since a warped player cannot be hit by one.

The fix keys growth to `prog2At`, not `progAt`: `progAt` saturates at score 233, so every
flat-widened candidate left ring #2 past score 250 - which per the leaderboard audit
(median daily best 70, highest ever 169) means most players would see exactly one ring
ever, the same mistake that had boulders at 84000. Measured after: one ring per
11s/12s/19s/28s/44s/46s across the score bands, rings at score ~47/161/274/455, warp live
5.7%, hazard-immune 11.0%.

### Two follow-ups from the same audit

**The hit window was a phantom circle.** 55px of window against a ~39px ring meant you
could take a warp while visibly outside it, and `accuracy` measured off that phantom - a
rim graze scored ~0.7. Keying the window to `p.r` was a measured balance no-op (0
centreline misses before or after; the `PR*1.6` floor never binds at any shipped H).
Forcing a *real* aim would need a smaller ring plus much wider jitter - a look-and-feel
redesign for a playtest, not an audit fix.

**Vacuumed coins were manufacturing combo points.** One ring auto-collects every gold coin
on screen; letting those increment the combo normally let its quadratic term produce 11-54
bonus points per warp, worst at LOW score where gold's share is 76%. Against a median daily
best of 70, the first ring alone (score ~47, which every player reaches) was worth about as
much as the whole rest of a typical run. Now 17 points cold.

### Why the 11.0 look was replaced

The 11.0 ring was two wide, flat, counter-rotating ovals drawn entirely before the ship: it
read as a spinning disc you fly *over*, had no direction, sank into the violet Ianthe
(Friday) rock, spent two `shadowBlur`s, and was drawn at only 0.52x the height of its own
hit window.

### Blue coin during a warp (2026-09-14)

From a player report that the slow bar appeared but neither the sound nor the speed changed.
`triggerWarp` already cleared a slow that was *already running*; the opposite order was
missed. Started immediately, `slowScrollFactor()`'s 0.6x multiplies against
`warpScrollFactor()`'s 2.2-2.8x for a combined 1.32-1.68x - still faster than normal, so
unfeelable - while the player is hazard-immune anyway, so 27-40% of a 4.0s window drained
for nothing. The music broke too: `bgmSetSlow` and `bgmSetWarp` share
`_bgmNode.playbackRate` and each calls `cancelScheduledValues` first, so `bgmSetWarp(false)`
at the warp's end wiped the sag and left the track at normal speed while the game actually
did slow down. Verified in a browser after the fix: banked at 4.00 through the warp at a
clean 2.20x surge, released the frame warpTime hits 0 with the factor dropping to 0.63,
`bgm: warp(false) | slow(true,4.00)` in that order.

### The wall-clamp margin

At the corridor wave's peak slope the warp's faster drift can outrun `MAX_VY` - a measured
~45% of `MAX_VY` already at the difficulty plateau, unwarped, before `WARP_MULT_MIN` is
even applied. Wave amplitude and frequency both still climb with `_prog2`, and so does
`warpMult`, so hand-tuning `WARP_GAP_MULT` against that is tuning against a moving target.
Hence the clamp, not a margin.

---

## Cross-device fairness

CLAUDE.md: "Cross-device fairness".

### The cave genuinely forked per device until 2026-09-11

A replay of one day seed at six device sizes produced six different caves, diverging from
wx ~938 (score 15). The four causes are listed as rules in CLAUDE.md. The one worth
re-reading is #3: all spawners shared `rng()` and interleave per frame, while `scrollX`
advances by `scrollSpd()*dt` which carries a W/600 term - so the frame on which an object
crossed the horizon, and therefore the ORDER of draws, varied by screen width. Same seed,
same curves, different cave.

### The `SPAWN_AHEAD_*` budget has been broken twice

**First:** cannons and boulders sat OUTSIDE the stalactite horizon, so their overlap
checks were half blind - which is the only reason they were as common as they were.
Fixing that made them nearly extinct until they got retry loops (`CANNON_RETRY_OFFSETS` /
`BOULDER_RETRY_OFFSETS`, same pattern as `MINE_RETRY_OFFSETS`).

**Second (2026-09-11, caught by a browser playtest, not by a test):** the retry term was
never added to the budget, so a retried probe walked straight back out past the
stalactite horizon and the veto it was retrying for saw an empty array again. Measured
over 60000 world-px: **15 of 18 boulders and 28 of 28 cannons placed blind**, 12 boulders
had a pass sealed by a stalactite and one was sealed on **both** sides (an unavoidable
death at score 940). The very first boulder of the day had a ceiling spike driven through
its top edge.

Measured after the three fixes: **0 sealed passes** (was 12 of 18), first boulder back at
score 85 on 7 of 8 day-seeds, cannon density unchanged (27.5 per 60000 world-px), boulder
density 9.3. Deep boulders are genuinely rare past score 900 (0.04 per 1000 world-px vs
0.21 early) - at that corridor width two passes plus the rock barely fit, so that thinning
is honest, not a bug.

Why the horizon was raised rather than the offsets clamped: clamping boulders to the
~226px that fit inside `SPAWN_AHEAD_STAL` = 600 would have dropped 15 of 18 of them,
re-creating the near-extinction the retry loops exist to fix. The stalactite sequence
itself does not change (each spawner has owned its own rng stream since the cross-device
pass), so creating stalactites earlier no longer reorders anyone's draws.

The boulder pass margin was 1.1 player diameters before the 2026-09-13 shrink, 1.3 after.

### Deep mine density was an artifact of the same blindness

With the horizons ordered, `_makeMineAt`'s flat 300px tip-push radius left no vertical
room at all past the plateau (`stalSpacing()` floors at 50px there). Lerping it 300 -> 90
over `_prog2` moved measured deep mine density 0.98 -> 2.0 per 1000 world-px. Below score
233 every one of these changes is a measured no-op.

### Coins inside boulders and on mines (2026-09-20)

Reported from play: a power-up inside a mid-corridor rock. Cause: `coinBlockedByStal` only
knows stalactites, and boulders (`_fitIsland`) and mines (`_makeMineAt`) never looked at
coins. Coins are created first (500 ahead against 300 / 200), so the rock or mine was simply
placed over a coin that already existed. Replay, 8 day-seeds x 60000 wx, 956x440, ~625 coins:
7 centres inside a boulder (gold 4, shield 2, slow 1), 17 within the collection radius of one,
20 touching a mine's bob range.

Fix: the later spawner yields, the coin is never touched. Rejecting the coin instead was the
first thought and is unsafe here: it needs the boulder to exist when the coin is made, which
means raising the boulder horizon past SPAWN_AHEAD_STAL, and a two-way removal (boulder
deleting coins that already exist) advances the poison/bomb/red clocks in one order and not
the other, so the cave would depend on frame timing. Coins-first keeps one direction. Cost:
`SPAWN_AHEAD_COIN` 500 -> 1500 (boulder probe 300 + 1000 + 100 + clearance), the most the coin's
own stalactite budget allows (1546 <= 1550).

Measured after: 0 centres in a boulder, 0 overlaps at `PLACE_COIN_CLEAR_R` (~17 ref px), boulders
107 -> 107 (a rejected island takes a shorter stretch or the next retry offset), mines 262 -> 265,
coins 625 -> 624. The remaining ~7 boulder / ~8 mine "touches" in a wider probe are the
generous 30px COIN_HIT_R collection radius reaching a rock the coin does not visually touch.

---

## Coin system

CLAUDE.md: "Coin system".

### gapBonus as absolute px was flattening the difficulty curve (12.0)

Measured widening of the corridor by score band, same pilot, same seeds, absolute px vs
corridor fractions:

| band | 0-25 | 25-50 | 50-100 | 100-233 | 233-500 | 500-900 | 900+ |
|------|------|-------|--------|---------|---------|---------|------|
| before | 1.00x | 1.16x | 1.36x | 1.55x | 1.79x | 1.99x | **2.01x** |
| after  | 1.00x | 1.14x | 1.32x | 1.42x | 1.42x | 1.41x | **1.40x** |

Before, the reward grew steadily with depth until it doubled the deep corridor - the
corridor the pilot actually flew narrowed only 10.6 -> 8.6 ship diameters against a
designed 11.0 -> 4.2. After, the widening is flat from score 100 on (the early rise is
just the bar filling from empty) and the flown corridor narrows 10.6 -> 5.9.

Impact on real runs: the `average`-tier median was 22 before and 22 after, mean -2%. Deep
runs are where it bites - expert mean 625 -> 459, p90 1543 -> 1092. Same standing rule as
the 2026-09-11 pass: only the deep run may get harder.

`DEEP_DECAY_PEAK` was expected to need lowering once the magnitudes scaled and does not.
Swept at 1.0 / 1.6 / 2.5 and 25.0 over 100 expert runs each, the held bonus moved
0.850 -> 0.849 -> 0.821 and the per-band corridor not at all. Left at 2.5 rather than
re-tuned on a guess.

### Chicane gold oversupply cancelled the whole narrowing

A flat 30px gate gave ~7 coins/sec; the 340px gate that replaced it still measured
**2.09/sec** in the deep run. Against the ~0.2 coins/sec that holds `gapBonus` pinned at
its cap that is a 10x oversupply, and the measured consequence was an effective half-gap
running flat at ~0.34*H for the entire run.

Measured after the switch to a seconds gate, across 8 day-seeds at a 50/70% collection
rate: median free channel at a stalactite falls 9.4 -> 7.5 -> 6.7 -> 5.5 -> 3.6 -> 2.1
player diameters across the score bands, against a flat ~5-7 before.

---

## Coin type progression

CLAUDE.md: "Coin type progression".

### Gate history

Red was score 34, orange 34, green 71, and bomb/poison/drain all 34 until 2026-09-13,
when the flight-plan rework moved each to a sector start. `MINE_START_WX` was 1800
(~score 30), then 6400, then 12000, then sector 3 (~178).

### The power-up supply audit (2026-09-11)

Every capped power-up was pinned at its ceiling once a run got deep: shield stack full
87-100% of the time from score 233 on, slow-time active 38-85% of the run. The
*durations* were never the problem (4s per blue coin, 3s per magnet are short) - the
weighted roll has no notion of real time, so coins-per-second climbs with `coinSpacing()`
and `scrollSpd()`.

An earlier pass of the same audit called ammo "pegged at 10/10". That was a modelling
error, not a finding: bullets auto-fire every 0.32s, so with firing modelled the player
is armed only 2-9% of the run at every depth. Hence orange's exemption.

The gold-share split was retuned in the same pass, replacing one blended `goldDecayT` fed
through a single proportional split. The single-split version let every capped power-up
(red's stack cap, blue's slow-time duration, orange's ammo cap) drift past its documented
ceiling by the deep-run plateau - red was hitting ~26% against its 21% cap, which showed
up as a real player complaint ("too many shields").

### Why the hazard-coin clock replaced a percentage roll

The percentage was derived per coin *candidate* from a target hits/sec, so the cadence
would not accelerate with difficulty - correct in principle, but it assumed every
candidate becomes a real coin. A live replay of a real daily seed measured **~90%
rejection** by `coinBlockedByStal()`, varying with difficulty, chicane density and day
archetype, so the actual cadence was ~10x rarer than intended.

The intervals were also retuned down from an original ~55s/45s guess after checking how
long runs actually last: a live replay found a "good" run (score ~300) takes only ~20-36
real seconds end to end at realistic phone widths, and even a "great" run (score ~1000)
is only ~54-97s. The original interval meant many runs, especially on wide screens, saw
literally zero of either.

### Coin rendering

The old glossy gems used an abstract pictogram per type (a droplet for slow time, four
strokes for the magnet) that had to be learned, and their gradient + white-glint +
`shadowBlur` material was the only glossy thing left after the 2026-09-16 design pass.
Three cartridges were tried for the ammo coin before the crosshair and read as sticks at
~17pt.

---

## Deep-run variety

CLAUDE.md: "Deep-run variety".

### Why `DEEP_VARIETY_WX` moved twice

54000 -> 30000 (score ~500) on 2026-09-11, same leaderboard argument as boulders: at
54000 none of it had ever been seen. Then 30000 -> 9000 (score ~150) in 12.0, after a
red-team simulation (2400 runs across 4 calibrated skill tiers) found the real
leaderboard sample's own tier reached wx 30000 in exactly **0% of 600 runs** - the same
mistake, one order smaller. At 9000 a tier just under real players' best runs reaches it
in 24.7% of runs, one step better (expert) in 63.5%.

### Two latent bugs the move exposed (both fixed, not worked around)

1. **`deepMorphAt` had a seam at its own switch-on point.** It jumped straight from the
   inert `{a1:1,a2:1}` to a fully-hashed character in a single world-px at the
   `DEEP_VARIETY_WX` boundary. The existing "continuous across character boundaries"
   guard in `test-math.js` never sampled it - it starts checking a few hundred world-px
   past the boundary, well after the jump. At wx=30000 this sat deep past every boulder
   ever placed there, so it went uncaught; at wx=9000 it landed in active boulder
   territory and `test-cave.js`'s boulder-pass-safety check caught it as a sealed pass.
   Fixed with an entry ramp for segment 0.
2. **`test-cave.js`'s own boulder-safety check was broken.** It extracted
   `boundsBase`/`placeStalW` from a `makeWorld()` sandbox that never had `startRun(day)`
   called on it, so it validated every day's boulders against world.js's bare load-time
   defaults (phase 0, jitter 1, archetype 0, `_deepHash` seeded off day 0) instead of
   that day's real seeded state. The portal check right below it already re-seeded per
   day and was never affected. This test bug is what turned bug #1's tiny seam into a
   false "2 boulders sealed" failure.

---

## Audio bus and loudness

CLAUDE.md: "Audio bus and loudness". Method: `reference_audio_method` memory.

### What the 2026-09-17 audit found

Mix ~6 dB too quiet; no limiter anywhere; the death crash landed 1.22s after the hit;
shield break (-32) and cannon fire (-29) sat *below* a gold coin; near-miss and combo sat
below the thrust bed; UI sfx sat under the title music; both music tracks looped through
their own fade-out plus 0.66s of silence; every low-frequency layer was flattered by flat
measurement and does not exist on a phone speaker.

Raised in the fix: shield break +8, cannon fire +5, near-miss/combo +5, the whole UI block
+6. The title bed went 0.058 -> 0.100 - it sat 9 dB under the play bed and, measured,
under its own UI taps.

The `DynamicsCompressor` trap: it reduces broadband for its whole release window, so
`sfxMineExplode` came out of the boost *quieter* than it went in, and it acted below its
own threshold. The `WaveShaper` was verified linear below `LIMIT_KNEE` by rendering each
sfx with and without it (0.0-0.3 dB).

### Loop points

The play track's first pair (8.10 / 56.10) was an audible jump on device: waveform
correlation 0.33 across the seam. The shipped pair (11.53 / 38.96) scores 0.73 and was
picked by ear from four rendered candidates. The music does not repeat sample-exactly.

The title piano's old pair (0.30 / 114.50) cut into the piece's own fade-out and landed on
unrelated material. The piece has copy-pasted sections (0-16s = 66-82s, 84-96s = 100-112s)
that would give an exact seam, but only for a loop that skips the tail - rejected on
request, the user wants the loop to run to ~114s. The lead-in stays as a one-time intro.

`BGM_OUTRO_START` 61.75 is a quiet pad, one last hit at ~68.5, then decay to silence.

### Impact sound levels

Matched to the sounds they replaced, loudest 50ms before the master gain: shield -21,
rock -26, mine -21, bomb -23 dB.

### Cave reverb

Measured: peaks +0.5 to +1.5 dB, a rock hit's tail ~20 dB under the hit (0.12-0.40 s), a
mine's +6 dB over dry. The first try at `CAVE_VERB_WET` 0.22 left the tail ~28 dB down,
i.e. inaudible under the music bed.

### `sfxDie`

Still the mirror of the OLD spool-up roar layer (420 -> 160 Hz), close enough to the new
turbofan that it was left alone.

---

## Milestone ladder

CLAUDE.md: "Addictive systems".

The 25-point band below 100 was dropped once and restored in 12.0. The removal argued it
"fired 3 milestones before a weak run even reaches 100" - true, and the wrong test: it
counted milestones per run instead of asking what share of runs fire one at all.

A red-team replay against the real leaderboard sample (median daily best 70) put actual
players at a **median run of 22**, with only **13% of runs** ever reaching the old first
milestone at 50 - **2% within a new player's first five runs**. The first thing the game
had to say other than "dead" sat at more than twice the distance a typical run covers.

The ladder was then re-seeded at 75 on 2026-09-14, because the 12.0 restoration was
calibrated on those same "median real run is 22, only 13% reach 50" numbers - which the
same release invalidated, since the safe opening flight makes 50 the minimum score of any
completed run.

---

## Cannons

CLAUDE.md: "Cannons".

### `CANNON_SHOT_TRAVEL` 1.15 -> 1.45 (12.0)

A red-team simulation flagged cannon shots as the weakest-telegraphed hazard in the game:
every other obstacle is visible on screen well before the final dodge (`SPAWN_AHEAD_*`),
but a cannon's shot does not exist until `CANNON_FIRE_LEAD` world-px out and its vertical
span is freshly rolled at that exact instant.

Measured across a pooled 800-run / 20-day sample (same expert-tier pilot, same seeds,
before/after only `CANNON_SHOT_TRAVEL` changing): the share of cannon deaths already
unavoidable more than a human reaction time (0.25s) before impact fell from **19.4%
(n=31, worst of every hazard type - stalactites 17.9%, walls 11.5%) to 2.9% (n=34, now
the best or tied-best)**. Stalactite (18.1%) and wall (9.7%) numbers barely moved in the
same run, confirming the change is isolated to cannons: `CANNON_SHOT_TRAVEL` only feeds
the shot's own vx/vy in `updateCannonShots`.

Verified live that the muzzle still fires ~587-593 world-px out, matching
`CANNON_FIRE_LEAD` = `W*0.62` either way.

The cannon-death count moved n=31 -> n=34 out of 800 runs by sampling noise alone. At the
time, the game's one unseeded gameplay `Math.random()` call was the warp coin's duration
roll, which compounded enough over a long run to shift which runs landed in each
rare-death bucket between samples. That coin and its roll were removed on 2026-09-13.

### Barrel aiming

The barrel used to be pinned at a hardcoded `dir * 0.55` rad while the sprite rotated by
world velocity, so gun and shell disagreed. Measured after the fix: barrel = nose = motion
relative to the gun at every sampled cannon (49 / -32 / 23 / 20 degrees). Shot travel
measured 1.43-1.45s to reach the player against the 1.45 target.

Cannons first appeared at wx=6000 before the 2026-09-13 safe opening flight moved them to
7000.

---

## Flight plan (sectors)

CLAUDE.md: "Flight plan (sectors)". Concept + evidence:
https://claude.ai/code/artifact/9c713c80-e348-46fc-b6ee-f66af5bb9be4

### What the replay audit found in the 12.0 working tree

Real spawners + physics, 4 bot tiers x 100 runs, 24 day-seeds:

- **Pacing was lumpy**: 7 new elements in the first 9 s, none between 9 s and 22 s, five
  between 23 s and 37 s, nothing new after that.
- **41% of beginner runs died within 8 points of the walls turning lethal.** 91% of
  beginner deaths are walls, and the safe zone only bumped, so it could not teach them.
- **Stalactites per second doubled twice** between score 300 and 1150, which ended 100%
  of expert runs inside score 500-900.
- **3x the 11.0 mine count**, because sparse stalactites stopped the placement vetoes
  from thinning mines and coins - the coupling that is why densities must be retuned by
  measured rate, never by the spacing number.

### Measured result (bot tiers; "average" = the tier real players matched in 11.0)

| tier | median before -> after | reaches 100 | dies within 8 pts of walls lethal |
|------|------------------------|-------------|-----------------------------------|
| beginner | 65 -> 95 | 4% -> 39% | 41% -> 3% |
| average | 107 -> 155 | 32% -> 70% | 16% -> 2% |
| good | 205 -> 401 | 80% -> 91% | 1% -> 1% |
| expert | 715 -> 928 (p90 1328) | 100% | 0% |

Average-tier death rate per sector is now a ramp (S1 38%, S2 60%, S3 68%) instead of a
cliff. Per 10 real seconds at W956: stalactites 17 / 20 / 23 / 26 / 33 / 44 / 53 / 62 /
68 / 78 / 96 across S1..S11+ (was 20 -> 188 with two doublings), mines 2.6 in S3 rising
to 10 by score ~1000, coins 7-9 through S4 then thinning to ~4 (+ chicane gold ~4).

### Hull scratches

Originally expired at S3 via `HULL_END_WX`; that constant was deleted on 2026-09-19 when
the dusk-city approach made the walls lethal from the tunnel entry, and the scratches now
last the whole run.

---

## Physics tuning

CLAUDE.md: "Physics constants".

### THRUST has been walked back twice on real player feedback

Originally tuned up hard across several requested passes (GRAVITY 1150 -> 1300, THRUST
2400 -> 3400, MAX_VY 820 -> 1080) chasing a "Flappy Bird snappy" feel. Real-player Reddit
feedback (2026-09-09 - the only unsolicited player feedback the project has ever
received) called the accel "too fast", with players dying before the run's rush ever
landed. Walked back the same day to THRUST 2700; a same-day playtest of 2700 felt off in
the other direction (too floaty), so it was nudged to **3100** - net-up 1800 vs net-down
1300, roughly midway between the original 2100:1300 snap and the 2700 pass's 1400:1300
softness. Shipped in 10.2.

If it ever needs walking back further, the original pre-tuning feel is GRAVITY 1150 /
THRUST 2400 / MAX_VY 820.

### The trapezoid integrator

Measured over 0.5s of held thrust with the old `py += vy * dt`: 228px at 144Hz, 232px at
60Hz, 240px at 30Hz, against an exact 225px. After the fix, a bit-identical input
schedule gives a 0.000px spread across 12-144Hz (was 4.1px on that same schedule).

**It did not close the measured score gap between frame rates** - a simulated pilot still
scored ~33% higher at 144Hz than at 60Hz afterwards, essentially unchanged. The physics
half is now exact; the rest is input resolution (a thumb can only change state on a frame
boundary, so a 144Hz device genuinely gets finer control), which no integrator change can
remove and which a bang-bang bot exaggerates relative to a human.

**It is very slightly a nerf at 60Hz**: the ship covers 225px rather than 232px over a
0.5s climb, and proportionally more on short taps (the old error was `1 + dt/T`, so it
flattered quick corrections most). No constant rescale can reproduce the old behaviour
for that reason. ~+3% on THRUST would restore the old half-second manoeuvre.

---

## Ship unlock economy

CLAUDE.md: "Ship unlock economy".

### Why the shard ladder was re-tuned (2026-09-10)

The previous prices (240/880/2200/4800/12000/32000/50000, cumulative 102120) were measured
against the real earning curves and found to make the top three tiers effectively
unreachable: NOVA was ~174 days even at the full 300/day ceiling and ~652 days at a
realistic ~80/day; SOLARIS ~341 and ~1277.

Worse, the binding constraint flipped from `stardustGate` to shards at VOID - so the
stardust system, the thing that is supposed to pace unlocks, stopped doing any work at all
for the entire top half of the roster.

The current ladder (240/320/560/1280/2400/4000/5600, cumulative 14400) restores stardust as
the binding constraint at every tier, with SOLARIS still landing on day 180 exactly.

### Content rating

Both stores' content-rating questionnaires were redone when `unlock_all_ships` shipped in
6.0. It is a flat one-time digital-goods purchase, not gambling / loot-box / cash-back, so
the "shards are never purchasable with real money" answer from the prior audit held after
re-checking.

## Daily run card (share)

**The audit that produced the rebuild (2026-09-20).** The prompt was the user's:
"the death screen looks so good it would be great for sharing - can't we just forward
it?" The honest answer was "yes technically, no editorially", and the audit that answered
it also challenged the rest of the share path:
https://claude.ai/artifact/XSSaqo22neVCJxtVHXDLnt

**Why not a screenshot of the panel.** It is ~40 lines of work (`cv` is readable -
`record.js` already blits it, and a temporary resize would even give card resolution),
and four things make it the wrong asset anyway: the button row is in the picture; the
panel is a different shape on every target (956x600 iOS, 956x520 Android, 956x440 web),
so the game's public face would have no constant proportion; there is no wordmark, URL or
date anywhere on it; and three of its blocks (`TODAY TOP`, the run counter, the shard
payout with its daily cap) are the sender's own meta. So the card composes the same
CONTENT into a fixed frame instead of copying the panel's pixels.

**The twelve findings, and what shipped.** Ranked by what they cost:

| # | finding | shipped |
|---|---------|---------|
| F1 | URL was the *else* branch of the world rank, so every card with a rank had no address at all | always-on footer |
| F2 | app link was bare `/play/?r=`, stripping `?d`/`?s`/`?g` that all three targets parse | one link everywhere |
| F3 | gate `>= 200 \|\| PB` runs backwards to the pride curve | `SHARE_NEAR_BEST` of today's bar |
| F4 | no date on a card whose tagline says "today" | `20 SEP` in the header |
| F5 | one cut, and it was the link-preview shape | portrait 1080x1350 for share sheets |
| F6 | no QR, and the card keeps landing on a screen | self-contained encoder |
| F7 | the call to action existed only in the accompanying text | tagline in the footer |
| F8 | the profile strip took half the card and said less than the scenes | scenes band leads, profile demoted |
| F9 | desktop copied the link and threw the rendered card away | `ClipboardItem` image + text |
| F10 | the only share entry point is after a run, never an invitation before one | open |
| F11 | the card is in the sender's language | open, mitigated by keeping text minimal |
| F12 | no feedback after a native share | open |

**The QR is measured, not decorative.** Payload is `shareRunUrl(true)`, the link without
the ghost: with the ghost it is up to ~1600 bytes, i.e. past version 40 (177x177 modules),
which at the landscape cut's 104pt is 0.6pt per module - not scannable by anything.
Without it the payload is ~80 characters, version 5 (37x37), ~2.8pt per module landscape
and ~5pt portrait. `?d` and `?s` survive, so the QR still hands over the actual challenge.
`test-share.js` proves the encoder by reversing it (format bits -> mask -> zigzag ->
de-interleave -> Reed-Solomon syndromes -> payload), because a wrong QR fails silently: it
still looks exactly like a QR, on a card that has already been shared.

**Two layout rules came out of looking at the rendered cards, both the same class of bug
as the 13.0 death screen's:**
- The scenes band is a SLOT, not a strip. Dividing a 296pt slot into one row makes each
  frame 335pt wide, which holds two - fine for a run that died in S0, and wrong for a deep
  one, where it drops every sector but the last. It now takes the fewest rows that hold
  what the run has.
- The band yields to the chips, not the other way round. Six chips (record + ship +
  mission + three stats) wrap to a second row and ran straight through the band's label
  at 1080x1350 before the band was placed against the chips' measured bottom edge.

## Crystal stalactites (16.0, 2026-09-20)

The spike had looked the same since 1.0 - a smooth bezier cone with a root-to-tip
gradient, stone speckle, an inner glow, a `shadowBlur` edge and a specular streak -
while the ship (K5 "Facette + Licht"), the coins and the boulders had all moved to
flat facets lit from above. The rock was the last airbrushed object in the picture.
It is a cluster of upright, tapered crystal prisms now. The rules live in CLAUDE.md
and the `CRYSTAL_*` doc block; what follows is how each one was arrived at, because
every single one came out of breaking it first.

**The drawing kept disagreeing with the hitbox, in both directions.** The first
draft gave every prism a lateral offset, including the dominant one. Measured at
game scale (`hw` 12.4, `len` 70) the clamp then cut the main crystal to 46% of the
spike length - so the lethal triangle ran on for another 38px below a visibly
finished crystal. That is the unfair direction and it was the first thing the user
saw in the hitbox overlay ("warum ist die Hitbox so merkwuerdig"). The fix is the
rule that the main crystal sits on the axis at full length. Later the same mistake
appeared mirrored: burying the landed chunk by TRANSLATING it 0.40*hw down sank its
base with it, leaving the collision standing above the drawing. Burying it by
LENGTHENING the shafts keeps the base where `stalHit()` has it.

**A fat crystal in a slender triangle is a geometry problem, not a taste problem.**
The first version read as needles and was rejected. The reason is arithmetic: a
PARALLEL column of half-width w fits a triangle running from `0.85*hw` to zero only
up to `t = 1 - w/(0.85*hw)`, so at `w = 0.8*HB` it is finished at 20% of the
length. Fat therefore meant short and long meant thin. Tapered shafts follow the
flank and are wide at the foot AND reach the tip. The same arithmetic bites
companions: at `dx` 0.48 with a 0.24 tilt the clamp leaves 6-9% of the length,
which is invisible at game size - the "twin" was a single crystal for one iteration
before anyone noticed. Upright at `dx` 0.13 it keeps 70%.

**"Nest crystals can never be flown through" - claimed, refuted, measured, true.**
The nest crystals sit beside the triangle, on rock that kills anyway. Claim one was
that a height of at most `PR` makes them provably untouchable; that was simply
wrong arithmetic (the ship dies at `PR` from the wall and clips a crystal of height
h from `h + PR`, so a band of thickness h always exists). Claim two, that the band
is therefore hit regularly, was wrong the other way: the user said it was impossible
without hitting the main crystal first, and the trajectory sweep agreed - 0 of
682318 passes with free climb and dive phases and instant max thrust reach it, and
0 again at flat, mid and deep spikes, under slow-time, in a warp and with nest
height at its maximum. The reason is the acceleration ramp: over the 37px between
the outermost nest crystal and the axis the ship can change altitude by 3px.
Nest height is a cosmetic knob. Re-run that sweep if `PR`, `MAX_VY` or the scroll
speed ever move.

**The colour circle is full.** The measured hue distance from each world's rock to
the nearest reserved signal colour: Rhodia 1 degree (drain), Mars 3 (ammo), Ianthe
12 (shield), Pallas 16 (poison), Ceres 17 (coin bonus), Io 19 (magnet), Luna 41.
Rotating away reaches at best 19-42 degrees and lands three worlds on the same
blue-violet, which costs the daily identity. So hue is not the axis that separates
a crystal from a coin: place, value and form are.

**Cost, measured rather than estimated.** Drawn live, a floor druse is ~90 path
operations, and at eight visible spikes that measured 1.78ms per `draw()` against
the old cone's 0.283ms - 6.3x, and the geometry cache (which removed ~34
`boundsAt()` calls per spike) barely moved it, because small polygon fills are what
costs. Baking the cluster into offscreen sprites took it to 1.31ms; merging socket
and body into ONE blit for the common attached case took it to **0.244ms, below the
cone's 0.283ms**. Two overlapping alpha blits per spike cost five times what one
does. Do not split that blit again without re-measuring.

Numbers are headless SwiftShader, which exaggerates fill cost against a real
GPU-composited canvas - they are a relative signal, and the device pass is still
outstanding.

---

## Narratives moved out of docs/agents (2026-09-21)

When `docs/agents/*.md` was condensed to rules, constants and traps, every paragraph that
was shortened or removed was moved here verbatim, grouped by source file and section. The
short rule that replaced it lives at the same heading in `docs/agents/`.

### Stalactites (moved from docs/agents/hazards.md, 2026-09-21)

**They are CRYSTALS since 16.0 (`CRYSTAL_STALS`, `constants.js` doc block +
`draw.js` `drawCrystalSpike`) - do not go back to the smooth cone.** The spike had
not been touched since 1.0 while ship, coins and boulders all moved to flat facets
lit from above; the rock was the last airbrushed object on screen. A ceiling spike
is now a twin (main crystal + two companions + two nest crystals), a floor spike a
druse (main + four steps + six nest crystals), all upright, drawn from
`_rockHash(s.wx)` - no `rng()` draw, no change to `makeStal()`, placement or
collision, so `test-cave.js` still reports a byte-identical cave. Flip
`CRYSTAL_STALS` to `false` and `_stalOutline`'s cone is back.

**The drawing is one blitted sprite per spike** (`_xtalSprites`), baked per
stalactite and rebuilt only when the raster scale or the tone key changes. Drawn
live it was ~90 path operations per druse and measured **6.3x the entire `draw()`
of the old cone** at eight visible spikes; socket and body merged into one sprite
it is **0.244ms against the cone's 0.283ms**, i.e. the crystal is now the cheaper
of the two - it spends no gradient, no clip, no `shadowBlur` and no specular
stroke per frame. Do not split that blit again without re-measuring.

**Breaking one sounds and looks like glass, not gravel** (`sfxCrystalCrack` in
`audio.js`, `burstCrystalShards` in `systems.js`). The sound's signature is not the
noise burst but the four INHARMONIC PARTIALS that ring on after it (ratios
1 / 1.41 / 1.93 / 2.57 off 2050 Hz, decaying 0.15-0.34s), around a brighter and
shorter fracture transient, a short high body, scattering shard ticks and half the
rock's low thump. Measured against the sound it replaces: loudest-50ms -20.8 vs
-21.3 dB (level-matched, so the hierarchy holds), decay 0.20s vs 0.10s, and the
band split moves from 27/22/52 to 4/17/80 low/mid/high. The fundamental sits at
2050 Hz rather than 3100 deliberately, so the first partial lands in the MID band
and the sound has body on a phone speaker. Judged by offline render through the
real bus, never by ear - see the `reference_audio_method` memory.
The visual half is `burstCrystalShards`: tumbling slivers (`long`/`rot`/`spin` on
the ordinary particle, drawn as a triangle instead of a dot) thrown ALONGSIDE the
round dust, never instead of it - the dust sells the impact, the shards sell the
material. **All four ways of touching a crystal throw them** - measured 14 on a
bullet kill, 18 on the bomb-clear behind a shield, 8 on the break-off and 22 on a
fatal hit. That last one was missing at first and is the one that matters most:
flying into a crystal is by far the most common contact, and it lands in the death
freeze frame, right where `drawDeathFreeze()`'s reticle is contracting. The world
is frozen there, so the shards hang as a starburst rather than animating, which
reads better than motion would. **No crack sound on the fatal hit** - `sfxDie` owns
frame 0 and is ~8 dB louder, so it would only mask it. Both are gated on `CRYSTAL_STALS`, so the one switch reverts picture and
sound together. **The LANDING keeps the rock thud** (`sfxStalCrack`): that is a
chunk striking the floor, not a fracture.

**A falling spike drops the CRYSTAL, not the rock socket.** Nest crystals and the
rock lip stay behind on the ceiling as an empty socket - which doubles as a
telegraph - and only the load-bearing crystals fall, so the falling picture stays
congruent with the triangle that falls with it. That matters: the "nest crystals
are unreachable" argument rests on the wall being in front and the main crystal
behind, and a free-falling chunk has neither (measured 687px^2 of theoretically
clippable nest area at the wall, 0 of it reachable by any trajectory, against
1809px^2 in free fall). **On landing nothing rotates** - the chunk stays as it
fell, tip buried like a nail in wood, which is also the only reading consistent
with `stalHit()`, where a falling spike keeps `ay = b.top + fy` and
`ty = b.top + length + fy`. The burial is done by LENGTHENING the shafts
(`CRYSTAL_LAND_SINK`), never by translating the body down - translating sinks the
base too and leaves the collision standing above the drawing.

**Falling stalactites** (`FALL_LEAD`/`FALL_SPAN` in `constants.js`, `fallSpacing()` in
`world.js`, `stalFallY`/`updateFallingStals` in `systems.js`): from `FALL_START_WX`
(S7, ~score 493; `nextFallWx` set in `startPlay`; the first one lands a bit later, since
the cursor flags the next *single* non-chicane ceiling spike after it),
a seeded cadence flags it to break loose. While loose it **shakes left/right**
(the draw loop's `wobX`, ramping as it nears the detach point) plus trickles dust, so the
player can spot which spikes drop. It detaches when the player is within `FALL_LEAD` (and
still clearly ahead), then **falls the full corridor** over `FALL_SPAN` world-px of scroll
(`stalFallY` = `(corridor - length)·t²`, **scrollX-indexed so a blue coin can't desync
it**, same as the ghost) until the tip meets the far wall - it becomes a floor spike and
the dodge is unambiguously "go over it". That distance is recomputed **live every
frame**, never frozen at detach: the corridor keeps moving after a spike lets go
(`gapBonusVisual` easing in, a deep chamber, `_halfGap` drift), and a captured value left
spikes hanging in mid-air - measured 5 of 33 in one run, up to 3.8 player diameters above
the floor, because a landed spike kept its frozen offset while the floor moved away.
Guarded in `test-collision.js`. The gap above is
`>= 1.2 * halfGap` (stalLenFrac hard-caps length at 0.8). Then it just scrolls past.
`fy` is folded into `stalHit`/`stalHitBullet`/`triggerBombExplosion`/the draw loop so
collision and render always agree. Bullets/bombs kill a falling one like any stalactite.
`fallSpacing()` runs `~3400 -> 2000` world-px over `_prog2`, floored at 1800.


### Boulders (moved from docs/agents/hazards.md, 2026-09-21)

Started at world-x 84000 (~score 1400) until 2026-09-11. A replay audit against the real
daily leaderboard (D1 `tunl_scores`) showed that meant **no player had ever seen one**:
28 recorded player-days, median daily best 70, highest ever 169 - and 84000 is ~109 real
seconds of flawless flight. Moving it to 5100 is also the *forgiving* direction, not the
harsh one, because `makeBoulder` bounds the radius by the corridor: measured across the
sample grid the narrow pass is 1.74 player diameters at score 85 versus 1.11 at score
1400. Measured across 8 day-seeds the first boulder lands at score 85 on 7 of them and
by score 150 on the last. Same reasoning moved falling stalactites 12000 -> 7800.
**Don't push this content back out past ~score 170 without new leaderboard data showing
players actually get there.**
(The 2026-09-13 flight plan then moved boulders to S4, ~score 252, on the "far too hard"
feedback and the safe opening's +50 baseline. The rule stands relative to that: don't push
it further out without leaderboard data.)

**Shrunk 2026-09-13 on player feedback ("verdammt schwer zu umfliegen")**: radius cap
0.42 -> 0.30 of halfGap, pass margin 2 -> 2.6 PR (placement and stalactite veto alike).
Measured over 8 day-seeds to wx 40000: rock diameter 1.91 -> 1.36 player diameters,
narrow pass 1.22 -> 1.52, wide pass 1.92 -> 2.20, count 64 -> 71. A 3.0 PR margin was
tried and rejected - it dropped the count to 29 (deep boulders stopped fitting).
Same day, shrunk once more on request: radius cap 0.30 -> **0.26** of halfGap.

**Rock islands, not balls (2026-09-13, on request).** `r` is now the vertical
half-THICKNESS bound only; the horizontal half-length `hl` = r x a seeded stretch
(1.7-2.6), hard-capped at `BOULDER_MAX_HALF_LEN` = 100 world-px (`systems.js`), so the
narrow-pass guarantees above are unchanged. Four seeded outline families
(`_islandProfile`): lens, teardrop, peanut, shelf - top and bottom generated separately,
so none is mirror-symmetric. Shelf gets a smaller slice of the roll because its thin face
survives placement far more often (an even roll made it 43% of islands). The outline is a
polygon on Chebyshev samples (`BOULDER_U`), and that exact polygon is both drawn
(`draw.js`) and collided against (`boulderHit`, shared by ship, bullets and bombs) -
verified to agree within 1px. `hl` is world-px keyed off the REFERENCE radius, so the
island covers the same world-x on every device. Placement (`_fitIsland`) checks both
passes at every outline sample against that sample's own bounds and every overlapping
spike, falling back to a shorter island (`BOULDER_STRETCH_FALLBACK`) before giving up.
Measured over 8 day-seeds to wx 60000, circle -> island: count 109 -> 108, narrow pass
median 1.89 -> 1.93 / min 1.48 -> 1.46 player diameters, length median 1.7 -> 3.4 / max
3.8 -> 5.8 diameters; 70% of islands get their full stretch. `test-cave.js` re-checks
both passes along the whole outline.


### Coin system (moved from docs/agents/coins.md, 2026-09-21)

```javascript
const GAP_PER_COIN_FRAC  = 0.075 / 0.43;   // bonus halfGap added per coin
const GAP_BONUS_MAX_FRAC = 0.19  / 0.43;   // cap: max halfGap bonus
const GAP_DECAY_FRAC     = 0.015 / 0.43;   // bonus lost per second
```

**Why they stopped being absolute (do not revert).** A fixed number of px added to a base
corridor that shrinks `H*0.34 -> H*0.163` is a curve-flattener by construction: the bonus
is easy to hold (chicane gold sits on the centreline the player already flies), an expert
holds it at ~66% of cap all run, and it grew from 1.00x widening early to **2.01x deep**.
The corridor actually flown narrowed 10.6 -> 8.6 ship diameters against a designed
11.0 -> 4.2. As fractions it is flat at ~1.40x from score 100 on and the flown corridor
narrows 10.6 -> 5.9: the corridor is the base curve TIMES a constant instead of PLUS one.

**If the deep run needs tightening, the lever is supply or `GAP_BONUS_MAX_FRAC`, not
`DEEP_DECAY_PEAK`** - swept 1.0 / 1.6 / 2.5 / 25.0 over 100 expert runs each, the held
bonus moved 0.850 -> 0.821 and the per-band corridor not at all. Coin supply refills the
bar far faster than any of those rates drain it, so the cap binds, not decay.

**Chicane gold is gated in SECONDS, not world-px** (`CHICANE_GOLD_GAP_SEC`,
`worldPxForSec()` in `world.js`, applied in `maintainStalactites`; flat at every depth
since `CHICANE_GOLD_EARLY_MULT` was deleted). Deep, `stalSpacing()` sits on its 50px
floor at a 0.62 chicane probability, so nearly every chicane wants to drop a centred gold
coin on the line the player threads anyway. A fixed distance keeps shrinking in seconds
as `scrollSpd()` climbs forever - the 340px gate still measured 2.09 coins/sec deep
against the ~0.2/sec that pins `gapBonus` at its cap, and the consequence was that the
effective half-gap ran flat at ~0.34*H for the entire run: **the whole 0.34 -> 0.163
narrowing was cancelled out.** A time gate is flat in coins/sec at every depth by
construction. Two implementation constraints:


### Coin type progression (moved from docs/agents/coins.md, 2026-09-21)

**Power-up SUPPLY is paced in real seconds, not just by weighted share**
(`POWERUP_MIN_GAP_SEC` / `POWERUP_GAP_EARLY_MULT`, enforced in `makeCoin`;
`blueClock`/`redClock`/`greenClock` in `state.js`, ticked in `update.js`). The weighted
roll has no notion of real time, so as `coinSpacing()` tightens and `scrollSpd()` climbs,
every type's coins-per-second climbs with them - measured deep, the shield stack was full
87-100% of the time and slow-time active 38-85% of the run. Four rules, all load-bearing:

- **Orange (ammo) is deliberately exempt** (`test-math.js` guards it). Bullets auto-fire
  every 0.32s, so a 5-shot pickup drains in 1.6s - there is no stock to pin, and with
  firing modelled the player is armed only 2-9% of the run at every depth.

**Gold's share also gets an explicit extra cut with depth** (`GOLD_DEEP_DECAY`, applied in
`makeCoin`), phased half over the score 34-233 ramp (`t`) and half over the 233-900
marathon (`_prog2`), so gold keeps thinning long after `t` maxes. **The two legs are
redistributed differently and must stay that way:** the t-leg spreads proportionally
across whichever of blue/orange/green are already active (never a flat
leftover-to-green fallback, which would bend green's gate open early), while the `_prog2`
leg goes to green alone - red/blue/orange are all flat past score 233 while green is the
one type designed to keep growing. A single blended split let every capped power-up drift
past its ceiling by the plateau (red ~26% against a 21% cap), which surfaced as a real
player complaint ("too many shields").

**Blue's stack cap is 6.0s** (cut from 8.0 on 2026-09-11; ELECTRIC's 12/15 scaled with it
to keep its documented +50%). Slow-time measured active 38-85% of the run past score 233,
which makes the blue coin the baseline pace rather than a rescue and works against the
"`scrollSpd()` never plateaus" rule. **The 4.0s per coin is untouched** - the swoop is the
mechanic; what changed is how far a streak can run the window out.

**Poison/bomb/drain cadence is a real-time CLOCK, never a per-candidate percentage**
(`poisonClock`/`drainClock`/`bombClock` in `state.js`, ticked in `update.js`; once past a
jittered `nextPoisonAt`/`nextDrainAt`/`nextBombAt`, the next coin that actually clears
placement becomes that type). A percentage per coin *candidate* silently assumes every
candidate becomes a coin - `coinBlockedByStal()` rejects ~90% of them, varying with
difficulty, chicane density and day archetype, so the cadence players saw was ~10x rarer
than intended and drifted with conditions no formula could predict. The clock is immune to
rejection rate, day archetype and screen width by construction. Intervals `POISON_INTERVAL_SEC` / `BOMB_INTERVAL_SEC` / `DRAIN_INTERVAL_SEC`
(`constants.js`) target ~20s poison / ~16s bomb / ~30s drain; bomb is deliberately more frequent than poison, because a reward
landing at least as often as a punishment reads more generous. Their first clock target
counts from `HAZARD_START_WX`, so none lands inside the safe opening flight.

**Coin rendering ("Gegenstand" - do not go back to glossy gems or add a frame)**
(`draw.js` `drawCoin` / `COIN_OBJECTS`). Each coin draws the thing it does: gold = gem
with two outward chevrons (the corridor widens), blue = a Sanduhr that runs through in 4s,
red = violet Wappenschild, orange = a Fadenkreuz, green = horseshoe magnet with its poles
toward the ship and sparks drifting in, bomb = red bomb with a burning fuse, poison =
Giftflasche, drain = inward Strudel. A player learns the type from the object without
being told. **No frame:** a hexagon / dashed-hazard-ring frame was built and removed on
the user's call - at ~17pt it shrank the object until you could not tell what it was.
Objects draw at `COIN_OBJECT_SCALE` (1.5) of the hitbox radius, gold a little more
(`COIN_OBJECT_BOOST`). Flat facets lit from above, same material as the ship, **zero
`shadowBlur`** (the old path spent 5-6 per coin). Gold moves no more than the blue coin -
no spin, no flip, a slow shallow chevron breathe. Purely visual: the hitbox is still
`COIN_R * COIN_SIZE_MULT`. Study: https://claude.ai/artifact/Cqn7gYiN5ZXneyTA2BwTXb (variant 1)


### Coin bonus and placement (moved from docs/agents/coins.md, 2026-09-21)

- **Coin bonus is a real difficulty lever, not a marginal aid**: `GAP_PER_COIN_FRAC` = 0.075/0.43, `GAP_BONUS_MAX_FRAC` = 0.19/0.43 of the corridor's own half-gap (see Coin system above) - one coin adds ~17% to the halfGap and a maxed bonus 44%, at every depth. Coins are essential by design, not a small nudge - don't shrink these back down to make the bonus merely "helpful." The 12.0 change from absolute px to corridor fractions is **not** a weakening of that lever: it is exactly as strong as it always was early (wx=0 is a byte-exact no-op) and now equally strong, rather than disproportionately stronger, deep.


### Addictive systems (moved from docs/agents/screens.md, 2026-09-21)

**Milestone moments**: 75, 100, 150, 200, 250, 300, 400, 500, 600... Step size widens with
score via `milestoneStep()` (`world.js`): 25 up to 100, 50 up to 300, 100 up to 1000, 250
up to 3000, 500 up to 10000, 1000 beyond - **uncapped**, same "never just endurance at a
fixed pace" philosophy as `scrollSpd()`. A flat +50 step past 100 meant a strong player
hit a milestone every ~50 points, every one already-maxed `!!!` - noise, not a reward.
Big floating text + gold particle burst + ascending chord; `milestoneFlash` decays over
~0.6s. Four tiers (`triggerMilestone` in `input.js`, `sfxMilestone`): `!` below 100, `!!`
from 100, `!!!` from 200, `!!!!` from 1000, so a genuinely deep milestone still reads as a
step up.

**The ladder is seeded at `MIN_REAL_RUN_SCORE` (75).** The band SHAPE below 100 is still
25 points; only the starting rung moved. The safe opening flight makes 50 the minimum
score of any completed run, so the 25 and 50 rungs fired for 100% of runs, for free,
before the player had done anything. 75 is the first rung a player can actually miss.
Everything at and above 100 is untouched. **No score gate anywhere in the game may sit at
or below 50**, and that number moves with `SAFE_START_WX` - see the `MIN_REAL_RUN_SCORE`
doc block in `constants.js`.

**Don't drop the 25-point band below 100 again without new data.** It was dropped once on
the argument that it "fired 3 milestones before a weak run even reaches 100" - true, and
the wrong test: it counted milestones per run instead of the share of runs that fire one
at all, which was 13%. `test-math.js` asserts the whole ladder. If revisited, the number
that matters is the share of REAL runs that fire a milestone.

**Death freeze frame** (`DEATH_REPLAY_SEC`, `drawDeathFreeze()` in `draw.js`,
`markDeathHit()` in `update.js`, `deathHitX/Y/R` in `state.js`): for the first **0.70s**
after a fatal hit the death panel does not paint at all. The world is already frozen
(`update.js`'s `dead` branch advances nothing but `deadT`), the wrecked ship keeps
rendering in red, and a reticle contracts onto whatever landed the hit - because through
11.0 the death screen's entire answer to "what did I do wrong" was the word "dead" and a
number, against a measured beginner run of 0.9s of flight.

- The panel's own alpha is the only thing offset. (The button row's `deadT > 0.95` fade
  and `input.js`'s `DEATH_INTERACTIVE_SEC` gate, 1.1s, both moved +0.2s when the freeze
  went 0.40 -> 0.70 - restarting costs 0.2s more than before, the one deliberate
  exception.)

  **Don't turn either back into a position check.** `pbPassed` used to test crossing
  `bestSX` (the previous best run's death distance), drawn as a dashed gold PB line. Since
  `score` includes `bonusScore`, a coin-heavy run overtakes the old best *score* before
  reaching its *distance*, so the two signals disagreed on which fired first and read as a
  bug. `bestSX` still backs the passive gold ring (`bestMarker` in `draw.js`) and the share
  card's PB marker, which are legitimately about position.


### World rank (moved from docs/agents/screens.md, 2026-09-21)

The death screen's right column leads with the player's standing on the daily
leaderboard plus the movement since their last run, and the local list below it shrinks
to 3 rows to pay for it. With no rank available (offline, no Game Center / Play Games
session, first submit still in flight) the slot takes the all-time best instead. The list
is three rows either way since 13.0: five rows plus that BEST block is the tallest this
column gets, and it overlapped the button row on a real 17 Pro Max. When this run placed
outside the three, the last row is given to it with its real rank number, so "where did I
land" still has an answer.

**Hidden below `WORLD_RANK_MIN_FIELD` participants** (`constants.js`, currently 50, via
the shared `worldRankWorthShowing()` used by both the death screen and the title
screen's leaderboard rail badge). A live check of the web leaderboard on 2026-09-10
found 0-4 distinct players on most days, which renders as "#1 / 2" - a standing whose
real message to the player is "nobody else is here." Under the floor both surfaces fall
back to exactly what they already do when no rank is known. Only the total is gated,
never the rank value, so a genuinely deep field with the player at #1 still shows. Raise
or drop the floor as the real player base moves.


### Death screen ("Debriefing") (moved from docs/agents/screens.md, 2026-09-21)

Rebuilt 2026-09-13 on the report that the screen had looked the same since version 1 and
read as dated. It was not ugly, it was **systemless**: 491 lines setting 13 font sizes and
39 hand-mixed colours at 27 hardcoded H-fractions, every line individually centred on its
own column anchor (so both edges of both columns frayed with text length), with nine
`measureText` shrink-to-fit escapes papering over the missing grid. Five rules replace
that, and each is load-bearing:

2. **One accent, and it is the day's own rock** (`getTheme().wallBase`). The panel used to
   be hardcoded blue on all seven days - the one screen that closes out the daily run was
   the only surface in the game that did not know which day it was, while world, title
   screen and share card all tint from `WEEKDAY_PALETTES`. Gold stays reserved for shards,
   green for a positive rank delta, and **red is now only the death marker**: the old red
   "TOT" headline was the largest thing on screen while saying the one thing the player had
   just watched happen, and it competed with `drawDeathFreeze()`'s reticle, which is what
   actually points at the cause. The headline is gone and the score is the hero. A record
   pulses in the day accent rather than cycling the whole hue wheel. (The title screen's
   world line cycled the hue wheel too until 2026-09-16; it now takes the day accent as
   well - see "Typography and title accent".)

4. **Buttons inside the card** (it used to end at `H*0.82` with the row floating at
   `H*0.905`, which is why it read as something pasted over the game), with PLAY AGAIN
   filled in the day colour and MENU/SHARE as quiet ghosts.

5. **The score gets a scale.** A bare number never answered "was that good?" - the rail
   under it runs to the all-time best, or, when the run is nowhere near it, to the next
   milestone (`milestoneStep()`), which is the bar a short run is actually playing against.
   Median real run is ~22 points, so that is the common case, not an edge case. Whichever
   of the two the rail is not naming, the right column or the stats line still names.

**Every vertical step is `max(H-fraction, type-derived)`** (the `step()` helper). This is
the one structural hazard of this screen and it is not defensive padding: `FS` is keyed to
`UI_H`, which has a **floor of 600** (`constants.js`), so on a short landscape phone
(H = 371 on a 12 mini) every font stays full size while every H-fraction shrinks by 15%.
Pure H-fractions put a 25px list row into a 17px slot at that size - measured, not
hypothetical, and it is the same collision class that produced report after report on the
old layout. Anything added here must follow the same rule.

**The run band yields when space runs out.** It sits in the left column under the chips,
the only thing on the screen that belongs to this run alone, and not across the full width
because the right column (rank + three rows + stats) reaches `H*0.67` at 952x436 and would
leave it 0px. It degrades in three steps - full band, band without its label, no band - so a
run that earns every reward at once pushes the band out instead of overlapping it.

**The band holds the run's scenes** (2026-09-13, `constants.js` `SCENE_*` doc,
`draw.js` `captureRunScenes`): one real frame per sector reached (captured
`SCENE_CAPTURE_LEAD_WX` after each boundary, inside `drawWorld()` before notifs and
flashes, cropped around the ship), the frozen death frame last with a red edge (red stays
the death marker), then a dashed slot naming the next sector - the "how far can I get" the
score alone never answered. Short of room, frames drop in this order: deepest reached
sectors first, then S0, then the next-sector slot; the death frame always stays. Label is
`T.flown · T.sector n`, no new strings. Canvases are pooled across runs; a rewarded continue
drops only the death frame (`dropDeathScene()` in `grantRevive`). `drawRunProfile()` held
this band before and is still the fallback when no death frame exists; it remains the share
card's picture. (It was also once tried as a faint full-panel backdrop here and rejected - as
wallpaper behind text it is noise.)

**Empty state:** only list rows that exist are drawn, and the row count is additionally
clamped against the button row's top edge, which is computed before either column draws. The old layout always drew five, so
the common case rendered as four placeholder dashes under one number - an emptied-out full
state rather than a designed empty one.


### Death screen rewards (moved from docs/agents/screens.md, 2026-09-21)

- **The death screen's rewards are a wrapping chip row, not stacked lines**: ship unlock,
  mastery level-up, mission payout and shards used to be three `if`s all targeting `H*0.78`
  and all suppressing each other, so a good run could earn all three and be shown one; the
  fix after that concatenated them onto one shrink-to-fit line. Since the 13.0 rebuild they
  are chips that wrap within the left column, so every reward a run earned is visible at
  once. Ship unlock still outranks a mastery level-up (two ship-coloured chips at once reads
  as a glitch); nothing else suppresses anything.


### Procedural tunnel (moved from docs/agents/difficulty.md, 2026-09-21)

Two overlapping sin waves, amplitude and frequency scale with difficulty (`_prog`).
`_prog = Math.min(Math.sqrt(scrollX / 14000), 1)` - sqrt easing: fast early ramp, plateau near max. Reaches max difficulty at 14000 world px (~score 233).

```javascript
_wA1     = lerp(H * 0.07,  H * 0.12,  _prog);   // wave amplitude 1
_wA2     = lerp(H * 0.035, H * 0.055, _prog);   // wave amplitude 2
_wF1     = lerp(0.0025,    0.0048,    _prog);    // wave frequency 1
_wF2     = lerp(0.0060,    0.0115,    _prog);    // wave frequency 2
```

- **Corridor width + wave amplitude** use `gapProgAt(wx)` (`world.js`): flat at 0
  (widest, `H*0.34`) through `GAP_EASY_WX` = `SAFE_START_WX` = 3000 (~score 50, where the safe flight ends), then **linear** (a sqrt
  ease front-loads the narrowing, which was the complaint) over `GAP_RAMP_WX` = 90000,
  so `H*0.163` is only reached at wx=93000 (~score 1550, was ~233). Half-gap
  old -> new: score 200 0.176 -> 0.328, 500 0.163 -> 0.293, 800 0.163 -> 0.257.
  `EARLY_WIDEN_WX` 12000 -> 24000. Wave *frequencies* stay on `_prog` (re-pacing
  `sin(wx*f)` at large wx scrambles phase).


### Flight plan (sectors) (moved from docs/agents/difficulty.md, 2026-09-21)

**Densities are rates per reference second, not world-px spacings** (`world.js`
`sectorRate` / `sectorEnvelope`): `spacing = worldPxForSec(1 / rate)`. Stalactite slots
`STAL_RATE_S1` 2.0/s x `STAL_GROWTH` 1.14 per sector, 1.08 from `SECTOR_GROWTH_TAPER`
(S8); mines `MINE_RATE_S3` 0.28/s x 1.2, then 1.1; floors 50 / 200 px unchanged, so rates
grow without limit and every run still ends ("mines guarantee an eventual death" holds).
Each sector is a **sawtooth**: the first 20% runs at 55% density (the breather, with 1.5x
coin candidates as the payout), then ramps 80% -> 115%. Coins: `COIN_RATE_SAFE` 0.75/s in
S0, 0.95/s in S1-S3, x0.985 per sector after, floor 0.8/s.

**Hull scratches** (`HULL_SCRATCHES` = 2, from the tunnel entry, for the **whole run**;
`update.js` `hullScratch`): a lethal-wall contact spends one - clamp, bounce, "SCRAPE!"
notif, HUD diamonds bottom-right - instead of ending the run. Counts as a hit for the
No-Hit achievement. **A rewarded continue repairs them** - see Ad cadence. **The grace after a scratch is wall-only** (`WALL_GRACE_SEC`,
`state.js wallGraceT`): the wall clamps instead of scratching again, but stalactites,
mines, boulders and shots stay lethal and the ship does not blink. It was the full
`HIT_INVULN_SEC` while scratches expired at S3; carried into the deep run that would let a
player scrape a wall on purpose to pass through a stalactite field. **Scratches forgive
wall mistakes only; direct hits are the shield's job.** A plain shield at the same moment
was measured and rejected - it mostly boosted the good tier (+72% median) by eating a
stalactite later.

**Known residual:** experts still hit a reaction-time wall at S10-S11 (death 63% / 77% per
sector, was 100% at S7-S8). A slower `stalLenFrac` leg and a slower chicane-probability
ramp were both tried and measured as no-ops, so the lever left is speed itself.


### Difficulty scaling functions (moved from docs/agents/difficulty.md, 2026-09-21)

Two-phase difficulty system:

- `_prog  = Math.min(Math.sqrt(scrollX / 14000), 1)` - main ramp (sqrt eased), 0→1 over first 14000px (~score 233)

- `_prog2 = Math.min(Math.max(scrollX - 14000, 0) / 40000, 1)` - inferno, 0→1 from 14000→54000px

All of these are then multiplied by the day's `DAY_ARCHETYPES` entry (`world.js`), so a
given day runs a bit denser or sparser than the base curve.

```javascript
scrollSpd()    // 230 → 400 → 560 px/s at W=600, scaled by W/600 (W capped at 956), then an uncapped sqrt tail
stalSpacing()  // rate per ref second per sector, see Flight plan (floor 50)
stalLenFrac()  // 0.46 → 0.64 → 0.76 fraction of halfGap (hard cap 0.80)
coinSpacing()  // rate per ref second per sector, see Flight plan (floor 175)
mineSpacing()  // rate per ref second from S3, see Flight plan (floor 200)
cannonSpacing()// 4200 → 2400 → 1500 px between cannons (floor 1200)
chicaneProb    // 0 from CHICANE_START_WX, faded in over 6000px, 0.24 → 0.42 (hard cap 0.62)
```

At score 233 (`_prog` = 1) the full corridor is `2 * H * 0.163`. A maxed `gapBonus`
widens it by `GAP_BONUS_MAX_FRAC` (1.44x), the same factor it widens the wx=0 corridor
by - coins matter just as much at high difficulty as they ever did, they just no longer
matter *disproportionately* there. Pre-12.0 this same maxed bonus was a flat `H*0.19`
at every depth, which at the plateau was **2.17x** - more than doubling the corridor
the difficulty curve had just spent 233 points narrowing.

**Onboarding corridor widen** (`earlyWidenAt()`, `world.js`): the base curve's wx=0
half-gap (`H*0.34`, corridor 68% of screen height) already reads as narrow to a player
who hasn't yet found the hold-to-thrust feel, so `earlyWidenAt(wx)` adds extra half-gap
on top of the base curve - `H*0.09` at wx=0 (walls reduced to a sliver each side, corridor
~86% of screen height), smoothstepped down to 0 by `EARLY_WIDEN_WX` (`world.js`, 24000 / ~score 400 since
2026-09-13) so it rejoins the hand-tuned base curve exactly, with no kink. Added in both `refreshWave()` and `halfGapAt()` so rendering/
collision (`boundsAt`) and placement (`boundsBase`, via `halfGapAt`) agree - same pattern
as `deepChamberAt`.


### Speed never plateaus (moved from docs/agents/difficulty.md, 2026-09-21)

- **`scrollSpd()` never plateaus**: every other difficulty knob (`stalSpacing`, `stalLenFrac`, `coinSpacing`, `mineSpacing`, wave amplitude/frequency) caps once `_prog2` saturates, because those define corridor *geometry* and pushing them further would make the tunnel unnavigable. Scroll speed has no such ceiling - it only shrinks reaction time - so past `_prog2 > 1` (score ~900) it keeps climbing forever via a sqrt-eased tail (`base + sqrt(_prog2-1)*90`), intentionally so a long enough run is never merely "endurance at a fixed pace." Don't re-add a hard cap here.


### Deep-run variety (moved from docs/agents/difficulty.md, 2026-09-21)

Past `_prog2 = 1` (score ~900) every corridor geometry knob is capped and only
`scrollSpd()` moves - so a five-digit run was one variable, speed, getting twitchier
against a frozen corridor. `DEEP_VARIETY_WX` (the switch-on point for the shape morph,
chambers, deep coin-line shapes and the palette drift) is **9000 (~score 150)**, moved
there from 54000 -> 30000 -> 9000 on the same leaderboard argument as the Boulders
section: at the old values essentially no real player had ever seen any of it. Full
numbers in the doc comment above `DEEP_VARIETY_WX` in `world.js`.

It is safe at any value because every feature is bounded *relative to the same wx
unmorphed* (the `test-math` energy guard holds at any wx, chambers only ever widen). Two
things deliberately did NOT move with it: the **speed pulse** (still gated on
`_prog2 > 1` in `scrollSpd()` - surging above a still-ramping trend is a different
proposition from surging above a flat one) and the **apex-biased mines**, which keep
their own `DEEP_APEX_WX` = 54000 because that one is flagged below as an unplaytested
fairness risk.

- **Shape morph** (`deepMorphAt`, folded into `refreshWave` and `boundsBase`): the two
  corridor waves' **amplitudes** are rescaled by a seeded per-day sequence of characters
  (`DEEP_CHARS`: even / sweeps / chop / near-straight), each holding
  `DEEP_CHAR_WAVELEN` world-px then smoothstepping into the next. The a1/a2 splits are
  picked so `wA1*wF1 + wA2*wF2` (peak corridor velocity) never exceeds ~1.02x the
  same-`wx` unmorphed value - a different *ride*, never more wiggle-energy than today.
  **Frequencies are deliberately left untouched**: changing the frequency of `sin(wx*f)`
  at large `wx` scrambles accumulated phase and needs a phase-integral rework.
  `test-math.js` guards inertness below the plateau, the <4% energy ceiling across 40
  day-seeds, and boundary continuity. Segment 0 has its own entry ramp (the same
  30%-of-wavelength blend later segments spend blending OUT, spent blending IN), so
  `wx <= DEEP_VARIETY_WX` stays exactly inert and everything past it is seamless - without
  it the morph jumped from inert to fully-hashed in a single world-px at the boundary.

- **Speed pulse** (`scrollSpd()`): past `_prog2 > 1`, a seeded swell of up to
  `+DEEP_PULSE_AMP` (12%) **above** the trend over `DEEP_PULSE_WAVELEN` world-px
  (`swell = 0.5 - 0.5*cos(...)`, in `[0,1]`). **Surge-only - it never dips below the
  trend** (it was +-8% around the trend until 2026-09-08, i.e. half of every cycle the
  deep run decelerated, which reads as the game getting easier). Each breath's trough
  sits exactly on the trend, and the trend itself still climbs forever, so the speed
  envelope only ever rises; only the within-breath ease-back varies.

- **Chambers** (`deepChamberAt`, `DEEP_CHAMBER_PERIOD`/`DEEP_CHAMBER_PEAK`): a rare
  seeded window (~55% of 15000px periods) where the half-gap balloons to 2.1x on a sine
  bump then settles - a breather, never a hazard (wider is always navigable). Applied to
  `_halfGap` in `refreshWave` **and** `halfGapAt()` so `boundsBase` / coin+mine placement
  follow the room. The sub-window never touches a period boundary, so the factor is
  always 1 (continuous) at the seams. This is the one thing that legitimately breaks
  "the corridor only ever narrows" past the plateau, by design.


### Warp portal (moved from docs/agents/portal.md, 2026-09-21)

Reward set-piece, not a hazard - the third verb ("escaping") next to reacting
(stalactites) and committing (boulders). The one way in is a hoop in the corridor
(`makePortal`/`maintainPortals`/`_makePortalAt`, from `PORTAL_START_WX` = 3000,
~score 50) calling `triggerWarp(accuracy)` (`src/systems.js`) when flown through.
Long-form rationale and the audit numbers: `docs/design-history.md` -> "Warp portal".

**There is no warp coin, and don't reintroduce one** without a silhouette that reads at
`COIN_R` - the 11.0 coin read as an unidentifiable "pill" and was removed 2026-09-13 on
request, along with `WARP_COIN_INTERVAL_SEC`, `nextWarpWx`, its `rngCoin()` draws,
`T.notifWarp` and the `Math.random()` duration fallback.

**The ring's cadence is a DUTY CYCLE, not a world-px number** (`portalSpacing()`,
`world.js`, `lerp(6500, 10000, progAt) * (1 + 4*prog2At)` - do not revert to a
progAt-only curve). Growth is keyed to `prog2At` because `progAt` saturates at score 233
and any flat-widened candidate pushes ring #2 past score 250, i.e. most players would
ever see one ring. Measured now: one ring per 11-46s across the score bands, warp live
5.7% of the run, hazard-immune 11.0%. **Re-measure the duty cycle, never the world-px
number, before moving this again** - the 11.0 curve read as reasonable and was 8-13x too
frequent (warp live 54.6%, a 1.58x score rate on the shared leaderboard).

**The hit window IS the drawn radius** (`Math.max(p.r, PR*1.6)`, never a flat `PR*3.2`),
so the accuracy gradient spans the picture honestly. **A warp-vacuumed coin banks in
full but does not raise the combo** (`systems.js`, the `warpVacuum` branch) - letting
them increment let the combo's quadratic term manufacture 11-54 bonus points per warp,
worst at low score. A combo *earned* before arriving still pays on every vacuumed coin;
that part is skill and is kept deliberately.

**What a live warp does.** For `WARP_DUR_MIN..MAX_SEC` (~1.1-1.6s, picked linearly by
the crossing's accuracy - dead centre earns the max), `scrollSpd()` is multiplied by
`warpMult` (`state.js`, rolled once at trigger from `WARP_MULT_MIN..MAX` 2.2-2.8x
against the player's live `_prog2`, held fixed for the whole warp; capped at
`_prog2 >= 1`). `warpScrollFactor()` (`world.js`) is the mirror of `slowScrollFactor()`
and is folded into the identical five call sites. The corridor widens (`WARP_GAP_MULT`,
eased like `gapBonusVisual`, **`boundsAt()` only, never `boundsBase()`** - no placement
decision may depend on a player state), every stalactite/mine/boulder/cannon-shot is
skipped and drawn ghosted at `warpFade`, and every gold coin on screen is auto-collected.
Power-up coins still have to be flown to. The music surges via `bgmSetWarp` (mirror of
`bgmSetSlow`, same `_bgmNode.playbackRate`): 1.35x on trigger, gliding back to 1.0x -
deliberately far under the gameplay 2.2-2.8x, because a track played that fast reads as
chipmunked, not fast.

**A blue coin collected DURING a warp is banked, not started** (`state.js slowPending`,
released on `update.js`'s warpTime falling edge next to the `HIT_INVULN_SEC` grant, which
also arms `bgmSetSlow`). Same cap, so banking can never buy more than flying it normally.
Started immediately it would be unfeelable (0.6x against 2.2-2.8x is still faster than
normal) and would drain 27-40% of its window while the player is hazard-immune anyway -
and it broke the music, since both helpers share `playbackRate` and `cancelScheduledValues`.
The HUD shows a banked slow as the cyan bar held full, dimmed and pulsing: a draining bar
would lie, nothing would look swallowed. `triggerWarp` still clears a slow that is
*already* running ("you are now fast, not fast-and-slow-at-once").


### Daily run card (share) (moved from docs/agents/share.md, 2026-09-21)

The image is deliberately a picture of the **run**, not a score badge. Since the 2026-09-20 rebuild it
carries the **debriefing's own content** (`draw.js drawDeathScreen`), because that screen
already answers "what happened" better than the card's own story did: the run's scenes
(one real frame per sector reached, the death frame last with a red edge, then the dashed
next-sector slot), the score against the bar it was actually playing (all-time best, or
the next `milestoneStep()` when the run is nowhere near it), the world rank, and every
reward as a wrapping chip row. What deliberately does **not** cross over is the death
screen's right column - `TODAY TOP`, the run counter, the shard payout and its daily cap

The corridor profile (`drawRunProfile`) stays as the second picture, a strip under the
band, and takes the band's whole slot when no death frame exists (a revive drops it). It
is sampled as a rolling average whose window scales with run length - drawing
`boundsBase()` literally is accurate but renders a deep run as a seismograph, since ~60
wave periods get packed into 1100px.

**Two cuts from one renderer** (`_shareCardCanvas(portrait)`): landscape 1200x630 for the
desktop clipboard copy, **portrait 1080x1350 for a share sheet**, which is what every
native and mobile-web share actually feeds - chats, stories and feeds are all vertical,
and the landscape card arrives there as a thin band whose score renders at a third of its
size. The link-preview proportion is not lost: an unfurled *link* is drawn from the site's
own `og:image`, never from this PNG.

**The footer is never conditional.** Tagline, `flytunl.ch/play` and a QR sit under a
hairline on every card. Until 2026-09-20 the URL was the *else* branch of the world rank,
so every card good enough to be worth sharing carried no address at all - forwarded as an
image (screenshot, story, any picture-only network) it was a number from a stranger with
no way back to the game. The header carries the **date** for the same reason: the tagline
promises "the same tunnel for everyone today" and the picture never said which day.

Gated by `shareWorthy()` and by `shareAvailable()` so it never renders without somewhere
to send the card. The card crosses the JS->native boundary as a base64 PNG (the only
channel a canvas has), which is why the background is a flat wash rather than a radial
gradient - that one change took the payload from ~670 KB to ~180 KB. Measured again
2026-09-20: the portrait cut with a scenes band is ~290 KB (1080x1350 is 1.9x the
landscape cut's pixels, and the frames are photographic). If that ever needs to come
down, the lever is the scene thumbnails, not the wash.

**The app gate is the DAY, not the career** (2026-09-20). It was `score >= 200 ||
((newBest || newDailyBest) && score >= MIN_REAL_RUN_SCORE)`, which runs backwards to the
pride curve: a new player's every run is a personal best, so the button is on constantly
in week one and then goes dark once the all-time best settles above what a normal session
reaches - against the red-team sample (median real run ~22, median daily best ~70) almost
nothing in a real player's week clears either branch. Now a run also qualifies at
`SHARE_NEAR_BEST` (90%) of **today's** bar (`dailyBest || best`, the same `_fireBar` rule
ON FIRE uses), which resets every morning. The web branch is untouched: there the share
is the funnel, so any run past the floor offers it.

**The link is identical on every target** (2026-09-20). The app used to share bare
`/play/?r=`, on the stated theory that it had no way to hand a ghost off - not true:
`web.js _tunlParseWebParams()` is not `isWeb()`-gated, `state.js` consumes `?g`/`?s`
there too, and the Universal/App Link wiring reloads the page with the whole query
string. So the app was stripping three parameters all three targets understand and
shipping a card whose tagline the link could not make good on.

`SHARE_URL` in `share.js` is the only place the public marketing URL is written down in
this repo; the store listing pages themselves live in the Schedly repo's `wwwroot/tunl`.


### Ad cadence (moved from docs/agents/economy.md, 2026-09-21)

Every 4th death **and** at most once per 120s of wall clock, above `MIN_REAL_RUN_SCORE`
(75, `constants.js`; mirrored as `minScoreForAd` in `AdsManager.swift`/`.kt` and
`AD_MIN_SCORE` in `ads-web.js` - keep all four in sync), never with Remove Ads. That
floor was 25 everywhere until 2026-09-14, which the 12.0 safe opening flight had silently
turned into a no-op - see the `MIN_REAL_RUN_SCORE` doc block. The wall-clock floor is the rule that actually matters: a good run lasts only
20-36 real seconds, so a pure every-Nth-death rule put a full-screen ad in front of
engaged players roughly every 90 seconds. When the floor blocks, the death counter is
rolled back one so the two rules don't compound into a much longer gap than intended.

- **Rewarded continue** (8.1) - offered once per run past score 25 on death, revives the
  run **and repairs the hull back to `HULL_SCRATCHES`** (2026-09-19, on request:
  `grantRevive` also resets `hullScratches`/`wallGraceT` and says so with a `+HULL`
  notif). Without it the ad bought a few seconds at the hardest point of the run, since
  spending the scratches is usually what got the player there. Safe: scratches are
  wall-only and run-scoped, no placement, `rng()` or leaderboard number reads them.
  **An extra shield on top was considered and rejected (2026-09-19, user's call)** - the
  revive already recentres the ship, fires a bomb clear and grants `HIT_INVULN_SEC`, so a
  shield would stack a direct-hit absorb on that and blur "scratches forgive wall
  mistakes, direct hits are the shield's job"; the one time a shield was measured at the
  scratch moment it mostly boosted the good tier (+72% median). If it is ever revisited,
  measure death cause by sector per tier first - hull scratches are worth least deep,
  which is where revives happen. See the Rewarded continue notes in `constants.js`.

- **Web has no rewarded video, so the offer slot carries the app pitch instead**
  (2026-09-19, `constants.js WEB_CONTINUE_PROMO_SEC` = 15s, `draw.js`
  `drawWebContinuePromo`). `rewardedAdReady` is false forever on web (the Ad Manager
  network code in `ads-web.js` is still a placeholder and AdSense rejected the site), so
  the one moment a player most wants what the app has said nothing at all. Now the ring
  appears anyway, captioned `T.secondLifeApp` ("second life - in the app") and carrying
  "+1" rather than a play triangle, and a tap opens a card - day accent, the player's own
  ship, both store buttons - for exactly the length of a rewarded video, dismissible from
  `WEB_PROMO_DISMISS_SEC` (2.5s) like an ad's skip. **It never grants a revive** (the
  pitch is that the second life is app-only, and a free one on web would outrank an app
  player who watched an ad for it on the shared leaderboard), and **the caption is honest
  before the tap** so nothing here is a bait-and-switch. `isWeb()`-gated end to end; both
  apps still decide on `rewardedAdReady` alone.


### Ship unlock economy (moved from docs/agents/economy.md, 2026-09-21)

- **`cost` shards** - earned from collected coins (`runCoins`, banked at death), capped
  daily by `DAILY_SHARD_CAP` = 160. The 3 daily missions and the once-per-day rewarded-ad
  bonus (`SHARDS_AD_REWARD` = 20) are exempt, so the real ceiling is
  160+20+30+40+50 = **300/day**.

SOLARIS (the 8th and last ship) needs 5600 shards and 180 stardust (~half a year at the
daily floor). The Stardust doc block in `constants.js` has the worked timelines per player
tier and why neither currency alone can do this job.

**The shard ladder (240/320/560/1280/2400/4000/5600, cumulative 14400) is set just under
what each tier's gate implies at ~80 shards/day, so stardust is the binding constraint at
every tier** and SOLARIS still lands on day 180 exactly. **Re-run the numbers before
changing either side - a shard-side raise silently re-breaks the gate schedule.** Do not
revert to the old ladder; it made the top three tiers effectively unreachable and flipped
the binding constraint to shards at VOID, i.e. the stardust system stopped doing any work
for the entire top half of the roster (`docs/design-history.md` -> "Ship unlock economy").

**Hangar liveries (cosmetic, phase 1 of the cosmetics concept).** Six finishes (`LIVERIES`
in `constants.js`: FACTORY free, STEALTH 80, STRIPE 120, SPLIT 200, CHROME 320, AURORA 520
shards), bought in a Paint sheet opened from a PAINT pill on the ALL SHIPS sheet, which
only appears once AMBER (`LIVERY_GATE_SKIN`) is owned, so the first paid ship stays the
first shard goal. Rules, each load-bearing:

- **Every finish is built from big masses** - a whole half of the hull (SPLIT), a rim
  (STEALTH), a band across the span (STRIPE), a full-hull gradient (CHROME/AURORA). In
  flight the ship is only ~2*PR across (~35px at the W cap), where the first pass's fine
  patterns (a carbon weave, pinstripes) were invisible and the finishes read as not worth
  buying. Detail that only resolves on the hero ship may sit **on top of** a mass, never
  instead of one - and a light mass must flip dark on a pale ship (PEARL/NOVA) or it
  disappears again.

- **Every finish moves in colour** (STEALTH's rim breathes, STRIPE runs a pulse down the
  band, SPLIT cycles its spine line, CHROME's specular sweep throws the two hue
  neighbours, AURORA drifts four bands at two rates) - paint that only sits there reads as
  a recolour, and a recolour is not worth shards. The motion is **one** gradient fill or
  stroke riding `gtime` per frame, never particles or a second pass over the hull.

- **Each finish carries one signature mark** (STEALTH neon facet seams, STRIPE wing
  chevrons + tip caps, SPLIT a clean lit seam with wing-root lips, CHROME a hard reflected
  horizon, AURORA four polar-light curtains at three hues - +-45, the only finish allowed
  past the usual +-24 - plus rim and sparkles). Audited at 150px, where a mere recolour
  still looked cheap.

Three traps from that audit, worth not repeating: **a mark on the NOSE is invisible**
(the canopy and leading-edge highlight draw after this overlay); **small repeated details
read as noise, not paint** (SPLIT shipped a sawtooth divide for one iteration and was
reported as odd - teeth on a top-down planform read as damage); and **an additive wash has
no headroom on a white hull** (PEARL/NOVA blew out to plain white), so on a pale ship the
curtains paint with `source-over` instead of `lighter`.

**Unlock All Ships IAP**: a real-money non-consumable (`unlock_all_ships`, alongside
`remove_ads`) that force-unlocks every ship, current and future (`allShipsOwned` in
`state.js`, **re-applied on every load** rather than snapshotting which ships existed at
purchase time). $9.99 versus `remove_ads` at $2.99 - the standard "unlock everything"
tier, not a whale price, but higher than Remove Ads because it skips up to a year of daily
return and these ships carry real gameplay perks (the buff/nerf table above `SKINS`), not
just cosmetics. Shop UI in `draw.js`'s `showShop`; the purchase/restore bridge is
product-ID-keyed in `IAPManager.swift` and `BillingManager.kt` (they mirror each other
exactly - see their doc comments). **Shards and stardust are untouched by this purchase** -
a separate entitlement flag, not a currency grant. Both products exist live in App Store
Connect and Play Console; `Configuration.storekit` stays for local testing only.


### Audio bus and loudness (moved from docs/agents/audio.md, 2026-09-21)

- **`MASTER_GAIN` = 1.6.** The mix used to measure ~-24 LUFS integrated while mobile games
  and the AdMob interstitial after every 4th death sit near -14 to -16 - the ad was louder
  than the game it interrupts. Now near -18 LUFS.

- **Loudness hierarchy** (loudest-50ms; music bed -19.7): death -13.2, shield break -17.0,
  milestone -17.8, shield/magnet -18, cannon fire -20.6, coin / near-miss / combo -21.4,
  thrust -22.7, UI -27.7. **The rule is warnings > rare rewards > routine pickups > the
  thrust bed.** Match any new sound into this, then re-measure.

- **Low-end layers do not exist on a phone speaker.** Everything below ~300-400 Hz is
  rolled off on device - which is where the thrust voices (85-340 Hz), the death roar and
  the bomb/mine booms live - so a flat RMS measurement flatters all of them. Each carries
  a mid-band partner (`THRUST_PRESENCE_GAIN`, the 400-1400 Hz crunch layers in
  `sfxDie`/`sfxBomb`/`sfxMineExplode`). The thrust presence layer is deliberately shared
  by all eight ships, so the per-ship balance measured in 2026-09-05 is untouched.

- **The death impact is on frame 0.** `sfxDie` is the reverse of the old spool-up roar,
  which takes 1.3s, so its crash used to land 1.22s after the collision - after
  `drawDeathFreeze()` had finished - and the hit frame itself was silent. Hull thump, mid
  crunch and crack fire at `t`; only a quiet debris settle is left at the tail.

- **Spool-up is a low turbofan, "rollendes Grollen"** (`sfxEngineSpoolUp`). Lowpassed air roar 150 -> 700 Hz +
  rumble under a slow 2 -> 8 Hz tremolo, a 40 -> 150 Hz buzz-saw and one quiet 70 -> 260 Hz
  sine, on a rev curve (`t^pw` in log-frequency, slow start). The user's brief was "low,
  may stay low, like an airliner turbine": **do not add partials above ~700 Hz** - if it
  needs presence on a phone speaker, lean on the buzz-saw harmonics, not a higher whine.
  Study (holds the rejected variants): https://claude.ai/artifact/D7D9hELLqBerVNddPgPk4X

- **Both tracks loop on `loopStart`/`loopEnd`, never the raw buffer**, with the seam
  crossfaded into the material before the loop start (`_bakeBgmLoop` - one baked buffer,
  one source node, so `playbackRate` effects still work). They are ordinary masters with
  their own fade-out, so looping the whole buffer played a fade, a hole and a fade-in every
  pass. Play track (`the_mountain`, the Nebula track, 72s): `BGM_LOOP_START/END` 11.53 / 38.96 = 16 bars at 140 BPM,
  0.857s equal-power crossfade. Title piano (`the_mountain_documentary`): 18.0 / 114.0 with a 4s crossfade. **The files
  are never re-encoded to fix a seam** (the "encode once from the source" rule in
  `audio.js`), so the same constants hold for the `.web.m4a` builds.

- **Death plays the song's own ending.** `die()` collapses the loop, then
  `_playBgmOutro()` fades in the track's last ~10s (from `BGM_OUTRO_START` 61.75) through
  its own gain node; nothing loops it, so the death screen ends in silence until the title
  screen's music. `_stopBgmOutro()` cuts it on restart, revive and return to the title.
  Only when the play music was actually sounding. `commitDeath()` deliberately does NOT
  start the title music, so the ending plays through the continue offer AND the debriefing
  to its last decay; the piano only returns on the title screen.

- **Stereo, centred on the ship** (`_sfxOut(x)`): cannon fire, mine blasts, rock hits and
  stalactite cracks pan by screen x relative to `PX`, capped at `SFX_PAN_MAX` 0.6;
  ship-local sounds stay centre. **The `Math.SQRT2` in front of the panner is
  load-bearing** - a mono sfx into `_master` is upmixed to full level per channel and the
  equal-power panner puts it at 0.707, so without it every panned sound is ~3 dB quieter.

- **Per-call variation** (`_vary`): +-3-4% pitch, +-1.5 dB on bullets, cracks, cannon,
  rock hits.

- **Hazard telegraphs, audio only (no `rng()`)**: `sfxCannonArm` `CANNON_ARM_SEC` (0.4s)
  before a cannon fires, usually while it is still just off the right edge; `sfxStalCreak`
  while a loose falling stalactite is on screen, lasting exactly until its detach. Both
  ~-28 dB, under a coin.

- **Cave reverb** (`_caveSend`): one shared generated convolver per context - early rock
  reflections, 8ms pre-delay, a tail darkening and dying over `CAVE_VERB_SEC` 0.9s,
  unit-energy IR so `CAVE_VERB_WET` (0.7) is the level. Sends only from impacts, blasts,
  cracks, cannon (fire + arm), creak, shield break, hull scratch and the death crash;
  coins, UI, pickups and the thruster stay dry, the bomb keeps its own `_bombVerb`. Not
  ear-checked on a device yet - `CAVE_VERB_WET` is the knob.

- **Settings: music and sound are three-level** (`musicLevel`/`fxLevel`, `state.js`;
  FULL -> LOW -> OFF per tap, stored '1'/'low'/'0' so old saves read the same). Levels ride
  `_musicLvl`/`_fxLvl` behind each bus, **never `_musicBus.gain`, which `musicDuck()`
  owns**. `AUDIO_LOW_GAIN` = -8 dB. Vibration deliberately has no toggle (no room).


### Approach over the city (moved from docs/agents/onboarding.md, 2026-09-21)

`src/approach.js` (doc block at its top). Every run opens over the day's metropolis at dusk
(three parallax silhouette layers, beacons in the day colour) and flies through a rock mouth
into the safe opening flight; the title screen IS that city. Every run, PLAY AGAIN included,
reaches the cave 4s later than before (`APPROACH_SEC` = `START_RAMP_SEC` + 4, user's call: the
start stays the same every time). If it is ever shortened, keep it above ~2.3s or the ship
launches through the mountain foot.
"ENTERING THE TUNL" (`T.entering`, 15 langs) shows over the city; the world banner and the
score wait for the cave. Concept: https://claude.ai/artifact/ECrpmHcPeTsREMwEtK6vNs

- **No soft walls (2026-09-19, "keine Gummiwände mehr").** Over the city the mountain face and
  the screen edges only bounce the ship; from the mouth on (`approachUpdate`) the tunnel rule
  applies at once: a wall contact spends a hull scratch, with none left it kills. The whole
  soft-wall layer (translucent field, dents and rings, `safeWallBump`, `wallsSafe()`,
  `SAFE_FIELD_*`, `SAFE_BUMP_*`) is deleted. Near-miss and the red danger flash now run from
  the tunnel entry; the "walls now deadly" hint fires as the ship enters.

- **The tunnel start was darkened with it** (`DEPTH_LIFT` 0.15 -> 0.05, `DEPTH_MOUTH_ALPHA`
  0.24 -> 0.10): lit by a city at dusk, the old values made the cave a bright olive hall,
  lighter than the sky outside. Sector steps keep their ratios.


### Onboarding (moved from docs/agents/onboarding.md, 2026-09-21)

**The first ~50 points of every run are an open, hazard-free flight** (2026-09-13, from
beginner feedback "too hard, frustrating, deleted it"; `SAFE_START_WX` doc block in
`constants.js`, `safeOpenAt()` in `world.js`). Until world-x 3000 the corridor is pushed
out to the screen edges (`boundsAt()` only, never `boundsBase()`), easing shut over the last
1800px. **No stalactites, mines, boulders or cannon fire** until `HAZARD_START_WX` (3400);
boulders and cannons only from their sectors (`BOULDER_START_WX` S4, `CANNON_START_WX` S6),
so no shot lands inside the zone. Coins and the warp
portal still appear. **The walls are lethal from the tunnel entry** since 2026-09-19 (see
Approach): two hull scratches cover the first mistakes. Until then they were SOFT - they
bumped the ship back, drawn as a translucent field with contour lines, dents and rings -
and that whole layer was removed on request ("keine Gummiwände mehr"). The "walls now
deadly" notif fires as the ship enters the tunnel, on a player's first
`WALLS_LIVE_HINT_RUNS` runs. Every run counts normally.

Fair by construction: identical for every player and screen, all offsets are fixed
world-px, and `test-cave.js` mirrors the start cursors. Consequences worth knowing:
every score now starts with ~50 nearly-free points, so the leaderboard baseline shifted
up, and hazard content that sat below score 100 (first stalactite 25, mine 30, boulder
85, cannon 100) moved just past it - the old leaderboard audit numbers (median daily best
70) predate this. The same day it was briefly a 3-run off-record "training flight" with
normal runs safe only to score 50; unified on request once both had the same rules.

**The launch ramp is 1.3s** (`START_RAMP_SEC`, `constants.js`, applied in `update.js`).
The run opens with the ship flying up into frame and levelling out, with `py`/`vy`/
`shipPitch` driven by the ramp rather than by the player - so it is time the player
cannot act in. Held at 1.3s through 11.0; cut in 12.0 after the same red-team replay
measured what that costs the audience the onboarding exists for. A beginner's median run
is **1.0s of flight**, so the ramp was longer than the game, and the full death-to-death
loop (1.3s ramp + 1.0s flight + 0.9s `DEATH_INTERACTIVE_SEC`) was only **31%** time the
player could act in. At 0.5s that is ~42%. Strong players are unaffected either way - at
a 17.7s median run the ramp is noise - so this is purely a first-minutes fix. **Restored
to 1.3s on 2026-09-13 on the user's explicit request** - the longer launch animation looked
better, and that was chosen over the ~42% interactive share. Don't cut it again without
asking.

On top of that, **every run opens with a level glide**: gravity is withheld until the
player's first hold press or `HOLD_GATE_MAX_SEC` (`constants.js`, 2.55s since 2026-09-19, was 2.25s), so the ship
flies dead level and never drops before the player acts. This applies to PLAY AGAIN
restarts too - `input.js` no longer pre-sets `holding`/`hasHeldThisRun` on the restart
tap, so a restart opens exactly like a fresh title-screen start rather than mid-thrust.

**The opening coins teach RELEASE** (`ONBOARD_ARC_WX` / `ONBOARD_ARC_FRAC` in
`constants.js`, applied in `makeCoin()`). Everything above teaches thrust; nothing taught
that letting go is the other half of the control scheme, and a text hint for it is ruled
out (see below). The runway alone doesn't cover it: the ship launches at H/2 with the
corridor ceiling ~H*0.43 above it, so at net-up 1800 px/s^2 a player who just presses and
holds hits the ceiling in ~0.46s. So over the first 2200 world-px the coin line is forced
onto a gentle arc that starts **below** the launch line (verified at +35 to +37px on
every seed sampled) and rises above it for the second coin - take the first by letting go
and gliding down, take the second by holding and climbing. Amplitude tapers to 0 by
`ONBOARD_ARC_WX` so it rejoins normal scattered placement with no seam. `rng()` is
consumed either way, so coin *types* and the whole downstream seeded stream are
unchanged - only y positions move, exactly like the deep-run coin-line shapes.

**Do not re-add a title-screen control hint.** A "HOLD to climb / RELEASE to fall" line
under HOLD TO FLY was added in 5.0 and removed the same day after seeing it on a real
device: it read as redundant next to HOLD TO FLY directly above it, it crowded the
RANKS/CHALLENGE row below it, and the attract-mode ship flies straight through that exact
line of the screen. The reasoning that motivated it (the title screen never says that
releasing is half the control scheme) is real but is better served by the runway, which
teaches it by letting the player feel it. The `T.hold` string it used has been deleted
from all 15 locales - don't reintroduce a translated string for a UI element that doesn't
exist.


### Typography and title accent (moved from docs/agents/visuals.md, 2026-09-21)

`src/fonts.js` (loaded second, right after `web.js`) defines the only two font stacks the
canvas uses: `FONT_UI` (Chakra Petch - logo, labels, buttons, body) and `FONT_NUM`
(JetBrains Mono - numbers that count or line up: live score, death-screen score/best/rank/
list, title stat values, rail badges, the share card's big score). Every `ctx.font` string
interpolates one of them; there is no literal family name anywhere else. Until 12.2 all of
it was `'Courier New',monospace`. Design study with the reasoning:
https://claude.ai/artifact/QPvLrDmGiU6przXNwXLV9y

- **The fonts ship as base64 woff2 inside `fonts.js`**, not as files, because a `.js` in
  `src/` is the one thing iOS (folder reference), Android (`copyGameFiles` copies
  `src/**/*.js` only) and `build-play.mjs` (script concat) all already carry. Subset with
  fonttools to Latin/Latin-1/Latin Ext-A/General Punctuation (+ basic Cyrillic for the mono),
  ~44 KB total. Chakra Petch has no Cyrillic, so Russian falls through to JetBrains Mono per
  glyph; ja/ko/zh/ar/hi fall through to the system face exactly as they did under Courier.
  The Medium cuts are registered as weight 400 (the code only ever asks for bold or default).

- `main.js` holds the first frame on `fontsReady`, capped at `FONT_WAIT_MS` (400ms).
  Headless Chrome's `--virtual-time-budget` never settles while a FontFace is loading, so
  screenshot via DevTools protocol with real waits instead.

- **The TUNL wordmark no longer assumes a monospace grid.** `drawTitleScreen` measures cap
  height off 'T', stem width off 'I' and per-letter advances, and strokes the U channel from
  the real 'U' ink box with chamfered corners, at 0.51x the stem (full stem weight read as
  too heavy on device). Set `textAlign`/`textBaseline` BEFORE those `measureText` calls -
  bounding boxes are relative to the current alignment.

- **The title's left column spaces itself by measured ink, not only by H-fractions**
  (`colGap` in `drawTitleScreen`): world line, planet line and the REKORD plate each move
  down if the line above would come closer. WebKit and Chromium place `textBaseline
  'middle'` differently for Chakra Petch, so the world name overlapped REKORD on an iPhone
  12 mini while Chrome at the same 812x375 looked fine. Test layout on WebKit, not only Chrome.

- **HUD score is FS*0.072, not 0.085** (JetBrains Mono figures are ~28% taller than
  Courier's). Score, BEST and the world intro banner are placed on the ALPHABETIC baseline
  from measured ink, never on `textBaseline 'top'`/`'middle'`: WebKit puts the em-box top
  of these fonts ~15pt lower than Chromium, which on an iPhone 12 mini pushed BEST into the
  banner. The banner also never sits above the HUD stack (`hudY`).

- **Title screen accent = the day's `wallBase`**, same rule as the debriefing: logo halo and
  glow, the U, underline, world line, the ALL SHIPS pill and rail button rims (the floor light
  under the hero ship was removed 2026-09-19). The hero ring and ship keep the SKIN colour. The planet line went
  neutral so the order reads logo > world > planet. Deliberately NOT done from the study:
  a PLAY button (tapping anywhere starts a run, and see Onboarding on title-screen CTAs)
  and rail text labels (no room between the ring and a 5-icon rail at 667x375).


### HUD instrument, web frame (moved from docs/agents/visuals.md, 2026-09-21)

- **No parallax background - tried and removed the same day (do not re-add).** Two far rock
  silhouettes scrolling behind the walls (proposal 5) read as "extremely confusing" in
  playtest, even after their contrast was cut to near the void colour: in a game whose
  whole skill is reading where the walls are, any second set of wall-shaped edges moving
  at a different speed competes with the real ones.


### Depth light (moved from docs/agents/visuals.md, 2026-09-21)

`constants.js` `DEPTH_LIGHT_*` doc, `draw.js` `depthLightAt()` / `drawWorld()`. The void
behind the walls is no longer a flat `WEEKDAY_BG` at every depth: it is **lifted toward the
day's own `wallBase` and steps darker at each sector boundary** (S0 5% since the 2026-09-19 approach, was 15%; then 62% / 34% / 14%
of that, plain `WEEKDAY_BG` from S4, each step eased over `DEPTH_STEP_EASE_WX`), and a
**warm cave-mouth light** (warm white tinted 60% toward the day's rock) falls in from behind
the ship off the left edge, fading out by S4. Softened 2026-09-16 ("too glaring"): alpha
0.30 -> 0.24 (-> 0.10 with the 2026-09-19 approach), tint 35% -> 60%, gradient centre moved to `DEPTH_MOUTH_X` = -0.30W so its hot
core is never on screen, and a 6-stop falloff (`DEPTH_MOUTH_STOPS`) instead of a 3-stop cone. The title screen is the approach's city now, not the mouth.
Three rules, each from the variant study
(https://claude.ai/code/artifact/ea963ae1-1c8b-4bf4-9587-c2f90286d666):

- **Never literally bright.** A light-to-dark ground was measured and rejected: the
  near-white PEARL ship, gold coins, the white score and every additive `'lighter'` glow
  lost most of their contrast exactly where beginners fly. `DEPTH_LIFT` and
  `DEPTH_MOUTH_ALPHA` are capped low on purpose.


### Ship rendering (moved from docs/agents/ship-render.md, 2026-09-21)

**Envelope (do not grow it):** span +-0.98r, nose +1.40r. The old nose reached 1.72r,
~17.6px ahead of `update.js`'s forward collision probe (+0.7*PR), so it visibly slid
through stalactites; the old span stopped at 0.92r, so the PR circle killed ~8% before
the wing visibly touched. `PR` itself is untouched - this is purely visual.

**The brand marks are generated from this same geometry** (2026-09-13).
`branding/gen-ship-glyph.mjs` mirrors `SHIP_OUTLINE` / `SHIP_FACETS` and the facet
tone maths and writes the ship into the four SVG masters (app icon, Android adaptive
foreground, iOS launch logo, Play feature graphic) between `BEGIN/END generated ship`
markers; `branding/export-icons.sh` then pushes the rasters into iOS, Android, the
Play listing icon and the site. Run both after any hull change - hand-maintained
copies are why the icon, both splash screens and every favicon still showed the
pre-12.0 needle (nose 1.72r, span 0.92r) after the game had stopped drawing it. The
homepage's eight ship chips (`flytunl-site/home.src.html`) carry a flat silhouette of
the same outline. Two deliberate deviations in the marks, both for legibility at
favicon size: the shadow-side facet tones are damped (a 54%-toward-black facet
disappears into the `#04040e` icon ground) and the animated spine running lights are
dropped. See `branding/README.md`.

**Rock roughness is switched off, and the code now short-circuits accordingly.**
`ROCK_ROUGHNESS_MAX` = 0 (`draw.js`), so `_wallJagged` and `_stalOutline`'s `jAmp` both
resolve to zero - but until 2026-09-14 they computed the full value-noise stack first
and multiplied it away afterwards. At `RSTEP` 3 that is ~320 wall samples per frame,
twice each, three `_rockNoise` per call, two `Math.sin` per noise: about 3900 sine calls
per frame producing 0, plus 12 more per on-screen stalactite. Both now return early on a
zero amplitude (measured 30.8 -> 2.5 us per frame's worth of wall samples), and the
returned value is bit-identical at any non-zero roughness, so flipping the constant back
up still behaves exactly as before.


### 3/4 side view in flight (moved from docs/agents/ship-render.md, 2026-09-21)

The cave is a side section - gravity down, stalactites from the ceiling, a dusk skyline in
the approach - and the ship was the one thing in it drawn from above. The **flying** ship
(player, ghost, wrecked death frame, and the in-scene ship on the title screen) is now
rendered from a small 3D model of the same K5 hull (`draw.js` `_ship3dFaces` /
`_buildShip3D` / `drawShip3D`), rolled `SHIP3D_ROLL_BASE` = 60 degrees out of the top view
and projected orthographically, flat-shaded from screen-up like the facets. **Hangar, hero
portrait, shop cells and the share card stay top-down** (`drawShip`): the hangar is a
portrait, the flight is a flight. `PR` and every collision test are untouched - this is
draw-only, no `rng()`, no placement input. `SHIP_VIEW_3D = false` restores the flat hull
everywhere with no other change. Variant study (five views, a flyable lab, the coverage
curve): https://claude.ai/artifact/Q9gDK8SdVrCYm9rU9biZdJ

- **60 degrees is a measured middle, not a taste call.** At 45 only the near wing read and
  the picture reached just 0.55-0.8 `PR` vertically against the hitbox circle (0.98
  top-down, the flat hull's envelope rule); at 90 it is simply today's top view. At 60 both
  wings read and the span is back to ~0.85 `PR` (0.71 wings swept). `test-collision.js`
  asserts the drawn hull never reaches PAST the circle and never past the flat nose (1.40r)
  at any roll or sweep, and that it still fills >= 0.60 of it while flying. The lever for
  more coverage is `SHIP3D_ROLL_BASE`; `SHIP3D_FIN_SCALE` measurably is not (+0.01 between
  1.0 and 1.8 - at this roll the SPAN carries it).

- **The roll follows the climb rate** (`+-SHIP3D_ROLL_AMP` = 10 deg, damped spring in
  `update.js stepShipRoll`, ratio of `MAX_VY` so it stays screen-independent): climbing
  turns the back toward the camera, falling the belly. A second read on the daumen next to
  the nose. Deliberately NOT a free-swinging wobble - an earlier "schwingt nach" variant
  reads as noise in a game whose whole skill is reading distances, same argument that
  removed the parallax rock.

- **Swing wings (F-14), keyed to the speed the player feels** (`SHIP3D_SWEEP_*`,
  `shipSweep`): the outer panels pivot about `SHIP3D_PIVOT`, spread at the slow start and
  folded ~64 deg back at the difficulty plateau, driven by `scrollSpdBase x
  slowScrollFactor x warpScrollFactor`. A **blue coin throws them forward past spread**
  (`SHIP3D_BRAKE_DEG`, an air brake) and they fold back exactly as fast as the slow-time
  glide returns the speed; a **warp folds them in half a second**. The panel is slender for
  a reason: a long-chord delta panel simply disappears under the glove when swept.

- **Liveries paint the 3D hull through the same `_drawLiveryOverlay`.** The finishes are
  authored in planform coordinates, and at roll `a` the top surface projects to exactly that
  planform squashed by `sin(a)`, so the overlay runs under that scale, clipped to the 3D
  silhouette instead of `shipPath`. The two things that cannot be expressed that way - the
  facet seams and the rim - come in as a `hull` argument and are traced in screen space (rim
  = the edges that only one visible face owns). Two 3D-only corrections: the seams run at
  half alpha and skip small faces (90 faces against the flat hull's 7 turned STEALTH into a
  lamp), and near edge-on (mid barrel roll) the pattern is skipped for those few frames.

- Cost: ~90 visible faces filled per frame against the flat hull's ~40 fills, no
  `shadowBlur` (the glow is one radial fill). If a weak device ever needs it, the obvious
  cut is caching the hull per roll/sweep bucket into an offscreen canvas.


### Cross-device fairness (moved from docs/agents/fairness.md, 2026-09-21)

**This is enforced by `test-cave.js`, not just asserted.** It replays the real spawners
frame by frame at six device sizes and compares the resulting obstacle lists byte for
byte, asserts the `SPAWN_AHEAD_*` budget table and re-checks every boulder's two passes.
**Run it after touching anything in `maintain*()` / `make*()` / the difficulty curves.**
Until 2026-09-11 the claim was simply false (six sizes, six different caves, diverging
from wx ~938). Four rules came out of that fix and all four are easy to reintroduce:

**`SPAWN_AHEAD_*` (`constants.js`) encodes an ordering invariant with a budget:**
`SPAWN_AHEAD_X + largest retry offset + inspection radius <= SPAWN_AHEAD_STAL`.
Stalactites are created first and furthest ahead, and every spawner that inspects the
stalactite array must sit far enough inside that horizon for its whole inspection radius
to be populated. This has been broken twice (cannons/boulders outside the horizon, then
the retry loops reaching back out past it) - the second time 15 of 18 boulders and 28 of
28 cannons were placed blind and 12 boulders had a pass sealed. Three rules hold it now:

- **Raise the horizon, never clamp the retry offsets** (`SPAWN_AHEAD_STAL` = 1550).
  Clamping boulders to what fits inside the old 600 would drop 15 of 18 of them,
  re-creating the near-extinction the retry loops exist to fix. Safe because each
  spawner owns its rng stream; the cost is a longer live stalactite array (~39 -> ~70).

**Coins are the fixed point for boulders and mines (2026-09-20).** `coinBlockedByStal` only
knows stalactites, so a coin (power-ups included) could land inside a boulder (~1% of
coins) or on a mine's bob range (~3%); the later spawners never looked at coins. Now
`_fitIsland` and `_makeMineAt` reject any placement within `PLACE_COIN_CLEAR_R` of an
existing coin (shorter island / next retry offset / none), in reference units so the verdict
is the same on every screen. **The coin never moves and is never dropped** - rocks and mines
yield, and boulder count is unchanged (107 over 8 days x 60000 wx, before and after), mines
262 -> 265. This needs the coins to exist first, so `SPAWN_AHEAD_COIN` went 500 -> 1500 (a
boulder probes 300 + 1000 retry + 100 half-length ahead; the coin's own stalactite budget
caps it at 1500 + 46 <= 1550). **Do not lower it or reorder `maintainCoins()` after
`maintainBoulders()`/`maintainMines()`**: coin and boulder verdicts would then depend on frame
timing, i.e. on screen width. `test-cave.js` asserts both the reach budget and 0 overlaps.
It guards the budget, not the order: its `step()` repeats update.js's call order by hand, and
with today's 1500 budget swapping the order measurably changes nothing (checked 2026-09-21).
Not covered: falling stalactites (they move) and portal rings.

`_makeMineAt`'s tip-push radius lerps 300 -> 90 over `_prog2` for the same reason - at
50px stalactite spacing a flat 300 left no vertical room at all past the plateau.

- **Horizontal** (how fast the cave scrolls past): `scrollSpd()` multiplies by `W/600`
  and obstacle spacing is fixed in world-x, so reaction time per obstacle at a given
  score is `∝ 1/W`. Hence **W is capped at 956** (`constants.js`) - without it an
  Android tablet (W ~1280) faced the shared cave ~1.75x faster than a small phone. The
  cap is a no-op on iOS (`TARGETED_DEVICE_FAMILY = 1`) and clamps large Android devices.
  Residual: small phones still get slightly *more* reaction time - the acceptable
  direction.

- **Known residual, not addressed:** `PR = W*0.018` vs corridor `∝ H`, so hitbox/corridor
  tracks aspect ratio. iPhones are all ~2.17 so it is negligible on iOS; a squarer
  Android tablet with H capped at 520 is ~20% more forgiving. Fixing it means keying
  `PR` off H, a feel change needing its own playtest.


### Canvas size (moved from docs/agents/physics.md, 2026-09-21)

`W = Math.min(window.innerWidth, 956)`, `H = Math.min(window.innerHeight, 600)` - **W is capped at 956 (iPhone 17 Pro Max landscape width) on every platform** for leaderboard fairness (see "Cross-device fairness" below); H is capped at 600 for consistent difficulty (520 on Android-app, 440 on web). A device wider than 956 letterboxes left/right. H also drives `_FEEL_SCALE` - see "Screen-independent feel" under Physics constants.


### Physics constants (moved from docs/agents/physics.md, 2026-09-21)

```javascript
// values below are quoted at _H_REF (440pt); every device multiplies by _FEEL_SCALE = H/_H_REF
const GRAVITY = 1300;  // px/s² downward
const THRUST  = 3100;  // px/s² upward when holding (net: 1800 up)
const MAX_VY  = 1080;  // terminal velocity cap
```

**THRUST has already been walked back twice on real player feedback - read
`docs/design-history.md` -> "Physics tuning" before touching it.** Short version: tuned up
hard chasing a "Flappy Bird snappy" feel, called "too fast" by real players, walked back
3400 -> 2700, felt floaty, settled at **3100** (net-up 1800 vs net-down 1300). GRAVITY and
MAX_VY are untouched throughout. **The input model is UNCHANGED** - hold-to-thrust is an
acceleration ramp, not Flappy's instant velocity impulse.

**Frame-rate-independent integration (do not revert).** `update.js` integrates the ship
with the TRAPEZOID - `py += (vyPrev + vy) * 0.5 * dt` - not `py += vy * dt` after the
velocity update. The latter pretends the ship spent the whole frame already at its
end-of-frame speed, overshooting by `0.5*a*dt^2` every frame; because that error scales
with FRAME LENGTH, the ship flew a measurably different trajectory on every refresh rate -
a bigger inequity on a shared daily leaderboard than anything `_FEEL_SCALE` and the W cap
exist to equalise. Replaying a bit-identical input schedule now gives a **0.000px** spread
across 12-144Hz. `test-sim.js` drives the real `update()` at eight refresh rates against
the exact solution, so a silent revert fails. (Until 2026-09-21 `test-math.js` asserted a
copy of the integrator instead, and a revert of the real line passed.)

**Screen-independent feel (do not revert - explicit rule).** GRAVITY/THRUST/MAX_VY are
quoted at `_H_REF` = 440pt (iPhone 17 Pro Max landscape height, where the feel was tuned
and player-tested) and **every device - apps and web alike - scales all three by
`_FEEL_SCALE = H / _H_REF`.** Because the corridor half-gap also scales with H, every
trajectory is geometrically similar to the reference: same fraction of the corridor
covered per second, same time-to-cross, identical felt snappiness on a 375pt iPhone 12
mini, a 440pt 17 Pro Max and a 520pt Android tablet. A bigger screen genuinely gets
steeper px/s² and a smaller one gentler, by design.

The web build clamps W/H to 956x440 - the 17 Pro Max's own landscape footprint - so
`_FEEL_SCALE` lands at ~1.0 and **web plays as a pixel-and-physics copy of the 17 Pro
Max**. There is no separate web feel tuning; the old `_WEB_FEEL` 1.3 multiplier was
deleted (it only existed to fight the floatiness of web's earlier 520 clamp).


### Player (moved from docs/agents/physics.md, 2026-09-21)

```javascript
const PX = W * 0.22;   // fixed horizontal position on screen (W capped at 956)
const PR = W * 0.018;  // radius (≈10.8px at W=600, ≈17.2px at the W=956 cap)
```

## Death sound: "Crash" replaces the balloon pop (2026-09-21)

User: the death sound "ist wie wenn ein Ballon zerplatzt", asked for a plane crash. Offline
render showed why: 96% of the old hit's energy sat below 200 Hz (inaudible on a phone), so a
device played only a 0.26 s 1.4 kHz crunch plus a 30 ms 2.6 kHz crack. Three level-matched
proposals (A Blechschaden: metal only, ~1.0 s; B Feuerball: impact + fireball, ~1.4 s;
C Absturz: dying engine + crumple + fireball, ~1.5 s) went to a listening page; the user
picked C. `DIE_LEVEL` matches the old sound's loudest 50 ms. The reverse-spool noise roar
that used to be the sound's identity is gone; the dying buzz-saw engine carries that link to
`sfxEngineSpoolUp` instead. A 25 Hz highpass on the death bus strips the DC offset the
`_distortionCurve` shapers leave after their sources stop. Not ear-checked on a device.

Round two, same day: C read as a timpani hit ("Paukenschlag", user). Its first 150 ms were
86-96% one tonal 100-140 Hz peak (spectral flatness 0.002): the sine-drop impact plus the
fireball bloom. Two new proposals, D Crash and E Crash hart, swapped the sine for a
low-passed noise thud and added a crunch-grain cluster (`_dieCrunch`) and tearing metal
(`_dieTear`); onset energy below 200 Hz went 94% -> 23%. The user picked D. Levels were
matched through a 400 Hz highpass (phone level) this time: a full-band match would have made
D ~10 dB louder on a phone, because C's full-band number was mostly sub.


## F-14 hull replaces the SR-71 (2026-09-22)

The user found the swing wings unrealistic on the SR-71 body and asked for an F-14 Tomcat
look for wings and tail, then for the top-down views too (hangar, shop, share card).
Concept study: https://claude.ai/artifact/83BUEJDUKVSVMjS6HVtUUE. Rules and constants now
live in `docs/agents/ship-render.md` "F-14 hull".

- **Rejected: the real 68 deg sweep.** Measured in-flight fill of the hitbox drops to
  ~0.51 r against the 0.60 rule; a leading-edge range that holds the rule was chosen (user
  approved "the hitbox stays").
- **Rejected: rectangular raked intakes** ("the square box up front, not aerodynamic",
  user). Replaced by pointed nacelle fairings.
- **Deferred: brand marks.** Icon, launch logo, Play graphic and the homepage chips keep
  the SR-71 for now (user's call); `gen-ship-glyph.mjs` was deliberately not rerun.
- **Top-down wings swept, not spread** (user, 2026-09-22): the spread planform read as a
  parked jet in the hangar; the swept one reads as speed. The flat hull is now the 3D
  planform at `SHIP3D_SWEEP_MAX`.
- **Sweep became three states** (user, 2026-09-22, in two passes): first "folded by default,
  the blue coin opens them", then the final rule - normal flight cruises BETWEEN the stops,
  a warp folds fully back, a blue coin swings fully forward, each easing back to cruise on
  its own effect clock. The sweep no longer tracks the scroll speed at all, so
  `SHIP3D_SWEEP_SPD_LO/HI` and the air-brake overshoot `SHIP3D_BRAKE_DEG` were dropped. The
  wings now double as a readout of how much warp or slow time is left.
- **Rejected: fitting the real 3-view** (2026-09-22). The user supplied the F-14 drawing and
  asked for it; pivot, taileron span, nozzle spacing and body width went onto the drawing's
  ratios and `SHIP3D_SWEEP_MAX` fell 34 -> 30 to keep the fill rule. Verdict: "uff das
  gefaellt mir nicht, vorher war besser". Reverted, and the fuselage was widened a touch
  instead (the user's own note on the same look). The deviations that remain are listed in
  ship-render.md and are all hitbox-driven.
- Found on the way: `test-collision.js` never checked the blue-coin brake (a vm `const`
  read as a context property came out `undefined`). The old hull reached 1.02 r there.


## Hangar paint kit (2026-09-22)

The six fixed liveries of 2026-09-17 (FACTORY, STEALTH, STRIPE, SPLIT, CHROME, AURORA) were
replaced by a kit - hull colour x pattern x accent x material x reactive effect, parts bought
once and combined per ship - after the user called them "langweilig, nicht abwechslungsreich".
Diagnosis: the "never change the hue" rule made every finish a brightness step of the same
ship, six fixed bundles gave six looks, motion only rode gtime, the set was bought out in ~15
days and nobody else saw it. The rule was replaced, not dropped: identity now lives in the
ship's light (glow, nozzles, strobes), which no paint touches. Concept page with the full
reasoning: claude.ai artifact "TUNL Lackiererei". Decided by Claude on the user's "entscheide
du": 3 presets per ship were dropped (per-ship kits cover it, and the sheet had no room);
STEALTH/CHROME became materials, STRIPE/SPLIT patterns, AURORA an effect swayed by the roll
(it absorbed the proposed PRISMA). Rendering moved to src/paint.js. The RANDOM and DAILY
PAINT buttons were built and then dropped the same day ("die Buttons Zufall und Tageslack
nicht anbieten"), with the daily-kit and shuffle code removed rather than left dead.

## Streak and stardust made visible (2026-09-22)

The audit that started this (a decision page, all ten proposals scored by the user) found
the retention system working and invisible: `streak` was counted on every rollover and drawn
nowhere - the `T.day` "DAY STREAK" label had existed in all 15 languages for versions
without ever being used - and stardust arrived as a silent `stardust += 1` inside
`startPlay()`. The Settings explainer mentioned neither the 7-day bonus nor the DIAMOND
paint, locked tiers showed `3/5 ✦` (arithmetic the game already knows the answer to), and
the wallet hid ✦ entirely at 0 and again after the last ship - so the number was missing on
the two days a player was most likely to ask about it.

Measured before deciding what to pay: at the ~80 shards/day a real player banks, shards bind
up to CRIMSON and the gates bind from ELECTRIC on (gate days 1/5/15/35/65/110/180 against
shard days 3/7/14/30/60/110/180). A perfect streak's bonus ✦ alone would move SOLARIS from
day 180 to 158 - for a player who is stardust-bound, which the lower half of the roster is
not. **That is why the week reward is paid in shards** (`STREAK_WEEK_SHARDS`, ~+7% on top of
a day's income, outside `DAILY_SHARD_CAP` like the mission and ad payouts) **and in paint**
(COMET at 14, ECLIPSE at 30, read off the monotonic `bestStreak`), not in more stardust. The
`stardustGate` schedule is untouched, so the gates still bind at every tier.

Shipped: `dayRollover()` split out of `startPlay()` and also called from `titleScreen()` (the
constants doc had described the grant as earned by opening the app since it was written, but
only a started run ever ran it); the arrival card on the title; the stardust chip on the
first death screen of the day; "in N days" instead of `x/y ✦`; the always-visible ✦ wallet
with its FLIGHT DAYS label; the stardust path panel behind a tap on ✦; the rest day
(`STREAK_GRACE_MAX`) absorbing one missed day; and one streak variant in the 19:00 reminder
from `NOTIF_STREAK_MIN` on.

Rejected in the same pass, by the user: a weekday dot strip for the streak on the title
screen and a "new cave in H:MM" countdown - the title screen's Dock & Drawer layout keeps
exactly one headline stat, and neither earned its place on it. Rejected on principle and not
offered: losing banked stardust on a broken streak, buying or ad-repairing a streak, a 30-day
login calendar, and a local-midnight day boundary (the cave and the leaderboard are UTC; the
fix for a confusing boundary is showing it, not forking it).

## Greek, the 16th language (17.1, 2026-09-23)

User's call: fill the settings language grid to 4x4 with Greek (`el`). `LANG_ORDER` puts it
after the Latin-script block and before Cyrillic, so the grid reads Latin, then Greek,
Cyrillic, Arabic, Devanagari, CJK. `draw.js` picks 4 columns above 12 languages; the panel
got shorter by one row, so the short-screen scale-down triggers less often.

Glyphs: Chakra Petch has no Greek, so Greek falls back per glyph to JetBrains Mono, like
Russian. The JetBrains Mono subset in `src/fonts.js` was re-cut from JetBrains Mono 2.304
Medium/Bold (Android Studio's bundled copy) with the old codepoints plus U+0370-03FF,
unhinted like the rest: +2.5 KB per cut. The store-frame fonts in `Screenshots/fonts/` were
re-extracted from it.

All-caps Greek drops the tonos, which `String.toUpperCase()` keeps ("ΝΈΟ"), so the two
places that uppercase a translated string at runtime go through `upperT()` (`i18n.js`).
Every other script is unaffected. Planet names stay Latin in Greek text, as in every other
language, because the game draws them in Latin.

## "Kurzweiliger": hazard graze chain + music follows the flight plan (2026-09-24)

The user asked how to make a run feel shorter/livelier and picked two of five proposals:
(1) reward flying close past hazards, (5) let the music follow the sectors (sound review
S1). Rejected in the same brainstorm without trial: new hazard types (the deep-run
drafts were already cut as not-TUNL), more HUD labels, parallax.

Graze: the wall near-miss was the only proximity reward, and the red-team audit had
measured coin greed as strictly dominant with no risk attached. A hazard graze pays on
the way out of the zone so a crash or shield hit never pays, and wall near-misses are
kept out of the chain because hugging the rock yields one every 1.5s. `GRAZE_PTS` 2 was
tried first: a pilot flying 35% off centre through S0-S10 took 18-21% of its score from
grazes, a leaderboard-visible inflation for flying that is not especially risky; 1 gives
10-12% (centreline ~1%). Grazes feed `runNearMisses`, so the nearMiss daily mission and
the dodge achievements get easier past S3 - before this change the centreline pilot
scored zero near-misses in a full S0-S10 run.

Music: one stereo master cannot grow stems, and a tempo-locked synth layer was rejected
because `playbackRate` (slow time, warp) makes the buffer position untrackable in WebKit
without drift. So: a per-sector lift + presence shelf (inaudible below S3, where most
runs end) and a build-and-drop at every boundary. Measured offline, not ear-checked:
the first riser level (0.05) sat 8 dB under the bed in the phone band and the first
lowpass target (1400 Hz, ramped over the whole build) dipped the highs by only 4 dB, so
both were raised (0.12, 900 Hz reached at 60% of the build).

## Sector build-and-drop removed (2026-09-25)

The 2026-09-24 S1 pass gave every sector boundary from S2 a build: `MUSIC_BUILD_SEC` ahead
the play lowpass closed to 900 Hz under a bandpassed noise riser, and the boundary snapped
it open. The user found it disturbing ("stoert"). The cause was the cadence rather than
the level: `SECTOR_SEC` puts a boundary every few seconds, so the music was muffled and
hissed at over and over, not on the track's beat, and a closing lowpass is also the death
sweep's gesture. Removed entirely; the per-sector intensity lift (gliding, no event)
stays. Rejected for now: a beat-quantized stinger (any per-boundary sound at this cadence
turns into a metronome).

## Energy console: the bottom HUD as one instrument (2026-09-26)

The bottom HUD was three flat 4px bars (gold, slow, magnet) on fixed rows, a row of ammo
dots with the word AMMO and a row of hull diamonds with the word HULL, each drawn on its
own. The user found it "nicht schlecht, aber schlicht". Concept page with live mockups
(https://claude.ai/artifact/Cm7MGTKfpRqtNmfvSZ77mN), all six proposals picked:
P1 honest magnet scale (`magnetTimeMax`; the bar divided by 3.0 while a second coin
stacks to 5.0, NOVA 11.0, so it stood full for up to 2s, NOVA 8s), P2 capsule lanes with
the coin object as icon, stacked without gaps, P3 magazine and armour plates showing
capacity, no `shadowBlur`, P4 gold grows from the centre between the gold coin's
chevrons, P5 pickup/expiry moments (lane spark, segment flash, last-second pulse at the
combo chip's rate, round ejected, plate shatters), P6 a dark plate behind the console.
P6 was removed the same day on the user's call (the plate lay over the floor edge);
the console sits straight on the rock. Score sparks are unchanged - a power-up coin sends a second spark
to its lane rather than redirecting the score's. `T.ammo` is no longer drawn; the string
stays in `i18n.js`.

2026-09-28, on the user's call: the two side rows swapped - hull plates left, magazine
right - so the star meter at the bottom-left edge sits next to the short hull row
instead of the up-to-ten-round magazine. Each row is mirrored, icon outermost: the
magazine's full rounds stay next to its icon, the hull's lost plates stay next to its.
Then, same day: the hull row moved right to sit centred between the star meter's bar and
the lane icons (`_hudGeo()` `hullX`), so both gaps read equal when the star shows.

## Opening gold fills the HUD lane (2026-09-27)

The user wanted the first gold coins to flow into the new gold lane "even if they don't do
much yet". They had banked nothing before `SAFE_START_WX` because a perfect collector would
otherwise enter sector 1 at 89-100% of the cap for up to 12.7s (26-day bot sweep, 4-9
opening golds). Offered: full banking, a one-coin cap, or a ceiling that drains to 0; the
user picked the drain. `SAFE_GOLD_DRAIN_WX` closes the ceiling to 0 at `SAFE_START_WX`, not
`HAZARD_START_WX` - the latter would have capped the golds in between, i.e. made score ~50
harder. Re-measured: opening peak 44-98% (median 78%), effective bonus at `SAFE_START_WX`
at most 0.7%; from there on unchanged. Same day: the HUD hull row was enlarged ~30% on request.

## Laser: a power-up that breaks boulders (18.0, 2026-09-27)

The user asked for a "laser, like the cannon, but it can destroy the rocks in the middle -
stronger than the shot". Concept page with the decision fields:
https://claude.ai/artifact/4jEGBUKiPVGV9QXGh3qoXM - every recommended option was picked,
all phases built in one go.

- **Supply: a relabel, not a roll.** Past a world-x cursor (`nextLaserWx`) the next coin that
  comes out of `makeCoin()` as orange becomes `'laser'`; jitter from `_deepHash`, never
  `rngCoin()`, so the cave's geometry is byte-identical to a build without it (`test-cave.js`
  replays every day with and without). Rejected: its own weight in the roll (moves every
  other share and re-rolls the cave from S4), an ammo upgrade (unreadable, ammo drains in
  1.6s), a hangar ship ability (economy-sized). Cost: a laser takes an orange coin's place,
  so deep ammo supply drops by roughly a third of the laser cadence.
- **Form: a beam for `LASER_SEC`**, not piercing bolts or one charged shot - it has to read
  as a different, stronger weapon. Crystals, mines and cannon shots in its line go at once;
  a boulder glows for `LASER_MELT_SEC` and bursts. The beam stops at the rock until then,
  so nothing behind it is hit early. Rejected: burning a tunnel through the island (needs a
  mutable outline in `boulderHit`) and shrinking it per hit (unreadable at deep speed).
- **From S4** with the boulders: every run below score 233 is untouched.
- **Cadence** (20-day spawner replay, 956x440): with `LASER_INTERVAL_SEC` 35 the laser waited
  for orange coins (every 10-22s deep) and landed only every 40-95s, first at score ~400.
  At 20 and a first landing 5-35% of an interval into S4: one every ~17s in S4, ~28-40s
  deeper, first at score ~270-460 (median ~340). Boulders come every ~4-5s from S4 on.
- **Effect** (real game, autopilot, 8 days, S3-S12, shields topped up): 0-3 lasers picked up
  per run (the autopilot does not steer for them), beam on for 0-7% of the frames, 5
  boulders burst over the 8 days, shield hits down ~3% overall. Not a difficulty lever.
- **Look:** ruby (`COIN_BASE_CLR.laser`), the first laser was a ruby rod. The coin is a cut
  ruby firing a short beam with a star glint; a rod-in-a-collar version read as a syringe
  in the first screenshot and was redrawn. Beam, glow and debris are additive gradients,
  no `shadowBlur`. A fourth energy-console lane.
- **Sound** (offline render in the real bus): pickup matched to `sfxMagnet` (loudest-50ms
  -17.9 vs -17.8 dB), hum under the thrust bed (-29.9 vs -24.2 dB, phone band -35.5 vs
  -29.9), the sizzle while burning lifts it to the thrust's level in the phone band,
  boulder burst matched to the mine blast in the phone band (-18.9 vs -18.6 dB), its hiss
  swelling in after the hit so the onset stays at ~15% above 1.5 kHz. Not heard on a device.
- **Sound study (same day):** a page with level-matched variants over the real play track
  (https://claude.ai/artifact/Mvavi3aXRtZG6AX9CbrLRj). The user picked "Mehr Geröll" for the
  boulder burst (crumbles more than it explodes) over the balanced build and "Mehr Knall";
  for the pickup (Lade-Sweep / Zapp / Rubinklang) and the hum (Summen / Sirren / Pulsierend /
  Tief und brummig) no pick was saved, so the built versions stay. Re-matched in the game's
  bus: burst -19.0 dB vs mine -18.4 dB loudest-50ms in the phone band, onset 12% above
  1.5 kHz, rubble audible to ~0.9 s.
- **"Der Laser macht die Boulder nicht kaputt" (same day, from play).** The straight beam
  sits at the ship's height and players fly a boulder's pass, so it only grazed the edge
  for 0.1-0.25s; the 0.35s burn (cooling while off the rock) broke 1 of 12 real boulders
  flown past, 12 of 12 when aimed at (simulator, real controls). The tests had missed it
  because the test island always sat on the ship's line. Offered: auto-aim, a wider/faster
  straight beam, or first touch breaks it; the user picked first touch, then asked for "a
  bit of glow and burn sound" but quick. Built: the first touch ignites the rock
  (`bo.burn`), it glows from a white-hot spot and sizzles (`sfxLaserBurn`, -25.4 dB
  loudest-50ms phone band, under coin -21 and shot -23.5) for `LASER_BURN_SEC`, then bursts
  whatever the beam does. Flown past: 8 of 12 now break; the other 4 were never touched.
- **`LASER_SEC` 2.5 -> 2.0 (2026-09-29, user: "fühlt sich irgendwie zu lange an").** The 2.5s
  was the concept page's recommended value, never measured. Cut on feel; not re-measured -
  the beam was on for at most 7% of frames, so balance moves little. Cost: with boulders every
  ~4-5s from S4 a laser more often runs out without touching one. The stacking cap follows
  (`LASER_SEC * 2`, now 4s).

## Frenzy: the star (2026-09-27)

User idea: an energy meter that fills and does "something cool", then specified: a Mario star,
invulnerable for a while, fly into everything and it breaks, earned by collecting everything;
later "warp soll auch belohnen". Concept v1 ("Jagdfieber", earned by grazes, walls and boulders
stay lethal) was replaced by v2 on that call. Rejected in concept: score x2 (invisible, more
coins), afterburner (= the warp), bullet fan (= the ammo coin), a rainbow star (hue-wheel rule).

Measured with `tools/frenzy-sim.js`: a planning pilot flying the real game (real physics, real
hit tests, reaction delay and a minimum press), five tiers - beginner/average median run 29/34
(like real players: median daily best 70, most deaths at the ceiling), good 65, expert 131,
pro 247 - 12 days x 8 runs, each run flown twice on the same seed, plain and with the star
emulated. Real collection rates were 47-82%, not the 100% the concept's estimate assumed.

| variant | runs with a star | first star at | pro duty | pro day best |
|---|---|---|---|---|
| A concept: 8, x1.5, 4s, from S1 | expert 5%, pro 34% | score ~270-340 | 12.2% | +40% |
| B: 8, x2, 3s, from S1 (chosen) | expert 5%, pro 35% | ~270-350 | 8.7% | +26% |
| C: 5, x2, 3s, from S0 | good 10%, expert 71%, pro 100% | ~90 | 14.7% | +70%, median +86% |
| D: 6, x2.5, 3s, from S0 | good 5%, expert 58%, pro 96% | ~100-140 | 12.6% | +19%, median +86% |

No variant reaches the real-player tiers: their runs end before the meter can fill. The user
chose B, "Stern fuer Koenner". The shipped implementation, flown by the same pilot, measured
pro 35% of runs, 0.54 stars per run, duty 8.9%, day best 738 vs 601 plain (+23%).

Sounds were built as a listening page on the real `audio.js` bus with a 40s cut of the play
track, 2-3 level-matched variants per slot; the user picked fanfare "Breit", pad "Saegezahn",
ping "Glocke", grind "Scrape", end "Motiv", charge quieter, ready/miss/whoosh louder.

2026-09-28, user: the star's glow on the ship was "zu grell", and the star "ein bisschen
laenger". The aura's core was white at 0.5 additive plus a white hull overlay, pumping in
16ths: the hull read as a white blob. Now the core is the ship's light lifted halfway to
white, the falloff has four stops, the pulse is quarter notes at a smaller swing, and the
hull overlay is a faint sheen in the light (paint stays readable). `FRENZY_SEC` 3.0 -> 3.5,
measured with `tools/frenzy-sim.js` (good/expert/pro, 6 runs x 10 days, x2 cost): pro duty
9.0% / 10.3% / 12.0% for 3.0 / 3.5 / 4.0 s; good and below never fill a star in any of them,
day-best differences within run-to-run noise. 4.0 s was not taken: its 12% duty is the
concept's first variant that was stepped back from.

Same day, the softened aura still did not please ("gefällt mir noch nicht"). Concept page
https://claude.ai/artifact/M8tdKQiPAWg2BL3bjt2JKw ran the old and softened aura against four
directions on real ship sprites: A contour light (follows the silhouette), B a sheen sweep
across the hull, C a comet glow behind the ship, D four-point glints at nose, wingtips and
tail. The user picked A + D. Building the page showed that much of the "ball" is the trail:
its newest circle (0.9 PR, 45% white-hot, hard edge) sits on the hull; left as is until the
user decides. In the game the contour is stroked from the live 3D faces rather than baked
like the page did, because the wing sweep changes the silhouette.
Then "versuche weniger eine Kugel zu machen": the four round things around the ship went
during a star - the faint aura seat, the ship's own radial glow, the trail's hard discs on
the hull (now soft puffs from the nozzles back, the page's "Spur ab Düse") and ON FIRE's
shadowBlur on that trail.


## The web app card stops selling an ad (2026-09-28)

The web continue pitch (`drawWebContinuePromo`, 2026-09-19 entry above) sold the wrong
thing: "in the app a short video puts you back into the run - the browser version flies
without it", i.e. install the app to watch an ad, closing on a line that said the browser
was enough. It also behaved like an ad (15 s draining bar, 2.5 s skip gate, timeout), so a
player trained to close ads closed it. /tt/ funnel data had people reaching the card and
almost nobody reaching a store.

Rebuilt on the user's picks from a decision page (all five matched the recommendation):
- **Headline** "NEW CAVE TOMORROW" (`T.webAppTitle`), three app-only perks with stroked
  glyphs (`T.webPerkReminder` / `webPerkPaint` / `webPerkRevive`): the daily reminder that
  keeps a streak, the Lackiererei, the second life. Rejected headlines: "A NEW CAVE EVERY
  DAY", "FLY AGAIN TOMORROW"; left out: friends' leaderboards (four lines no longer read
  at a glance). `secondLifeTitle` / `secondLifeBody` deleted.
- **Not an ad**: no clock, no skip gate, no timeout (`WEB_CONTINUE_PROMO_SEC` deleted);
  the close mark shows from the first frame. `WEB_PROMO_DISMISS_SEC` is now 0.5 s and only
  swallows the tap already on its way when /tt/ opens the card by itself.
- **One filled button for the visitor's own store** (`web.js webStoreOnly()`), in the card
  and the "in the app" sheet, on /play too. /tt/ had this since 2026-09-26 through four
  `TT_BUNDLE_PATCHES`; those are gone, the list is empty.
- **Deferred**: a QR code instead of store buttons on desktop (user: later). Next phase:
  when the card appears (after a record / the 2nd run, /play without the score-75 ring).

Same day, separately: canvas store buttons fall back to same-tab navigation when
`window.open` returns null (`web.js openStoreLink`; they fire on pointerdown, which a
touch does not count as a user gesture), and /tt/ App Store links carry `pt`/`ct`.

## HOW IT WORKS becomes a legend (2026-09-29)

The Settings explainer (`showCurrencyInfo`, `draw.js`) was six paragraphs with coloured dots
and no picture of anything it named, and frenzy was missing. A seventh paragraph would have
pushed it past the 667x375 height cap into the shrink loop. Concept page with before/after
renders: https://claude.ai/artifact/53JgcR2fVSRTdoPTnDuyJp - the user took all three
recommendations:
- **A legend, not two pages of sentences.** Row 1 the nine coins as their `COIN_OBJECTS`
  sprites with a word of effect (COLLECT | AVOID), row 2 warp (the real `_portalBand` hoop),
  repair and frenzy as tiles with one sentence each, row 3 the two wallets. German went from
  ~95 to ~55 words and fits 667x375 without shrinking.
- **The stardust row opens the stardust path** on top (`_hiwStardustRect`); the streak rules
  moved there rather than being repeated. Taps outside peel one layer at a time, and
  keyboard/Android back close the path first.
- **Frenzy is "the star meter"** ("Stern-Tank"); misses draining it are left out on purpose.
  The star icon and the heading take the ship's own light (`_fzToneKey`).
Strings: `hiw*` keys in all 16 languages; `shardsInfo`/`coinsInfo`/`hazardsInfo`/
`portalInfo`/`repairInfo` removed, `stardustInfo` stays for the path panel. WebKit (Playwright
build) ignored `textAlign 'center'` for Devanagari, so the panel centres by measured width.
`test-sim.js` draws it in every language and walks the tap layers.

## Warp hoops no longer sit in boulders (2026-09-29)

Player report: today's portal (day 20260929, score ~367) hung half inside a boulder.
Neither spawner checked the other - `_makePortalAt` only ran `coinBlockedByStal`, and
`_fitIsland` vetoed coins and mines but not hoops. A 60-day replay: 11 of 251 hoops cut into
a boulder, 2 with the ring's centre inside the rock (one with 90% of the hit window blocked).
- **The portal is the fixed point, the rock yields** (like coins). Rejected: the portal
  yielding, because boulders would then have to exist first, pushing `SPAWN_AHEAD_BOULDER`
  out and with it the coin and stalactite horizons; and a mutual "whoever came first" veto,
  whose tie within one frame depends on the frame step.
- **The whole hoop stays clear, not only its centre** (hit window + `PLACE_PR`): the
  accuracy gradient spans the drawn ring, so a ring half in the rock is a lie.
- `SPAWN_AHEAD_PORTAL` moved out to the boulder's reach, `SPAWN_AHEAD_STAL` with it. The
  portal set and the stalactites are unchanged; 6 of 278 boulders moved over 30 days.
- Found on the way: `test-cave.js` counted coinBlockedByStal's window as 46 instead of 80,
  so coins nearest the old horizon were placed blind to a spike - 28 coins over 30 days sat
  on one and are now vetoed (22 more coins shift as a knock-on).

## Approach lip light loses its inner band (2026-09-29)

User: "Einflug in den TUNL hat ein komisches Leuchten unterhalb". Rendered headless: the lip
light's 16px translucent stroke (three alpha steps, clipped to the rock) read as a milky tube
lying inside the rock, with round blobs where the steps met - most visible along the lower lip
under the ship, and on the upper lip where it now passes just under the banner
(`APPROACH_BANNER_Y`). Removed the band; the brighter lip edge line (`APPROACH_LIP_EDGE`,
two steps) stays and carries the "light catches the lip" idea alone. Draw-only, all targets.

## Approach banner glint: no shadow on the band pass (2026-09-29)

User screenshot (iPhone): a blurred, hard-cut copy of "EINFLUG IN DEN TUNL" sat well below the
banner while the glint ran. Cause: the glint's second pass fills the string with a linear
gradient and set `shadowBlur`; WebKit renders a gradient-filled text's shadow as an offset
ghost of the whole line. Chrome was fine, which is why the headless Chrome check missed it
(the lip-band fix in f94c83a was a misread of the same report). Reproduced and verified in
Playwright WebKit; the band pass now draws without a shadow, the solid first pass keeps its glow.

## The star plays its own music (2026-09-29)

User: "wenn frenzy ist, muesste die musik pausieren und in dieser Zeit einen tollen ausschnitt
aus the_mountain-epic-490003.mp3 abspielen. Danach wieder die Musik resumen." First built as an
mp3 excerpt (66.0-87.5 s, the re-entry after the track's break, chosen by loudness curve, onsets
and chroma, not by ear; C, ~101.75 BPM, so pings and end motif were moved into C), committed in
f94c83a. The play track is held on its 140 BPM bar (`_bgmBarNow`) and resumes there; a death
inside a star collapses the star's music and the song's ending follows. Then a silent star was
tried ("versuche mal gar keinen sound"), then the excerpt again ("fuege die musik wieder ein").
Then, still 2026-09-29, both dropped (user: "nicht das mp3, das kannst du wieder ausbauen -
gefaellt mir nicht"): `audio/the_mountain_epic.*` and their Xcode / build-play / LICENSE entries
are gone, and so are the C transposition of pings and end motif. The hold-and-resume stays behind
a generator hook, `_fzMusGen` (null until a pick), fed by a generated star music. Five candidates
on https://claude.ai/artifact/VDmLN9Jo5TSA8EpV6pVFmA: A Sternlauf (chip riff), B Future Drop
(supersaw + sidechain, Nebula's genre), C Hyperdrive (rolling bass, filter sweep, snare roll),
D Kristallglocken (FM bells, halftime), E Synth-Hymne (brass stabs, taiko). All D major, 140 BPM,
2 bars D | G A, entering on the fanfare's chord.
The user picked B "Future Drop" (db `sternmusik/wahl`, no note). Ported as `_fzMusFutureDrop`
with a lookahead timer. The page's level match looked only above 400 Hz, where the kick's body
and the sub barely register: rendered offline in the real bus (headless Chrome, MASTER_GAIN +
soft clipper) the page's mix ran +6.6 dB RMS / +10.3 dB loudest-50ms over Nebula full-band and
peaked at -0.6 dBFS. Sweeps showed the kick body as the lever (the sub sits under the sidechain)
and in-phase saw starts as a second spike; the saws now start 1.1 ms apart and the kick is
0.22 with a 0.15 mid-band partner. Result against Nebula's loop at BGM_GAIN: phone band +1.0 dB
RMS / +0.7 dB loudest-50ms, full band -1.3 dB RMS / +0.9 dB loudest-50ms, peak -4.5 dBFS.

## Tap = hop and the tap tutor (2026-09-29)

User: "Können wir für Anfänger zeigen wann gedrückt werden muss, damit das Schiff exakt die
beste Route fliegt? Zumindest bis es zählt. [...] Halten zum Steigen muss weg, die Leute
verstehen das nicht und es ist zu kompliziert - zumindest bis score 200", then "so ein
Zeigefinger der tippt und man muss dann selber dort reintippen damit auch wirklich etwas
passiert - so eine Art mini Tutorial". Evidence behind it: 22 of 25 /tt/ players (28-29.09)
died at score <= 8, where a run with no input dies (5).
Concept + playable prototype + six decisions: https://claude.ai/artifact/VVhDdo7T4gCd4HmEqDYECQ
(db `picks`); the user took all six recommendations ("setze alle Empfehlungen um").
- **Tap = hop, hold kept**: every press gives `TAP_BURST_SEC` (0.15 s) of the unchanged THRUST
  ramp; holding keeps thrusting. Rejected: a burst only until score 200 (tap-only players lose
  lift mid-run), tap-only until 200 then hold-only (a hard mode switch mid-run). Measured with a
  replay bot (same brain, 0.15 s lag, 30 days): hold 413 median, hold + burst 413, tap-only
  0.15 s 156 (90% reach 100, 37% reach 200), tap-only 0.12 s 138, tap-only 0.18 s ~169 with a
  retuned brain. Burst sizes at H 440: 0.12/0.15/0.18 s -> 31/48/70 px hop, 3.5/2.8/2.3 taps/s
  to hover; before, a 0.05 s tap moved ~5 px. After the build, through the real onDown/onUp
  (hold pilot, 30 days, HEAD vs new): K 0.3 median 381 -> 384, >= 233 70% -> 80%; K 0.45 median
  413 -> 418, >= 233 87% -> 80% (2 of 30 days); noise level, not harder.
- **Tap circle**: first built as a pointing finger; the user swapped it the same evening for
  "einen Kreis ... so dieser typische iPhone Knopf Kreis" (the finger read as a white
  tombstone): a white dot in two translucent rings that brightens and presses in on the beat.
  From the end of the launch ramp until SAFE_START_WX, shown while the all-time
  best is below MIN_REAL_RUN_SCORE, slow motion (x0.25) while a due tap is late. Rejected:
  city only, until score 75; carrying on without slow motion; first 3 runs; until best 200.
  All targets, no isWeb() gate.
- Same evening the gate moved from a best below MIN_REAL_RUN_SCORE to a best below
  `TUTOR_BEST_MAX` (233, the beginner band) - user: "also highscore unter 233? dann ist man ja
  noch schlecht". Rejected in the same exchange: guiding on past SAFE_START_WX to score 233 (the
  planner knows only coins and walls, and guidance plus slow motion through the hazards would
  be near-autopilot on the shared daily board).
- Open: device test (finger size, feel of the hop on a phone), /tt/'s own HOLD/RELEASE
  splash + in-flight hint (tt-head.js TT_RULES, tt-tail.js) still teach holding.

## The city waits for the first press (2026-09-30)

/tt/ telemetry with the tap circle live (tt_0110, ~18 h, 48 Indonesian first runs): hold0 (never
pressed) 35%, tap 15%, hold 40%, holdall 4%, lost 6%, cancel 8% (cancel overlaps the others).
Read against tap = hop, "tap" is working control, so ~59% steer and the real failure is the third
that never touches the screen. The gravity gate (`HOLD_GATE_MAX_SEC`) ran out ~1.5 s before the
mouth, so they sank and died at score 5, and the tutor's slow motion only starts after a first tap.
Picked (user: "ja setze diese Dinge gerne um"): on a tutor run the approach holds over the city
until the first press, ship level, circle plus "TAP TO FLY" words. Not picked for now: a merciful
first wall hit (the hull scratches already cover it, and nobody reaches a wall without a press any
more) and extra touch-action hardening (a cancelled press already keeps its hop).

## Practice flight over the city (2026-09-30)

User, after the city-waits change ("viel besser"): teach the tapping cadence, and bring the tunnel
only once the player has it roughly under control. Built: after the first press a tutor run flies
over the city along light beads (flat, then waves) and the mountain comes after 6 of the last 8
beads are lit (at least 12), or after 30 s. Asked and picked: every tutor run (not only until passed
once), 30 s cap (over no cap and 60 s). Measured in test-sim: a player tapping with the circle passes
in 5.9 s with 12/12 lit; a player lighting none gets the tunnel at exactly 30 s.

## The star's music follows slow and warp (2026-09-30)

User: "wenn man slow ist und frenzy aktiviert oder fast ist und frenzy aktiviert, dann soll der
frenzy sound auch langsamer / schneller ertönen - wie der background sound". The bed bends by its
buffer's playbackRate (tempo and pitch together); the star's Future Drop was built live from
oscillators, so a time bubble or a warp during a star changed nothing (bgmSetSlow/Warp only touched
the held `_bgmNode`, which is null during a star). Now Future Drop is rendered once per context into
an OfflineAudioContext buffer (two passes of its two bars, the second looped so the seam carries the
tails) and played as a buffer source whose playbackRate slow and warp drive like the bed's. Handover
mid-glide carries the rate both ways, so the bed no longer re-sags after a star. Render measured in
Chrome: loop 3.429 s, both passes -26.3 dB RMS, peak -8.5 dBFS pre-master, seam at the bar line with
no sample jump. Rejected: shifting the live generator's note pitches and step times by the rate
(sustained chords would not glide, and it would only approximate what the bed does).

## Hold music = the bed's own intro, looped (2026-09-30)

User: "so lang niemand tippt, soll eine Art Haltemusik ertönen ... im Tutorial". Four generated
candidates at Nebula's tempo and key went on a page (A marimba, B synth pad, C elevator jazz, D Nebula
through a phone band; https://claude.ai/artifact/NharAWyrz679j6xPLXgyaK). The first publish played
nothing: the page's scheduler ran its first tick before it recorded the candidate and stopped
itself; my check had only proved "no errors", not "notes scheduled". After the fix the user heard it
and proposed the simpler idea: "die ersten 3 Sekunden der Hintergrundmusik immer repetieren? Dann hat
man beim Tippen einen nahtlosen Übergang". Built that: Nebula's intro (0.016-3.448 s, the quiet
two-bar swell before the first downbeat at 3.446 s, found by level and onset analysis of the decoded
file) loops while the city waits; the press lifts the loop and the track runs on. Loop ends on the
nearest matching samples (jump < 0.001 vs 0.018 at the bar lines). The circle presses on the track's
half notes (0.857 s) instead of the old 0.9 s beat. Not heard in the game yet.

The user tested the two-bar loop live: "der loop kann noch verbessert werden - er muss nahtloser werden".
Measured why: bar 1 of the intro is nearly silent and brightening (-42 to -31 dB), bar 2 steady (about
-34 dB); every wrap dropped from -30.2 to -39.5 dB, a restart. Now only bar 2 repeats (ends 3.448 s,
just before the drop's attack at 3.452 s), from a small baked buffer whose last 120 ms crossfade into
the audio just before bar 2; wrap -30.2 -> -31.6 dB, the same as the track's own bar change.

## Practice flight only until passed once, cap lowered (2026-10-01)

Reverses two picks of 2026-09-30 ("every tutor run", 30 s cap). Retention audit
(https://claude.ai/artifact/XBmzbuMaPgJL7cBT9rTknS) measured in test-sim (app 956x440, days 2026-10-01
to 05, real onDown/onUp, immediate press): PLAY AGAIN -> cave 10.9 s on a tutor run against 4.9 s
without, at every day; the flight is 5.7 s with perfect taps, a median 13.7 s with ~0.10 s of timing
error per hop and mostly the full 30 s from ~0.15 s on (24 runs per level). Since the tutor shows
below best 233, that was nearly every real player before every retry. Web leaderboard 25.09-01.10:
median daily best 6, 40 of 41 player-days at 27 or below. Now a pass is remembered on the device and
the cap is 12 s. Not done from the same page: PLAY AGAIN starting at the mountain (would undo the
"every start the same" approach call), mission recalibration (needs runs-per-session data first).

## Ad revenue per player: continue by runs, shards chip, app events (2026-10-01)

Measured before deciding (AdMob, GA4, web D1): September 459 impressions, 1.84 CHF, 53% from
rewarded; outside CH a player brought ~0.7 cent a month. New players play 18 s (US iOS) to
2 min (RU) in total and die at 5-27, so the 75 floor kept nearly all of them from any ad.
The options page (https://claude.ai/artifact/AeqG3sF8iZUtnR6fj5cgpj) weighed six options; the
user said "baue es" to the recommendation. Built: a1 (continue by runs, see economy.md), d
(shards video as a death-screen chip), and the app events every later reading depends on.
Not built: b' (interstitial by play time from the second day) waits for D1/D7 after the
retry-loop change, so the two effects can be told apart. Rejected: a banner (the whole screen
is a tap target, so accidental clicks risk the AdMob account). Deferred: Remove Ads offer
(nothing to remove for players who see no interstitial), mediation (cents at this volume).
Also found: the `MIN_REAL_RUN_SCORE` doc claimed no death before `SAFE_START_WX`; walls kill
from the rock mouth on. The doc was corrected; the floor itself stays.

## Brand marks move to the F-14 (2026-10-02)

The app icon, launch logo, Play feature graphic and favicons showed the SR-71 for ten days
after the F-14 hull shipped (user's call on 2026-09-22). On 2026-10-02 the user asked for a
new logo "that looks like the new plane", concept first. The concept page
(https://claude.ai/artifact/UA3oHiakB3ipBVmTEWoV4k) rendered four variants with the game's
own draw code on the old icon's ground: A top-down swept (drawShip), B 3D cruise, C top-down
with spread wings, D 3D with the wings folded back as in a warp. The user picked **D**, the
short icon plume, the concept's ship size and the full scope (icon, launch logo, favicons,
feature graphic, homepage chips, ship achievement icons, iOS 18 dark/tinted variants).

Pipeline decision: the 3D model has no SVG twin, and the vector generator's copied geometry
had already gone stale once, so `branding/render-ship-mark.mjs` renders the ship from
`src/*.js` in headless Chrome and embeds it as a PNG in the SVG masters. Trade: the masters
grow to 0.1-2 MB and `favicon.svg` became a 256px raster wrapper. Placement changes: icon
and launch logo pivot (560,470) scale 2.0 (concept size); adaptive foreground scale 0.62 so
the hull stays within 105 of the 132 px safe radius; feature graphic pulled in to (800,240)
scale 1.20, since at the old placement the F-14's nose ran off the right edge.

Phase 3, same day: the flytunl.ch ship chips and portraits and the 7 ship-unlock
achievement icons were moved to the F-14 too, but TOP-DOWN (`drawShip`, the hangar view):
both are portraits of a ship you own, the icon is a picture of the flight. The achievement
icons keep the old live family's 30-deg climb and hue-washed ground; the hull grew to r=150
because the F-14 is slimmer than the SR-71 was. iOS 18 dark/tinted app icons were added
from the launch logo (no ground / greyscale on black).

## Hull: spaceship tried and rejected, F-14 refined (2026-10-04)

"Das Flugzeug gefaellt mir nicht so - es sieht irgendwie nicht so realistisch aus." Concept
rounds (https://claude.ai/artifact/HpnG145UKjUABeqbeveMau): real swing-wingers (Tornado, MiG-23,
B-1B) were "zu schlank"; bulky jets and a faceted spaceship followed; the spaceship's wings were
fixed twice (box slabs -> bevelled plates, glued look -> cover draw rule, root corner -> a root
disc tangent to both edges). It was then built into the whole game (flight, top-down, paint,
marks, site text, achievement icons) - and rejected on sight: "das gefaellt mir ueberhaupt nicht -
lieber nochmals zurueck zu F-14 und Verbesserungen machen". All of it is in `git stash`
"spaceship hull 2026-10-04" (+ `.git/spaceship-share-glyph.patch`).

The craft lessons were applied to the F-14 instead (https://claude.ai/artifact/1FHHdTBZkrhJSwaVQr26xS):
B = bevels, round root, cover rule; C = B + less wedge + bulkier. Tailless and small-fin
variants of C were shown on request; the user picked plain C (full fins, tailerons kept) for
the flight model only, and asked for a better store icon next. Lesson: show the change in the
real game early - two concept pages looked fine and the built spaceship did not.


## Wings: wider tips, no aft glove wedge, real-proportion F-14 not taken (2026-10-06)

The user found the swing wings "zu klein". The outer panel's trailing tip moved aft (tip chord
0.11 -> 0.19 r, span unchanged at 0.95 r). Then each side read as a rhombus: the glove was the
convex hull of the canopy point, the root disc and a wedge tapering back to -0.70 r. Variants
rendered in the game's own renderer: B (tips 0.29 r), C (B without the wedge), D (C with a short
glove from 0.30 r), and a hull built from the F-14 3-view numbers (length/span 0.98, sweep
20/68, tailerons 32'8.5"). The real proportions, span-capped at 0.98 r, shrink the ship to 1.88 r
long (nose 0.97 r) and fill only 0.55 r fully swept (0.75 r at every sweep reachable outside a
warp - the fold only happens inside the hazard-immune warp, a point to remember if the 0.60 fill
rule ever binds again). The user kept the current hull and asked only for the wedge to go: the
glove leading edge running to the canopy is part of the wing, so glove + panel read as one arrow.


## App icon "Steigflug": light on, gold on violet (2026-10-06)

The user asked for an icon that "die Leute zum Download anregt", with a deep analysis of what is
current and attractive (https://claude.ai/artifact/9ikbnZkGhJeYvT3JKixMYA). Measured: the top 15
App Store results for nine of TUNL's search terms (107 games, TUNL removed), every icon at 64 px.
The warp-ring icon of 2026-10-04 sat at the 7th percentile for colourfulness and the 12th for
saturation, with 54 % near-black pixels (field median 3 %, hits with 50k+ ratings under 1 %); a
white jet on black also filed it visually among the grey flight sims of "helicopter game".
Published A/B tests point the same way (Supersonic: an icon showing the mechanic +15 to +30 %,
brighter high-contrast ground +3 to +8 %; one subject, exaggerated). Four directions on a lit
violet ground: A the warp ring in orange, B a crystal cave throat (recommended), C a coin trail,
D a hero crop. The user picked D; round 2 (https://claude.ai/artifact/RJVt2BxGgH4Cn7GzMexR6q)
fixed its faults (nose at the edge and cut by Android's mask, hard stripes and thin speed lines
reading as noise at 40 px) and offered D1 pure, D2 with cave ceiling and floor crystals
(recommended), D3 tunnel rings into a light, D4 a steeper climb. The user took D4 in AMBER
(PEARL measured at the 39th percentile, AMBER at the 73rd) and asked for the splash to follow.
Android's adaptive icon got its own violet background layer instead of the `tunlBackground`
colour. Next: a Play store listing experiment of the old against the new icon.

Same day: the Play feature graphic moved to the Steigflug look too (violet ground, AMBER ship in
`ICON_POSE`, wordmark left, centre clear for Play's video button). The user found the wordmark's U
"nicht perfekt": the SVG U was a round-bottomed stroke with its centreline on the baseline, so it
hung half a stroke below T/N/L, and its gem and rays were about 1.4x the game's, reading as a
crosshair. Rebuilt from the title screen's `buildUPath()` (chamfered channel, outer edge on the
baseline, stroke = the SVG font's T stem) and the game's gem sizes. `wordmark.svg` / `wordmark-light.svg`
(site header, /play splash, press kit SVGs and PNGs) got the same U right after.

## Android: frozen ads, dead leaderboard, no launch sign-in (2026-10-07)

A friend's Samsung showed an ad that "hung in the middle" with a countdown that never moved and
no X, and a leaderboard icon that did nothing. The user has no Android device; an emulator
(`reference_android_emulator` memory) reproduced both. The ad: `MainActivity.onPause` called
`WebView.pauseTimers()` (added 2026-07-13 against background timers), which is process-global and
froze the ad's own in-process WebView the moment the translucent `AdActivity` paused the game.
Moved to `onStop`/`onStart`; rewarded and interstitial then ran, closed and paid, also with an
emulated punch-hole cutout on the X side. The leaderboard: the Play Store build failed Play Games
sign-in with `DEVELOPER_ERROR` because the only Play Console credential carried the upload key's
SHA-1, not the app signing key's, so no Android player was ever signed in; and a tap without
sign-in only logged. The tap now runs the manual `signIn()` and opens the board on success. The
launch-time manual `signIn()` was dropped (it opened Google's account sheet on every launch without
a profile); launch keeps the automatic v2 sign-in only. GMA SDK 23.6.0 -> 25.5.0 (it logged itself
as out of date; no API in use changed). Shipped as Android-only 18.6.4.

Same day, a flat dark screen: on a fresh Play install of 18.6.3, the first launch with a
successful Play Games sign-in stayed a uniform rgb(19,18,24) until the app was killed. That is
the title's `bgStr`, which `drawWorld()` writes to the page body: the canvas was 0x0. `W`/`H` are
`const`s from `innerWidth`/`innerHeight`, and the page had loaded before the WebView was laid
out (18.6.3's launch-time `signIn()` could cover the Activity first). Reproduced by loading
behind `View.GONE` (W = H = 0, body rgb(19,18,24)); MainActivity now loads the URL only once the
WebView has a non-zero size (`loadWhenSized`), which fixed the same forced case.

## Title FLOWN figure: summed score, not distance (2026-10-07)

The title's stat plate showed `lifetimeDist / 60` under FLOWN since 2026-09-08: raw distance,
no coin or graze bonus, so it always read below the sum of the player's scores. The user meant
it as the scores added up. It now shows `lifetimeScore` (every run's final score, banked once in
`commitDeath()`; a rewarded continue banks nothing at the offer). `lifetimeScore` only started on
2026-09-18, so `state.js` lifts it once to the distance figure when it sits below it - an honest
floor, since every score is at least its distance - and no player's number drops. The label stays
`T.flown` (no string change); `DIST_ACHIEVEMENTS` still count distance. `test-sim.js` section 12
guards the sum, the continue and the lift.

2026-10-08: the label followed. FLOWN over a score read wrong, so the title uses its own key
`T.lifetimeTotal` (PUNKTE GESAMT / TOTAL SCORE, all 16 languages). `T.flown` stays on the death
screen and the share card, where it does label the run's distance band. Section 12 checks the
title draws the new label and not `T.flown`.

## Top-down hull: three generator faults behind the "strange" title ship (2026-10-07)

The user found the title hero (top-down `drawShip`) odd next to the refined flight model. The
outline itself matched the 3D model (a re-run of `tools/gen-ship-topdown.js` gave no diff); the
facets did not. (1) `trace()` stored one boundary edge per raster vertex and stopped on a
vertex's second visit, so at a corner-touch pinch near the taileron root the fuselage facet
lost everything aft and closed in a diagonal from the nose to x -0.64: 0.58 of the half outline
was covered, the rest showed the base fill, and the diagonal drew a seam through body and glove.
Edges are now consumed instead, with a consistent turn at pinches and open (spine) boundaries
walked from their head. (2) The intake slot was a fixed 0.03 r strip laid on the outer side of
the glove leading edge; past the end of the nacelle lip it lay outside the hull on both sides.
It is now the lip itself (hull outside body and glove, ahead of the wing root) eroded 0.009 r.
(3) Glove and outer wing had different tones, so the glove's round rear - the root disc it holds
- read as a grey "D" on the shadow side; both are flat plates and now share the glove's tone, as
they shade alike in 3D. With the full fuselage facet the lower body takes the shadow tone the K5
lighting always meant (top half toward white, bottom toward dark).

## Share text and challenge link (2026-10-08)

The user's spec "TUNL: Share-Text und Challenge-Link" (phases 1-3, all into 19.0) turned
sharing into a loop. Decisions and what the code changed against the spec:

- **Link first (D1).** SHARE sends text + link, no picture; the card moved to a new CARD
  button. Rejected: keeping image + text on SHARE - some share targets keep only the image and
  lose the link (WebKit bug 251500, the iOS UIActivityViewController forum thread). Wordle
  shared only text.
- **The ghost left the link for good.** Since 2026-09-21 the shared link carried no ghost
  (too long for chats and the QR); share.md said the fix was server-side. It is: `?c` names a
  worker row with the ghost. `?d` and `?s` stay (D2): the cave is fixed at script load and the
  banner needs the score at once, so the worker being down costs only the ghost.
  `SHARE_GHOST_MAX_B64` and `shareRunUrl(compact)` are gone; the desktop copy lost its `?g`.
- **Ids made on the device (D3)**, so the share sheet never waits on the network; an
  outbox retries uploads at the next boot. No names on the server (D4).
- **REMATCH is always offered to a recipient (D6)**, past `SHARE_MIN_SCORE`.
- **Five-line text with a sector bar**, Wordle-style. The combo left the text.
- **Deviations from the spec, by the code:** the title banner also shows when the worker is
  unreachable (the spec's "today's behaviour" for a dead worker): it reads only the link's own
  `?s`, so it is honest without the worker, and only the ghost is missing. The sender's own
  link is recognised from its `?r` before the worker answers. `challengeInbox` wording avoids
  plural forms per language ("{beats} besser als du", "battu par {beats}"). A run that newly
  beats a challenge is reported to the sender a second time, as a beat. Worker tests run on a
  real SQLite (`node:sqlite`) rather than a hand-written mock.
- **Found on the way:** the worker answered CORS with `https://flytunl.ch` for every origin,
  so the apps' WebViews refused every reply - referral claims from the apps never arrived.
  It now answers each allowed origin with itself. And the worker refuses a token younger
  than 8 s while the web fetched its token at the moment of death, so a session's first
  leaderboard submit was refused; `startPlay()` now prefetches it and submits wait out the
  rest.
- **Not built:** phase 4 (a preview image per challenge) needs the flytunl.ch DNS zone at
  Cloudflare; iOS deferred deep links (the web pitch tells iPhones to tap the link again).

## Sector motifs, depth music, day type (2026-10-08)

The user (as developer) found the game getting boring. Concept page with picks in its db:
https://claude.ai/artifact/NAo9YoDCyADcWXiCfFCEcy. Picked: A sector motifs (all seven, incl. the
dark stretch), B depth music (with their own file, `the_mountain_motivational`, instead of a
generated track), C day type named on the title; D (a Kür mission) and E (a fork) later; the motif
name shown in the sector notif. Rules now in `difficulty.md` / `audio.md` / `visuals.md`.

- **Bench.** `tools/frenzy-sim.js` turned out unusable for this: since the tap tutor its pilot
  waited over the city forever (fixed: `best >= TUTOR_BEST_MAX`), and its bang-bang controller
  dies on the walls in S1-S2 at every tier (already at the commit that added it; not fixed). Used
  instead: the `tools/device-fair-sim.js` pilot (ignores coins), expert + pro, 40 days x 8 runs,
  motifs on vs `_motifsOn = false`, same days and seeds; per motif depth-controlled (observed
  deaths / the motifs-off death rate of the same sector). Beginner/average die before S4 and are
  identical.
- **First cut** (motif = featured hazard up, all others well down): the motifs measured as
  pressure x0.65-0.78 by object count and made skilled runs ~10% longer (expert median 579 -> 638
  on 20 days). Cause: the thinned side hazards. Fix: a motif is now "mixed plus a featured
  hazard"; only crystal forest, mine field and gold vein thin the others clearly.
- **Coins follow the stalactite veto.** Fewer crystals let more coin candidates through, so the
  first cut also raised the coin supply in S4-S12 by 11% (rockfall x1.9) - a cheaper star.
  Per-motif `coin` factors bring it to +5%, nearly all of it the gold vein's on purpose.
- **Final** (paired score ratio on vs off, day bootstrap 95%): expert x0.996 [0.96-1.04], pro
  x1.020 [0.97-1.07]; medians 448 -> 460 and 752 -> 760. Per motif (noisy, about +-15%): crystal
  forest x1.30 (the hard one; a softer cut measured x1.27 but forked the cave across devices on
  2026-09-13 in test-cave.js and was reverted), boulder field x1.03, mine field x0.87, gold vein
  x0.88, cannon alley x0.86, rockfall x0.80, dark x1.00 (the pilot cannot see the darkness). Retune by this bench, not by the object counts.
- **Depth music.** The loop's own start is its quiet build; entering there measured a 5 dB drop
  at S4, so the hand-over enters at bar 13 (the body). Level: the depth master is brighter, so
  the trim splits full band (-1.5 dB) and phone band (+1.3 dB). Rendered offline through the real
  `audio.js` chain in headless Chrome (OfflineAudioContext with `suspend()` for the mid-run calls),
  not heard on a device.
- **Hand-over, second version** (the user: "die Musikübergänge sind noch nicht perfekt"). The
  first overlapped both tempos for ~1 s (a lead-in under Nebula plus Nebula fading under the new
  downbeat), landed on any Nebula bar line (Nebula alternates a loud and a soft bar, so half the
  lines were inside a cell), and the death ending faded in over its first hit. Now: the start of
  a two-bar cell, Nebula sinks into a lowpass over its last bar and ends on the line, the depth
  track starts on its downbeat out of the same lowpass, and the ending starts on its hit after
  the collapse. Rendered alternatives (hard cut on the one; only the last chord) on the review
  page; the user picked these two by ear (A "Abtauchen", X "Ende auf dem Schlag").
- **Dark stretch.** Drawn under the wall rims it was invisible (the void is near black from S4);
  it now dims the rims and crystals too, never the free hazards, coins or ship. Not device-tested.
- **Found, not fixed:** `test-cave.js` flown to wx 75000 on 8 days shows small cross-device
  differences on 5 of them already at the previous HEAD (the test stops at 30000).

## Shop: three cards with store prices (2026-10-09)

The user: the shop "sieht nicht so gut aus". The old panel was four outlined text buttons
stacked in a 340px column: no price (only the store sheet showed it), no picture, no reason to
buy, restore as heavy as a product, a bought product reduced to grey text, and no event to
measure any of it. Concept page with three layouts (A three cards, B a personalised hero plus
a list, C the old list with thumbnails): https://claude.ai/artifact/Ubnf1p8wT8sHZkuZDpE4xr.
The user picked A and the items S1-S5 and S7, and left S6 (entry points) and S8 (bundle) to
Claude: S6 built as the ALL SHIPS chip only (the Lackiererei hint skipped), S8 not built (a new
store product in five tiers on two stores before any shop traffic is measured). Layout checked
at 956x440, 667x375 and 956x670 in Chromium and WebKit and in fr/ru/ja/ar/hi/el; not on a
device, and the native price push is compiled but not seen with real store products.

## Rating asks: queued moments, calm title, a RATE row (2026-10-09)

Ratings stood at 11 (all Switzerland) on iOS and 0 on Play. The sheet only fired on a record of
100+ after 3 days played, inside `commitDeath` - over the death screen - and nothing logged
whether it ever fired. The user picked R1-R5 on the concept page: log every ask, add the
moments "ship unlocked" and "7-day streak", move the record ask off the death screen to the
next calm title, and add a "★ RATE" link in Settings. Not built: R6 (loosen the gates; wait for
`review_ask` data) and R7 (answer store reviews; no code). The first build counted calm from
the title's appearance, so closing a panel after a while fired the sheet at once; the test
caught it and the calm now restarts whenever anything is open.


## Day type opens S4, a darker dark stretch (2026-10-10)

The user, on a GOLD RUSH day: "wieso ist trotzdem die Dunkelstrecke zu sehen?" The day type only
doubled its motif's draw weight; that day's hash put the dark stretch in S6 and the first gold
vein in S9, past most runs, so the title's name went unseen as a motif (the archetype's own
nudges, e.g. GOLD RUSH's denser coins from S0, were always there). Options: A the day's motif
opens S4; B also keep the dark stretch off typed days. Built A only, the dark stretch stays a
motif of its own.

- **Bench** (a copy of `tools/device-fair-sim.js` pilot, same screen, with vs without the new
  line, 40 days x 8 runs): average never reaches S4 (x1.00 on every day type). Expert: classic
  x1.000, chicane day x1.057, mine belt x0.994, gold rush x0.943 (5 days, noise: the gold gap
  shifts the sequence after S4). Deaths in S4 among runs reaching it: crystal 34 vs 33, mines
  16 vs 19, gold 1 vs 6 - the feared crystal-forest S4 did not show.
- **Dark stretch**: the user said it may be darker. Raising only the edge alpha (0.70 -> 0.85)
  barely read: the pool kept its size. Six steps rendered through the real `draw.js` in headless
  Chrome (https://claude.ai/artifact/N6KQdyFiVXoMWz8A12BoyS); the user picked "C Laterne"
  (smaller pool, darker edge, `MOTIF_DARK_*`). The two darker steps hid crystals half a screen
  ahead. The player's own bullets are drawn before the overlay and dim with it (not a hazard).
- **test-sim**: the new S4 pick shifted the pinned day's flight path and broke three autopilot
  checks (hull smoke under a shield, two wing-sweep checks) - the day flakes of 2026-09-27.
  Fixed at the root: those loops clear hazards, coins and portals each frame (`KEEP_QUIET`);
  mutation-checked (smoke through a shield, wings back after the pill both fail).

## The HUD explains itself (2026-10-11)

A player on r/playmygame (2026-10-10) "did not understand the bottom-left icons": the star
meter (a plain white bar with a star) and the hull row (a wrench and two hexagons). Real
renders of the console showed why: words appeared at the coin ("+SLOW"), never at the HUD;
gold and the star had no word at all; the hull's icon names the refill, not the thing, and
its plates' dark slot read as a minus; the meter showed no goal; the only legend was three
taps deep. Concept page with renders: https://claude.ai/artifact/GnApANcpvJyuNaMeFtsJTr
(db `picks`), the user took all five: A first-contact tags, B hull reads as lives, C a
segmented star meter, D a "so close" chip on the death screen, E YOUR INSTRUMENTS. Rejected on
the page: permanent labels (clutter, 16 languages at 667 px, against the icon rule), a tap on
the HUD that pauses to explain (unlimited thinking time on a shared leaderboard, the
`DEV_PAUSE_KEY` lesson), tutorial pages before the first run. The hull icon swap (ship
silhouette) was left open and not done. `run_end` gained `stars` and `scrapes` (apps) to see
whether new players start stars more often. Shipped in 19.5.

## ATT after the first run, Android analytics after consent (2026-10-11)

GA4 read (apps, 13.09-10.10): iOS D1 4 of 61, D7 0; of 20 new iOS installs in the last week
only ~11 tapped start and ~4 finished a run (US: 14 -> 5 -> 1). Android read D1 0 of 141 with
97 users that had no events at all. On the emulator (FA verbose log) Android logged
first_open, session_start and screen_view at launch with consent still denied (G100): they
leave as cookieless pings and GA4 counts each as a new user who never returns. iOS showed no
such gap and its automatic events were left alone.

Decisions (user: "ja, committen und ATT nach dem ersten Run"):
- Android Firebase collection starts off and is enabled once the UMP state is settled; both
  apps hold the game's own events until then (94fe93d).
- First-contact funnel ob_title / ob_press / ob_practice / ob_cave, once per new install.
- Apple's ATT prompt moved from launch (right after the UMP form, before the title) to the end
  of the first finished run. Rejected: asking on the title after the first run (players mostly
  go straight to PLAY AGAIN from the death screen and would never see the title) and asking
  inside the run (covers play). Ads before the answer run without IDFA; with ~0.7 cent per
  player per month the eCPM cost is negligible next to losing installs at the first screen.
Read ob_* and D1 per platform about a week after the release that carries this.

## Narrow-screen zoom (2026-10-12)
Decision: narrow screens lost points roughly in proportion to W/956 (fairness.md "Screen sizes").
Options put to the user: A leave it, B zoom (logic at W 956, H scaled, drawn shrunk), C one fixed
956x440 logic screen letterboxed everywhere. User picked B. C was the only one equal by
construction but would have put bars on the iPhone Duo, against the 19.0 call to fill it. B
makes every 956:440-shaped phone exactly equal and leaves a height residual on squarer screens
(numbers in fairness.md "The zoom").

## Death-screen chips get a floor; no first-run daily best (2026-10-13)
A 12 mini screenshot showed the shards-offer chip (fifth chip row) over MENU: the chip loop
was the one block never measured against `btnTop`. Overflow now continues in the right
column's empty lower half rather than shrinking chips (fonts are keyed to `UI_H`, shrinking
would break the type steps); hints, then the offer, give way before any reward. Same
screenshot: DAILY BEST! on the day's first run next to a one-row TODAY TOP - praise for
beating nothing, so it now needs `dailyRuns > 1`.

## First contact: a title that says tap, a practice flight late taps pass (2026-10-14)
Audit (https://claude.ai/artifact/59mKs8pwHjJieqXTXd7NrS): a fresh iOS install played in
headless WebKit 852x393 with the app bridge faked, pilots tapping at a fixed offset from the
tap circle. Findings: the title had no start prompt since v5.1 (7216194, no reason recorded;
GA4: 5 of 14 US installs tapped start); the practice planner put each hop's top on the bead
line, so on-time taps passed ~0.05 H below and +25 ms lit almost nothing - every realistic
player timed out and paid 12 s before every run until best 233; after the flight 3.2 s more to
the mouth; a holder lit 0/27 beads without a word and died at score 6. User picked all six
proposals ("setze alles um") and added: remove the shards-video chip from the death screen
("fühlt sich falsch platziert an").
Built: A "TAP TO FLY" under the hero ship while totalRuns is 0; B practice aim + asymmetric
bead tolerance (lags 0-0.15 s pass, 0.2 s and holding/no tap/spam fail); C two timeouts then
skip; D long press -> TAP TO FLY words in the tutor zone (whole zone, since C hides the beads
from holders); E camera boost after the practice, back to 1 before the mouth, wind aimed with
it (3.2 -> 2.1 s; first try at 2x saved only 0.8 s - the audit's "4.5 s" measured to world-x 0,
not to the mouth); F no arrival card before the first run, the death chip still reports day 1.
WebKit real time after: tapping 0-100 ms late -> cave 10.7-11.2 s (was 11.8 / 18.2), PLAY AGAIN
-> cave 6.1 s at +100 ms (was 18 s). Rejected nothing; all targets, no isWeb gate.

## Hindi title centred by measured width (2026-10-15)

The first-contact audit noted the Hindi world line running into the hero ring at 874x402.
Cause, measured in Playwright `webkit`: WebKit ignores `textAlign 'center'`/`'right'` for
Devanagari (every font stack, every baseline, with or without maxWidth; Thai too, not a game
language) and draws from x, so each centred Hindi line sat half its width too far right.
`measureText` widths are right, and Chromium centres correctly. The hero-stage clearance
(`titleColRight`) was computed for the centred line, so it never moved the ring. Fix:
`fillTextCentred()` for the title's left column, stat labels, ALL SHIPS pill and the arrival
and inbox cards; English renders pixel-identical. Not `isWeb()`-gated: it changes nothing
where the engine centres, and Safari web had the same fault. The same renders showed
letter-spaced labels (the stat plate's REKORD label) pulling Hindi conjuncts and Arabic joins
apart into single letters: every spaced label now takes `trackPx()`, zero for `ar`/`hi`.

Same day, a WebKit pass over the other screens in Hindi showed the fault everywhere a line is
centred or right-aligned: PLAY AGAIN out of its button, HOME off-centre, the death header's
right-aligned planet line off the canvas, shop card titles, settings buttons, missions title.
Rather than ~35 per-site fixes, i18n.js now wraps `fillText`/`strokeText` on the canvas
prototype: while Hindi is active, a centre/right/end line holding Devanagari is drawn
left-aligned from its measured width. Latin-only lines and every other language take the
untouched path (one string compare). `test-i18n.js` checks the wrapper with a recording
prototype; a mutation of the right-align offset fails it.

## Frame cost on low-end Android: 20.0 (2026-12-02/03)

Measured only in the native app (user: "alles andere bringt nichts"), on a Redmi A5 (Mali-G57,
low_ram, ~7-10 fps in deep sectors before) and a Lenovo Tab M10 FHD Plus (PowerVR GE8320).
Look-identical: shield bubbles baked (`_shieldBubbleSprite`), the stone pattern sampled 1:1
(`_stonePattern`), big soft gradients as soft layers (`_softLayer`), the menu blur captured
once per opening (a 250 ms rule re-captured every frame below 4 fps). User's visual calls for
20.0: low-memory Android phones (`navigator.deviceMemory <= 2`, Android app only) raster at
`LOWMEM_RASTER_MAX` instead of the native ~1.7x (deep scene 100 -> 50 ms); the apps draw the
city skyline flat (one colour per layer, one rim alpha; title 175 -> 129 / 314 -> 231 ms per 3
draws). Rejected after measuring: the city silhouettes as clip + soft-layer blit and the entry
shadow as a soft layer (slower or mixed on the two GPUs), a cached mouth-light canvas, a path
fill for the stone.
Root cause found later the same night: the stone `CanvasPattern` fill made the WebView read
the pattern back every fill and demote the canvas to software raster; the pre-tiled sheet
fixed it (Redmi flight 24 -> 45-57 fps). Then, still look-identical: static `shadowBlur` draws
baked (`_bakedDraw`), the boulder rim as a glow stamp, crystal sprite canvases pooled, the 3D
ship's per-face strokes replaced by grown fills (`_traceGrown`), the title U's pulsing blur as
a crossfade of `LOGO_GLOW_LEVELS` baked stamps (Redmi title 50 -> 20 ms per draw). Rejected: an
underlay fill under the ship's faces instead of the strokes (grey seams showed on the
fuselage), a pose-keyed ship sprite (the roll is a spring that moves every frame).
Then the ON FIRE stretch: a run past the day's best fell to ~30 fps on the Redmi from that
moment on (the first benches had best 0 and never lit it). The afterburner cones' 20 px blur
was the cost, the embers' 10 px blur a small part; both now come from sprites (`_fireConeStamp`
per pulse level, `_emberGlow` per hue and radius step).
A sweep of the run states found two more blurred strokes held for seconds at a time: the
magnet ring and the hit-invulnerability ring, now glow stamps (`_ringGlowStamp`), and the
best-run marker's ring and the death markers the same way (a beginner's markers bunch up in
the first sectors: six on screen held the Redmi at ~10 fps).
For blurs that change every frame (the continue offer's countdown arc, the death reticle,
the ON FIRE and record pops) no stamp fits; drawing the blur into a small offscreen layer
measured as free on both GPUs (`_liveGlow`). The first version drew the shapes in the layer
too and their edges came out up to 75/255 off (CPU anti-aliasing); the layer now holds the
shadow only.

20.0 (user's call, 2026-12-03): the low-memory raster rule widened from `deviceMemory <= 2` to
`LOWMEM_DEVICE_MEMORY_MAX` (4), so Lenovo-class tablets (Tab M10 FHD Plus, PowerVR GE8320,
deviceMemory 4, DPR 1.5) raster at `LOWMEM_RASTER_MAX` too. Native app, Lenovo full flight:
title 23 -> 29 fps, approach 38 -> 46, S0-S2 28 -> 45-51, S3-S9 24-27 -> 34-46. After every
look-identical fix the Lenovo stayed per-frame bound (fixed compositing over its 1434x780
raster), so pixel count was the remaining lever. Chromium rounds deviceMemory to a power of
two, so ~6 GB devices fall in the class as well.

20.0, iOS check (2026-12-03): iPhone 12 mini 57-60 fps everywhere (native app, autopilot run
with ON FIRE, magnet, invuln, markers, death, title). The iPad 6 held 50-58 except during a
star: `_frenzyContour` stroked every visible face edge four times, 27.5 ms a frame (17 without
the contour). It now strokes only edges that visible faces do not cover from both sides:
19.4 ms, look unchanged. Counting shared edges instead of the side test was tried as a
mutation and dropped open edges (a fin's root edge is shared by two visible faces on one side).
