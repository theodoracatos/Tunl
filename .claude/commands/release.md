# Release Command

Prepares a new TUNL version for submission to the App Store and Google Play, and checks
whether the marketing site needs updating to match. This recurs every version bump -- run
it instead of re-deriving the process from scratch each time.

**Marketing site is flytunl.ch only, in `flytunl-site/` (this repo).** Never touch the
Schedly repo (`Schedly/Schedly/wwwroot/tunl/`) for TUNL -- schedly.ch is frozen since
2026-08-29, not decommissioned, just not maintained.

Scope: this command gets everything *ready* for submission. It never runs an actual
Xcode archive/build, never touches App Store Connect / Play Console, and never commits
or pushes on its own (use `/autocommit` separately once you're happy with the result).
Those stay manual, gated steps for the user.

## 0. Figure out what this release actually is

- Confirm the target version number with the user if it's not already obvious from
  context (e.g. "V4.0"). iOS and Android don't have to share a version number history
  (see `project_release_status` memory for why they've drifted before) but should
  usually land on the same marketing version for a given release unless told otherwise.
- Ask what's actually new in this release if it isn't clear from the conversation --
  the release notes and marketing copy need real content, not filler.
- If new app icon / logo assets are part of this release, confirm the user has actually
  provided the source files (don't proceed on icon replacement with placeholders or by
  generating your own -- ask for the files, or wait if told to).

## 1. Run the test suite first

Run `npm test` (i18n key-parity + difficulty/scoring math + collision geometry checks).
If anything fails, stop and fix or flag it before touching version numbers or store
copy - don't prepare a release on top of a known-broken invariant.

**1.1 SDK check** -- run `node tools/sdk-check.mjs` (read-only, a few seconds). It lists every
Gradle, Swift and npm library with a newer stable version, plus `npm audit`. Exit 1 means something
could not be checked: say what, don't report "all current".
- Give the user a short recommendation, not the raw list: ad SDK fixes, security findings and
  anything near a store deadline are worth taking; majors and the Gradle / Android Gradle Plugin
  jump are a task of their own, never a rider on a release. **Update only what the user picks.**
- After an update build both apps and test what the script names beside the library. An ad SDK
  change needs a real test ad on both: Android on the emulator (`reference_android_emulator`
  memory), iOS in the simulator or on the user's iPhone. `npm test` covers no native SDK.
- A newer version may need a newer Kotlin or compileSdk (Ads 25.6.0 needed Kotlin 2.3).
  Kotlin, the Android Gradle Plugin and Gradle move together, capped by Kotlin's support table (link in
  `Tunl.Android/build.gradle`), so those two may stay on the list on purpose.

## 2. Version bump

**iOS** -- `Tunl/Tunl.xcodeproj/project.pbxproj`, both the Debug and Release config
blocks (search `MARKETING_VERSION` and `CURRENT_PROJECT_VERSION`, there are 2 of each):
- `MARKETING_VERSION` -> the new version string (e.g. `4.0`)
- `CURRENT_PROJECT_VERSION` -> bump the build number by 1 from whatever it currently is

**Android** -- `Tunl.Android/app/build.gradle`:
- `versionName` -> the new version string, quoted (e.g. `'4.0'`)
- `versionCode` -> bump by 1 from whatever it currently is

**Shared / web** -- `src/constants.js`:
- `TUNL_VERSION` -> the new version string (e.g. `'4.0'`). Single source of truth
  shared by all three targets; `build-play.mjs` and `build-site.mjs` read it and stamp
  `<meta name="tunl:version">` into every generated page, and it is exposed as
  `window.TUNL_VERSION` at runtime. Not user-facing (the homepage "New in X" hero badge
  is the human-readable signal) -- just keep it in sync with the two native version
  strings above.

Verify all three after editing (`grep -n "MARKETING_VERSION\|CURRENT_PROJECT_VERSION"` /
`grep -n "versionCode\|versionName"` / `grep -n "TUNL_VERSION" src/constants.js`) rather
than trusting the edit blind.

## 3. App icon replacement (only if new assets were provided this release)

**iOS** -- single 1024x1024 PNG, no other sizes needed (modern single-size app icon):
`Tunl/Tunl/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png`. Overwrite in place,
keep the filename identical (`Contents.json` in that same folder references it by name).

**Android** -- adaptive icon, two pieces:
- Foreground layer, one file per density under `Tunl.Android/app/src/main/res/`:
  `drawable-xxxhdpi/ic_launcher_foreground.png` (and any other `drawable-*hdpi` density
  variants present -- check what exists before assuming only xxxhdpi).
- Legacy flat icon (pre-API-26 fallback), one file per density:
  `mipmap-mdpi/ic_launcher.png`, `mipmap-hdpi/ic_launcher.png`, `mipmap-xhdpi/ic_launcher.png`,
  `mipmap-xxhdpi/ic_launcher.png`, `mipmap-xxxhdpi/ic_launcher.png`.
- Background stays a solid color (`@color/tunlBackground`, referenced from
  `mipmap-anydpi-v26/ic_launcher.xml`) -- don't touch that unless the brand color itself
  changed, that's a separate decision from a logo refresh.
- If you only have a single high-res source image and no pre-sized exports, say so
  explicitly rather than silently stretching one image across every density slot --
  ask the user for properly sized exports, or flag that the icon will need a proper
  multi-density export pass before this step can be done right.

**Wordmark/logotype assets** (only if the *wordmark/logotype*, not just the app-icon
glyph, also changed -- these are different things, don't conflate them): masters live in
`branding/` (`wordmark.svg`, `wordmark-light.svg`, `icon-mark.svg`,
`feature-graphic.svg`). Run `branding/export-icons.sh` to regenerate every raster from
the masters -- it writes iOS/Android icon rasters, `flytunl-site/site/`'s favicons and
`wordmark.svg`, and `branding/web/`'s copies in one pass. Never hand-edit the generated
rasters directly.

## 4. Release notes AND promotional text, all 16 languages

Two separate fields, both needed, don't ship one without checking the other:

**4.1 What's New / release notes** (both stores, version-specific) -- same language set
as the game's own i18n (`src/i18n.js` `LANG_ORDER`): en, de, fr, it, es, pt, ja, ko, zh,
ru, ar, tr, id, pl, hi, el.
- Write real content based on what's actually new this release (step 0) -- don't reuse
  a previous version's notes with the number swapped.
- Keep every language under Google Play's 500-character-per-locale release notes limit
  (write a quick length-check script, don't eyeball it -- see past `store-metadata/*/
  release-notes.md` files for the pattern). App Store's limit is far more generous, so
  one set of copy covers both.
- Match TUNL's existing voice: short, punchy, second-person, a little dramatic -- "push
  into the dark", not corporate changelog-speak.

**4.2 Promotional text** (App Store Connect "Werbetexte" field only -- Google Play has
no equivalent, don't look for one). 170-char limit per locale. This is EASY TO FORGET
because it's a separate field from What's New, sits above the description in ASC, and
was left empty through 9.0 -- always check it explicitly, every release, not just when
asked.
- Evergreen tagline copy (the daily-cave hook, hold-to-climb/release-to-fall), not
  version-specific -- once it's good it doesn't need rewriting every release the way
  What's New does. Only touch it again if the pitch itself changes or the user asks.
- If it's already populated from a prior release and nothing about the core pitch
  changed, leave it alone -- don't silently overwrite existing promo copy.
- If it's empty (a new locale, or a gap like the pre-9.1 state), draft it now rather
  than leaving it blank -- don't skip this field because the task at hand was framed as
  "release notes."

Deliver both as one markdown file (one section per language, per field -- see
`store-metadata/9.1/release-notes.md` for the shape) via the scratchpad + SendUserFile,
not just inline chat text -- it needs to survive being copy-pasted into two different
consoles across 15+ locale fields each.

**4.3 Queued store-listing changes** -- check `store-metadata/pending/` every release. Each file
there is a name/subtitle/keyword/description change that waited for a version (ASC locks those
fields while a version is in review). Apply what its "Before applying" list allows, then move the
file into this version's `store-metadata/<version>/` folder so `pending/` only holds what is still open.

**4.4 App Store header + search card** -- the iOS 27 "Kopfzeile und Suchergebnisse" picks do NOT carry
over to a new version (20.0 went live with both slots empty, found 2026-12-18). A version in review shows them
read-only. Once the new version is live: live version page -> Kopfzeile / Suchergebnisse -> "Inhalte durchsuchen"
-> pick the approved assets -> "Veroeffentlichen". Put it in the final report as an open step until done.

## 5. Check flytunl.ch

The marketing site lives in **this repo**, at `flytunl-site/` -- never the Schedly repo
(frozen since 2026-08-29, see `reference_store_listing_urls` memory). Decide, based on
what's actually new this release, whether any of these need a copy update:
- **Homepage whatsnew banner**: edit `hero.newBody` (and its translations) in
  `flytunl-site/i18n/home.json` -- NOT `flytunl-site/site/index.html` directly, which is
  generated + gitignored. See `project_homepage_i18n` memory for the full edit workflow
  (`home.src.html` + `home.json`, rebuilt by `build-site.mjs`). Falls back to English if
  a translation is missed, so a partial update is safe but should still be finished.
  This string goes stale on every release if not bumped.
- The homepage's feature list -- only if this release adds/changes a *persistent*
  feature (new coin type, new obstacle, new system). A release that's just an icon
  refresh or a bug-fix pass usually doesn't need it touched.
- `flytunl-site/site/support/index.html`'s one-line game description -- only if the core
  mechanics list it enumerates (stalactites, mines, cannons, etc.) is now out of date.
  This page is plain English HTML, edited directly (not part of the i18n build).
- Screenshots/hero video under `Screenshots/` and `flytunl-site/site/media-*/` -- these
  go stale fast (they're simulator captures) but replacing them isn't something you can
  do yourself; flag to the user if the visible gameplay has changed enough that current
  screenshots look wrong, and let them recapture.
- Edits here are draft-only until deployed -- run `flytunl-site/deploy.sh` (which
  rebuilds via `build-site.mjs`/`build-play.mjs` before uploading) to actually push
  live, per the standing "site update only after the version is live" rule.

## 6. What this command does NOT do

State this explicitly in the final report so the user knows what's still manual:
- No Xcode archive/build, no `gradlew` build, no `.aab`/`.ipa` generation
- The iOS upload is one command once the user says go: `Tunl/upload-ios.sh` (archive,
  cloud-sign, upload to App Store Connect; `--dry-run` exports an `.ipa` without
  uploading). Auth is the Apple ID in Xcode > Settings > Accounts, or an API key via
  `~/.appstoreconnect/tunl.env` (see the script header). It uploads the build number
  bumped in step 1, so never run it before the bump. Linking the build to the ASC version
  and submitting stay separate steps.
- No App Store Connect or Play Console submission (version fields, screenshots upload,
  release notes paste, review submission) -- those need the user's own login
- No git commit/push (run `/autocommit` in each repo separately once satisfied)
- No new screenshot/video capture (simulator-only, needs the user's own machine)

## 7. Memory sweep (every release, also when it goes live or is submitted)

Status memories rot after every release - it has needed a cleanup six times. Before the
final report, in the memory directory (`~/.claude/projects/-Users-theodoracatos-Development-Tunl/memory/`):
- `project_release_status`: replace the block of this release with its current state
  (bumped / submitted / live). It holds STATE only - collapse superseded versions to one
  "Live" line, never append a dated log.
- Every `project_*` memory whose work ships in this release: fix the `description:` and any
  "uncommitted / not deployed / apps not built" line. Find them with
  `grep -il 'uncommitted\|not deployed\|not yet committed\|apps not built\|not in any app build'`,
  and map commits to releases with `git merge-base --is-ancestor <commit> <release commit>`.
- Keep `MEMORY.md` hooks short and status-free. Rules: `feedback_memory_hygiene`.

## 8. Final report

Give the user a short checklist: what got bumped/replaced/drafted, what's still needed
from them before this can actually ship, and where to find the release-notes file.
