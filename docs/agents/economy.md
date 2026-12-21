# Ads, ship economy, liveries, future features

Rules, constants and traps for this area. CLAUDE.md keeps a one-line version of each rule; the measurements and rejected alternatives behind them are in `docs/design-history.md` (the 2026-09-21 condensing moved the removed paragraphs there verbatim, under "Narratives moved out of docs/agents").

## Ad cadence

Every Nth death **and** at most once per wall-clock window, above `MIN_REAL_RUN_SCORE`
(mirrored as `minScoreForAd` in `AdsManager.swift`/`.kt` and `AD_MIN_SCORE` in
`ads-web.js` - **keep all four in sync**), never with Remove Ads. The wall-clock floor is
the rule that matters: a good run lasts only seconds, so every-Nth-death alone put an ad in
front of engaged players every ~90s. When the floor blocks, the death counter rolls back one
so the two rules don't compound.

That is the only *forced* ad. There are also two **opt-in rewarded videos**, each on its
own dedicated AdMob unit and each still shown to Remove Ads owners (Remove Ads buys out
the forced interstitial, not a video the player actively taps):
- **Rewarded continue** (8.1) - offered once per run from `CONTINUE_MIN_SCORE` on death;
  revives the run **and repairs the hull to `HULL_SCRATCHES`** (`grantRevive` resets
  `hullScratches`/`wallGraceT`, `+HULL` notif) - otherwise the ad bought seconds at the
  hardest point of the run. **No extra shield on top (user's call)**: the revive already
  recentres, bomb-clears and grants `HIT_INVULN_SEC`; a shield would blur "scratches
  forgive wall mistakes, direct hits are the shield's job". If revisited, measure death
  cause by sector per tier first. See the Rewarded continue notes in `constants.js`.
- **The continue also comes by runs, not only by score** (2026-10-01, the user's go-ahead on
  the ad revenue options page, variant a1). Real new players die at 5-27, so the floor alone
  kept almost everyone from ever seeing it. From the `CONTINUE_RUN_FROM`-th run of the day,
  every `CONTINUE_RUN_EVERY`-th run (on `dailyRuns`) offers it at any score, apps only, never
  while `approachLeft > 0` (`continueRunTurn()` in update.js). **No score number is added**,
  so the "no new threshold at or below 50" rule holds. **Such an early offer is declined by a
  tap off the ring** once it has shown `CONTINUE_EARLY_DECLINE_SEC`; an offer by the floor
  still swallows taps. Without that, a beginner would wait `CONTINUE_OFFER_SEC` on every
  third death, right where the retry loop was just shortened. Web keeps the pitch at 75.
- **Web has no rewarded video, so the offer slot carries the app pitch**
  (`WEB_PROMO_DISMISS_SEC` doc, `draw.js drawWebContinuePromo`). The ring appears captioned
  `T.secondLifeApp` with "+1"; a tap opens the app card (/tt/ opens it by itself on the first
  death). **It never grants a revive** (a free one on web would outrank app players who
  watched an ad, on the shared leaderboard), and **the caption is honest before the tap**.
  Since 2026-09-28 (user's picks) the card pitches what the browser can't have - a reminder
  for tomorrow's cave, the Lackiererei, the second life (`T.webAppTitle`, `T.webPerk*`) -
  and **is not an ad**: no clock, no skip gate, no timeout, close mark from the first frame;
  `WEB_PROMO_DISMISS_SEC` only swallows a tap already on its way. **One filled button for the
  visitor's own store** (`web.js webStoreOnly()`, also used by the "in the app" sheet); both
  buttons, outlined, only when the device is unknown. `isWeb()`-gated end to end; the apps
  decide on `rewardedAdReady` alone.
- **Web shows the app's controls greyed out, never hides them** (2026-09-25, user's call):
  the Game Center leaderboard, challenge and shop icons on the title rail and the PAINT pill on
  ALL SHIPS are drawn dimmed on web (the shop since 2026-09-28: web has no IAP bridge, so it
  opens the sheet instead of the old empty Shop panel), and a tap opens the "in the app" sheet
  (`state.js appOnlyKey`, `draw.js drawAppOnlySheet`, strings `T.appOnly*`) with the store
  buttons - the challenge offers the App Store only (iOS-only) and is not shown to an
  Android browser. **The Lackiererei is app-only**: web never opens the Paint sheet and
  every ship flies FACTORY there (`paintOf()` returns 0 on web; saved kits stay untouched). `test-sim.js` guards the app side.
  The Missions drawer's shard-ad row works the same way while web has no rewarded ad of
  its own (`shardsAdAppOnly()` in `ads-web.js`, keyed to the `ADS_WEB_NETWORK_CODE`
  placeholder): label `T.watchAdShardsApp`, tap opens the sheet, and the rail badge counts
  N/3 since the row cannot be done there. Filling in a real network code reverts all of it.
- **A portal page hides what /play/ greys** (2026-10-16): `flytunl.ch/cg/`, the page CrazyGames
  frames (`build-play.mjs buildPortal`, `flytunl-site/cg/README.md`), sets `window._tunlPortal`,
  and `web.js webPortal()` then drops the install pill, the greyed challenge/shop icons, the
  PAINT pill, the "in the app" shard-ad row, the board's all-time pill, the continue slot's app
  card and SHARE - a portal forbids store links, app pitches and links to a playable web
  version. It loads no ad script. /play/ keeps the greyed controls (the rule above);
  `test-sim.js` checks /play/, /cg/ and the apps. The Newgrounds upload (`buildOffline`,
  `flytunl-site/ng/README.md`) is a zip, not a frame, and also sets `window._tunlOffline`:
  `webOffline()` keeps the leaderboard, referral and challenge calls off and the board off the rail.
- **Rewarded shard bonus** (8.2) - a row at the bottom of the Missions drawer: watch an
  ad once per UTC day for a flat `SHARDS_AD_REWARD` (20) shards, exempt from
  `DAILY_SHARD_CAP` like a mission reward. Native plumbing
  (`shardsAdRequest` / `_tunlShardsRewardGranted` / `_tunlShardsRewardDeclined` /
  `shardsAdReady`) mirrors the continue's 1:1. With no native bridge (browser) the row
  stays inert. **It is offered nowhere else.** From 2026-10-01 to 2026-10-14 the same video
  also sat on the death screen as a tappable reward chip; the user removed it ("fühlt sich
  falsch platziert an"), so `ad_result` `src` is 'missions' only from 19.10 on. Don't put it
  back on the death screen. A second video or "double the run's shards" would change the
  economy and needs the numbers re-run first.
- **App analytics** (2026-10-01): `appEvent()` (state.js) sends Firebase custom events through
  the ads bridge (`{action:'event'}`, GameView.swift / MainActivity.kt): `run_start`,
  `run_end` (score, run, day_run, best, new_best, sec, cause and wx as on web), `ad_offer` and `ad_result`
  (format continue|shards, granted, how, early/src). No-op on web, which has its own relay.
  This is how ad changes are read per player; interstitial impressions come from AdMob's own
  `ad_impression`.
- **A failed rewarded load retries on a timer** (2026-09-28, both `AdsManager`s,
  `retryBaseDelay`/`RETRY_BASE_MS` doubling to the max, reset on the next fill), and iOS
  loads the three units in parallel. Before, one "No ad to show" greyed the continue ring
  and the shard row for the whole session, and a no-fill answer takes up to a minute, so
  the serial iOS start held the shard unit back behind the continue unit.
- **Android: never call `WebView.pauseTimers()` where an ad can be up** (2026-10-07,
  `MainActivity.kt`, `onStop`/`onStart` only). It is global to the process, the GMA SDK draws
  its creatives in in-process WebViews, and the translucent `AdActivity` only *pauses*
  MainActivity - pausing timers in `onPause` froze every Android ad mid-countdown with no
  close button from 2026-07-13 to 18.6.4. Test ad changes on the emulator
  (`reference_android_emulator` memory): show the ad and check the countdown moves.
- **Consent and analytics order (2026-10-11, GA4 read).** The UMP form stays at launch (it
  gates ad requests). **Apple's ATT prompt waits for the end of the first finished run**
  (`AdsManager.swift` `requestTrackingAfterFirstRun()`, keyed on the game's `run_end` event,
  ~0.8 s after the death so it lands between the freeze frame and PLAY AGAIN): at launch it was
  a system dialog in front of the title, and most new US installs never tapped start. Ads before
  that answer carry no IDFA. **Android Firebase collection starts off** (manifest) and is switched
  on only once consent is settled; enabled at launch, the first session's automatic events left
  as cookieless pings that GA4 counted as phantom new users. Both apps hold the game's own
  events (`appEvent`) until consent is settled. Interstitial turns log `ad_result` with
  `format: interstitial` and `how` (shown / cooldown / not_loaded / remove_ads).
- **Android Play Games sign-in needs the app-signing-key SHA-1** on a Play Console credential;
  the upload key alone fails every Play install with `DEVELOPER_ERROR`. Sign-in at launch is
  automatic only; the manual `signIn()` runs from the leaderboard tap.

## Ship unlock economy

Every paid ship (`SKINS` in `src/constants.js`) needs two things at once:
- **`cost` shards** - earned from collected coins (`runCoins`, banked at death), capped by
  `DAILY_SHARD_CAP`; the 3 daily missions and the rewarded-ad bonus (`SHARDS_AD_REWARD`) are
  exempt (real ceiling ~300/day).
- **`stardustGate` days played** - `stardust` in `state.js`, +1 per calendar day opened
  regardless of skill or how much is played, +1 bonus per 7-day unbroken streak. Never
  spent, only checked as a `>=` threshold, so a tier's gate doesn't stack on the next.

The Stardust doc block in `constants.js` has the worked timelines per player tier and why
neither currency alone can do this job.

**The streak pays in shards, not only in stardust (2026-09-22).** The +1 bonus ✦ only moves
a player who is already stardust-bound, and at a realistic daily income shards bind the lower
tiers - so every `STARDUST_STREAK_BONUS_DAY`-th unbroken day also pays `STREAK_WEEK_SHARDS`
straight into the wallet, outside `DAILY_SHARD_CAP` like the mission and rewarded-ad payouts,
and banks one rest day (`STREAK_GRACE_MAX`). **A rest day absorbs a single missed day instead
of resetting the streak; two missed days still reset it, and banked stardust is never taken
away.** `bestStreak` (`state.js`) is monotonic and is what the streak paints read, so an
earned part can never be taken back. All of it runs in `lifecycle.js` `dayRollover()`, which
is called from **both** `titleScreen()` and `startPlay()` - opening the app is what earns the
day, and a session left open across midnight still rolls over. `test-sim.js` guards the
streak, the crate, the rest day and `bestStreak` against the real function.

**Stardust says what it is, where it is asked.** The ALL SHIPS wallet always shows ✦ with the
"flight days" label (it used to hide at 0 and after the last ship), a locked tier reads "in N
days" instead of `3/5 ✦`, tapping ✦ opens the **stardust path** (`showStardustPath`, the full
day-0-to-last-ship track with the earned paints on it), and the day's grant is reported once
on the title (`dayGrant` / `DAY_GRANT_SEC`) and once as a chip on the first death screen of
the day. Exception: before the first run ever there is no arrival card (2026-10-14, the title
has to say "TAP TO FLY" instead); the first death screen's chip still reports day 1. The 19:00 reminder swaps one text variant for the streak line from
`NOTIF_STREAK_MIN` on - never as a threat.

**The shard ladder (`SKINS[].cost`) is set just under what each tier's stardust gate implies,
so stardust is the binding constraint at every tier** and the last ship lands on its gate
day. **Re-run the numbers before changing either side - a shard-side raise silently
re-breaks the gate schedule.** The old ladder flipped the binding constraint to shards and
made the top tiers unreachable (`docs/design-history.md` -> "Ship unlock economy").

**Hangar paint, the Lackiererei (2026-09-22, replaced the six fixed liveries of 2026-09-17).**
Catalogue and prices in `PAINT_*` (`constants.js`), rendering and the Paint sheet in
`src/paint.js`, ownership and kits in `state.js`. The sheet opens from the PAINT pill on the
ALL SHIPS sheet once `LIVERY_GATE_SKIN` is owned, so the first paid ship stays the first shard
goal. The user called the old set "langweilig, nicht abwechslungsreich": it could only lighten
or darken the ship's own hue, so all six read as one ship. Rules, each load-bearing:
- **A kit of five slots** (`PAINT_SLOTS`): hull colour, pattern, pattern colour (accent),
  material (finish), reactive effect. Each part is **bought once for the hangar** and combined
  freely **per ship** (`shipPaint`, keys `tunnel_paint_owned` / `tunnel_ship_paint`). Colours
  are one catalogue shared by the hull and the accent slot. **Not part of Unlock All Ships.**
- **The hull may change hue; the ship's LIGHT never does.** Glow, nozzles, intake rings,
  running lights, strobes and the share-card glyph's glow stay in `SKINS[].shadow` - that is
  what keeps a RACING-red PEARL readable as PEARL. Never paint the light.
- **Purely visual** - no perk, hitbox, placement or leaderboard effect, no `shadowBlur`, no
  `rng()`. The ghost and the wrecked death frame always draw FACTORY (kit 0).
- **Earned parts** (`earn`: GOLD best 500, ORBIT all 7 worlds, DIAMOND 30 stardust, COMET and
  ECLIPSE on `bestStreak`) are read live from monotonic stats, never stored, and can never be
  bought. A streak part reads the BEST streak, never the current one - a paint that a missed
  Tuesday takes away again would be the only part in the hangar that can be lost.
- **The Paint sheet is five tabs over a grid of exactly TWO rows** - a third row does not fit
  the screen (user's call). A catalogue that grows gets more columns, never another row;
  `test-sim` fails if a part lands outside the panel or on a third row.
- **No RANDOM and no DAILY PAINT button** (dropped on the user's call 2026-09-22, right after
  they were built): the sheet offers the parts, nothing else. A daily free kit and a shuffle
  were both in the concept; do not re-add either without being asked.
- **Reactive effects read the flight** (`paintSignals`): EMBER = thrust (eased heat), PULSE =
  last coin (`paintCoinFx`, set in systems.js, presentation only), AURORA/NACRE = climb roll,
  NEBULA = scrollX, FIRESTORM = score toward the record, full blaze ON FIRE. Outside a run a
  scripted loop plays them so they can be judged before buying.
- **Everything from big masses** (~35px in flight); detail only on top of a mass. The traps
  still hold: **a mark on the NOSE is invisible**, **small repeated details read as damage**,
  **an additive wash has no headroom on a pale hull** (pale paints use `source-over`). A
  FACTORY accent on a factory hull is **ink or light by luminance**, never a lighter shade of
  the hull (light amber on AMBER vanished).
- **Prices**: the full kit (7870) is ~98 days of the ~80 shards/day a real player banks; the
  old set (1240) was done in ~15. Old finishes migrate once (`PAINT_LEGACY`): owners get the
  parts, ships keep their look.

**Lackiermeister IAP (2026-10-09, user's picks: real money, $4.99 tier 1, earned parts stay
earned)**: non-consumable `unlock_all_paints`, the third shop row. An entitlement flag
(`allPaintsOwned`, key `tunnel_all_paints`) read live by `paintPartOwned()` for every part
**for sale**, current and future - **never written into `paintOwned`**, so a refund or a
restore on a new device is exact, and **earned parts (`earn`) still wait for their stat**.
It also opens the PAINT pill without `LIVERY_GATE_SKIN`, so a buyer reaches what they paid
for. Like the ships IAP it touches no currency. App-only like the whole Lackiererei.
`test-sim.js` guards ownership, the load-time kit check, the pill, the shop row in every
language and the product id.

**Unlock All Ships IAP**: non-consumable `unlock_all_ships` (next to `remove_ads`) that
force-unlocks every ship, current and future (`allShipsOwned` in `state.js`, **re-applied
on every load**, never a snapshot). Priced above Remove Ads because it skips up to a year of
daily return and ships carry real perks. Shop UI in `draw.js` `showShop`; the bridge is
product-ID-keyed in `IAPManager.swift` / `BillingManager.kt` (mirror each other).
**Shards and stardust are untouched** - an entitlement flag, not a currency grant.
`Configuration.storekit` is for local testing only.

**The shop (2026-10-09, layout A of the concept page, user's picks:
https://claude.ai/artifact/Ubnf1p8wT8sHZkuZDpE4xr).** Three cards side by side (`draw.js`
showShop, `_shopCards`): a drawn picture (`drawShip`, no sprites), the name, one line of use,
one value line, the price as the button; the whole card is the tap target. Rules:
- **The price is the store's own string, never a number in code.** StoreKit `displayPrice` /
  Play `formattedPrice` (the offer Play picks for the country) are pushed as
  `_tunlNativeUpdate({iapPrices})` (`IAPManager.loadPrices`, `BillingManager.prices`, re-pushed
  on Android's `onPageFinished`), validated and cached by `setIapPrices` (`state.js`). The five
  regional tiers mean only the store knows what this player pays. No price yet reads `T.shopBuy`.
- **The value line is read live, never a fixed claim**: ships = the furthest locked ship's
  stardust wait ("in N days", the ALL SHIPS sheet's own wording), shards once every gate is met;
  paints = the shard price of the parts for sale not yet bought; owned = "future ones included".
  No percentages (marketing rule).
- **Owned cards stay** with their picture and an outlined `T.shopOwned` instead of a price, and
  are no longer a button. Restore is a text link in the header (a 44px target); once all three
  are owned it becomes the thank-you line.
- **Entry points**: the title rail icon and the ALL SHIPS sheet's gold "all now" chip (top-left,
  apps only, while a ship is locked). `shopSrc` records which.
- **Events** (`appEvent`): `shop_open {src}`, `iap_tap {product, src}`, `iap_restore {src}`, and
  `iap_owned {product, in_shop}` on the false->true ownership change in `main.js` (in_shop 0 =
  a restore on a new install or a promoted IAP). Read these before changing the shop again.
- Not built (user left it to Claude): a discounted "everything" bundle - a fourth store product
  in five tiers on both stores, only worth it once `iap_tap` shows the shop is used.

**Rating asks (2026-10-09, same concept page, user's picks R1-R5).** The system review sheet
(`maybeRequestReview`, `update.js`) is **queued at the moment and fired on a calm title**
(`queueReviewAsk` / `flushReviewAsk`, `REVIEW_TITLE_CALM_SEC` of no card or panel in a row):
- Moments: a record of `REVIEW_MIN_SCORE`+ (all-time or today's), a ship unlocked at death, a
  completed 7-day streak (`dayRollover`). The strongest waiting one wins (ship > week > record).
  It used to fire inside `commitDeath`, over the death screen's own record celebration.
- Same commitment gate and `REVIEW_COOLDOWN_MS` for every moment. The gate is
  `REVIEW_MIN_STARDUST` days **or** `REVIEW_MIN_RUNS` started runs (loosened 2026-10-11 on the
  user's pick: zero `review_ask` in 28 days, ratings only in CH, and Apple counts ratings per
  country). `review_ask {why, sent, runs}` logs each ask (`sent` '0' = held back by the gate, text because GA4 showed the number as "(not set)";
  cooldown skips log nothing). Read it before loosening the gate again (concept item R6, not built).
- Settings has a quiet "★ RATE" row beside HOW IT WORKS (apps only): the "review" bridge with
  action `write` opens the store's review form (App Store `?action=write-review`, the Play
  listing); logged as `review_link`. **Never bind the system sheet to a button, never reward a
  rating, never ask "do you like TUNL?" first** - both stores forbid it.

## Possible future features

- Multiple difficulty modes
- Mobile fullscreen on iOS/Android
- Level theming (lava/ice/neon)
- Additional coin types beyond the current eight (gold/blue/red/orange/green/bomb + the two hazards poison/drain)
- Friend ghosts carried inside a share link (see Ghost run below - the local ghost is
  already only a few hundred bytes, so a shared one is mostly a transport problem)
