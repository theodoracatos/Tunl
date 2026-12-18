# iOS screenshots from the 20.0 capture (queued 2026-12-16)

ASC locks screenshots on a live version, so these ride on the next iOS version (after 20.0).
Built in commit 9a0cf23, all under `Screenshots/iOS_20.0/<locale>/` (16 locales).

| ASC display type | Folder | Size | Status on the live page |
|---|---|---|---|
| `APP_IPHONE_67` (6.9") | `portrait-6.9in/` | 1320x2868 | replaces the 18.4 set (old F-14 hull, old HUD) |
| `APP_IPHONE_65` (6.5") | `portrait-6.5in/` | 1284x2778 | replaces the 18.4 set |
| `APP_IPHONE_DUO` | `duo-inner-landscape/` + `duo-outer-portrait/` | 2853x2007 + 1398x2034 | NEW - none uploaded so far; mandatory from April 2027 for iOS 27.1 SDK builds |

The Duo set takes both sizes in one `APP_IPHONE_DUO` set (max 10): upload inner 01-06 first,
then outer - or check in ASC which order the unfolded page shows first.

## Before applying

- Locale folders are the in-game codes (`en`, `pt-BR`, `zh`, ...); map them to the ASC
  locales the version has (en-US + en-GB both take `en`; `zh` = zh-Hant; es-ES + es-MX take `es`).
- Upload mechanics: `reference_console_automation` memory, "screenshots" (iris v1
  `appScreenshots` reserve -> PUT slices -> PATCH uploaded).
- Keep the 18.0 App Previews (still valid) unless a new preview cut exists.
- If the title or death screen changed since 20.0, recapture first (~10 min, `Screenshots/README.md`).

## Applied with 20.0.1 (2026-12-18)

All 18 ASC locales of version 20.0.1: 6.9" and 6.5" replaced, `APP_IPHONE_DUO` added (inner 01, 03-06,
then outer 01, 03-06; frame 02 left out of both). Verified server-side: every set matches the local
JPEGs by name, size and order, all `COMPLETE`. ASC's background copy of the old 20.0 sets
(`SCREENSHOT_TOO_MANY` 409s in fr-FR, pt-BR, zh-Hant, ar-SA, pl) was repaired by deleting the copies.

App Previews: the 18.0 previews were replaced by a new cut, `Screenshots/iOS_20.0.1/creative/
tunl-app-preview-1920x886.mp4`, in 6.9", 6.5" and the new Duo slot, all 18 locales.
