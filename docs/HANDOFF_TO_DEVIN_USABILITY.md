# Handoff to Devin — FrogPaper Mobile usability pass (finish phases 5+)

**Date:** 2026-12-22
**Why this handoff:** the user's AutoClaw session is nearly out of credits (123 left).
Phases 1–4 of the usability plan are implemented, checked and pushed to
`origin/main`. The remaining work (Build-screen simplification, Gallery header
consolidation, on-phone check) is described below.

---

## 1. TL;DR — current state

| Item | State |
|------|-------|
| Mobile repo (`main`) | **Pushed to `origin/main`** — includes 4 usability commits + README/doc updates (see §2) |
| App version | Still **1.18.0 / versionCode 63** — no version bump, no new APK, no release for the usability work |
| Plan | `docs/USABILITY_IMPROVEMENT_PLAN.md` (findings **U1–U10**, phases, 200-credit budget) |
| Checks | **All 28 `check:*` suites pass**; `check:screens` now **61** checks; `check:versions` 8/8 |
| Phone | Galaxy S24 FE serial `R5CXC1MSVSM` — **not visible to ADB** at last check; nothing installed on it |
| Website repo | Untouched at `a2c7c36` (shows 1.18.0, the released build from before this pass) |

## 2. Commits on `main` (newest first)

- `b4a93c5` README: update check:screens count after usability pass
- `892fc18` **Usability phase 3+4**: visible gallery more button, empty states with next step, accessibility labels
- `5f3e050` **Usability phase 2**: plainer Generate flow (folded engine, clear result action, painting state) and tidier Detail actions
- `8b1a66d` **Usability phase 1**: plain Home status, refreshed welcome tour, safer prompt history
- `9a525e8` Add usability improvement plan (~200 credit pass)

## 3. What is done (do not redo)

| Finding | What changed | Where |
|---|---|---|
| **U1** Home status | "Server is awake / Server is napping" + "waking…" plain lines; offline shows a **Try again** button; raw URL/count/version removed from Home and added as **Server** / **Server version** rows in Settings → About & diagnostics (Connection card still shows URL) | `HomeScreen.js` (`onlineDetail`, `retryButton`, `checkBackend`), `SettingsScreen.js` About rows |
| **U2** Welcome tour | Last slide names the bottom tabs (Home, Generate, Gallery, Chat, Settings) and Prompt history in Settings; footnote says "See this again in Settings › About & diagnostics"; Help card gained a **Show the welcome tour again** row (calls existing `showWelcomeAgain` → `resetWelcome()`) | `WelcomeTutorial.js`, `SettingsScreen.js` Help card, `check-welcome.js` (now 21 checks incl. tab names) |
| **U3** Prompt history | **Edit** is the filled button (loads into Generate, nothing runs); **Make again** is the secondary button, disabled while a tap is in flight and shows `Starting…`; hint text updated | `HistoryScreen.js` (`startingPrompt`, `makeAgain`, `editPrompt`) |
| **U4** Generate declutter | Engine chips folded into an **AI Engine** row showing the current engine (`engineOpen` state, default `false`); chips, description and key hint render inside when opened; `Quick negatives` already lived inside **More options** (unchanged) | `GenerateScreen.js` |
| **U5** Generate result | Result card: full-width filled **Set as wallpaper** (or **Save to device** when `!capabilities.canSetWallpaper`), then secondary **Save to device** + **Generate again**, and **Open gallery ▸** as a text link; `generate()` starts with `if (loading) return;`; while loading the pinned button shows spinner + `Painting… Ns`, hint reads "This can take up to a minute. Keep the app open." | `GenerateScreen.js` (`resultActionWide`, `resultGalleryLink`, `busyRow`) |
| **U6** Detail | Target picker relabelled **Use it on**; **Set as wallpaper** is the single filled primary (Save to device primary only if wallpaper unsupported); Save to device / Share / Add text / Generate again in one 2×2 `secondaryGrid`; Delete unchanged at the bottom | `DetailScreen.js` (`primaryAfterTarget`, `secondaryGrid`, `gridButton`; old `wallpaperButton*`, `shareButton*`, `generateAgainButton*` styles removed) |
| **U7** Gallery (partly) | Every tile has a visible **⋯** `moreBadge` (top-left) opening the same sheet as long-press (`setSheetItem(item)`), labelled "More options for …"; tip text mentions it. **Header consolidation NOT done — see §4.2** | `GalleryScreen.js` (`moreBadge`, `moreBadgeText`, tip copy) |
| **U8** Empty states | Gallery empty cards (phone + server) now "No wallpapers yet" with a **Generate a wallpaper** button (`styles.emptyButton` → `navigation.navigate('Generate')`); History empty state gets **Go to Generate** (→ `navigate('Tabs', { screen: 'Generate' }, { pop: true })`) | `GalleryScreen.js`, `HistoryScreen.js` |
| **U9** Accessibility (partly) | `accessibilityRole`/`accessibilityLabel` added to result actions, History buttons, Detail actions, tile ⋯, Generate favourite chips (`Use saved prompt: …`, `Remove saved prompt`). Full sweep/font-scale check NOT done — see §4.3 | several screens |

**Tests touched:** `mobile-app/scripts/check-screens.js` (now 61 checks: Home status wording/no-URL, History button order, Generate/Detail/Gallery source assertions), `mobile-app/scripts/check-welcome.js` (21 checks), README test-table row for `check:screens`.

## 4. Remaining work

### 4.1 U10 — Simplify the Build screen (biggest item)

File: `mobile-app/src/screens/PromptBuilderScreen.js` (~1,950 lines).
Goal (from the plan): make the power screen friendlier without removing anything.

1. **Sticky footer**: a bottom bar with **Use this prompt** always visible (currently it can scroll out of reach). Copy the existing pattern in `GenerateScreen.js`: the pinned `actionBar` is a sibling of the `ScrollView` with `onLayout` measuring `barHeight`, and the scroll `contentContainerStyle` adds `paddingBottom: barHeight + spacing.lg`; include `paddingBottom: insets.bottom + spacing.sm`.
2. **One-line hint at the top**: e.g. "1 Pick a few options → 2 Preview → 3 Use this prompt" (plain words, keep it short).
3. **Collapse by default**: Recipes and Sessions sections start closed; must keep a one-tap way to open them.

Constraints / strings tests rely on (do not rename): `Recipe`, `Sessions`, `Preview`, `Check prompt`, `Use this prompt`, `Clear all`, `Cleared everything.`, `Recent`, `Recipes`, `Save recipe`, `Yours`, `Prompt check`, `Strengthen suggestions`, `Use strengthened prompt`, `Randomise` / `Roll all` (Christmas pack), `rowChevron`.
Relevant suites: `check:ui` (**139 checks**, mounts Build: every dropdown, filter, recents, undo, recipes, live theme switch), `check:builder`, `check:recipes`, `check:recipelib`, `check:recipetransfer`, `check:sessions`, `check:pins`, `check:christmas`, `check:promptquality`, `check:keyword-bank` (scans source text). If `check:ui`'s count changes, update the README row for `npm run check:ui`.

### 4.2 U7 follow-up — Consolidate the Gallery header

File: `mobile-app/src/screens/GalleryScreen.js` (`ListHeaderComponent`, ~lines 960–1230).
Current header (when `images.length > 0`): search input → **three** `styles.sortRow` chip rows (`SORT_OPTIONS`, `BUCKETS`, `RATIO_IDS`) → favourites toggle (`favToggle`) → `Tags` title + tag chips + Clear / Manage / Select several → `toolRow` (Labels toggle, 🎲 Random wallpaper) → count `header` → accent **Upload image** button (`uploadButton` → `pickAndUpload`).
Goal: keep search visible; collapse sort + bucket + ratio into one compact trigger (e.g. a "Sort & filter" row / sheet that shows the active choices); keep tags + favourites as the one visible chip row; move Upload into a compact **+** menu. Every capability must stay reachable in ≤ 1 extra tap.

Source strings asserted by tests (keep them): `BUCKETS.map`, `bucketCounts[id]`, `RATIO_IDS.map`, `ratioCounts[option.id]`, `matchesFilters(img, { bucket, ratio }`, `ensureDimensions(images, sourceUri)`, `setBucket(prefs.bucket)`, `bucket, ratio`, `bulkExport`, `>Export<`, `runSheetAction('tag')`, `pickAndUpload`.
Suites: `check:gallery-filters`, `check:tags`, `check:favorites`, `check:local-gallery`, `check:offline`, `check:ui`, `check:screens` (Gallery checks: `styles.moreBadge` + `setSheetItem(item)`, `More options for`, `or long-press it`, `styles.emptyButton` ×2).

### 4.3 U9 remainder + on-phone verification

- Check Android font scale 1.3× does not clip primary buttons/labels; add missing `accessibilityLabel`/`accessibilityRole` on any remaining icon-only controls (earlier scan found only text rows in `PromptBuilderScreen.js` with `▸` chevrons — those rows carry text already).
- When the phone is visible to ADB (`adb devices -l` → `R5CXC1MSVSM`):
  1. Build a signed test APK: `$env:ANDROID_HOME='C:\Users\alive\AppData\Local\Android\Sdk'`, then
     `powershell -ExecutionPolicy Bypass -File 'E:\C drive\FrogPaper\FrogPaperWebsite\tools\release.ps1' -AndroidDir 'E:\C drive\FrogPaper\FrogPaperMobile\mobile-app\android' -OutFile 'E:\C drive\FrogPaper\FrogPaperMobile\FrogPaper-release-signed.apk'`
     (release key `CN=FrogPaper`, cert SHA-256 `f59a1728b2c14921358137277d596125845b0a83f7e45aaf9c54137307bc0644`; script refuses wrong keys).
  2. `adb -s R5CXC1MSVSM install -r <apk>` — same versionCode 63, installs over 1.18.0, data kept.
  3. Run the 5-task script in `docs/USABILITY_IMPROVEMENT_PLAN.md` §6 (T1, T2, T3, T4, T5) + airplane-mode Generate.
- Do **not** publish a release or bump the version unless the user asks. When they do, follow the 1.18.0 steps: bump in `app.json`, `package.json`, `package-lock.json` (2 spots), `android/app/build.gradle`; add `docs/RELEASE_NOTES-vX.md`; run `npm run check:versions`; build with `release.ps1`; update website `E:\C drive\FrogPaper\FrogPaperWebsite` (`index.html` + `downloads.html`: `softwareVersion`, all `data-android-version` / `data-android-size` / `data-android-sha256`, What's-new cards, changelog list + count); `gh release create vX.Y.Z <apk>#FrogPaper-release-signed.apk --repo sunnyskyess420/frogpaper-mobile --title "FrogPaper Mobile X.Y.Z" --notes-file docs/RELEASE_NOTES-vX.Y.Z.md --latest` (gh is logged in as `sunnyskyess420`).

## 5. Rules for every change

- After each change run **all 28** `check:*` suites in `mobile-app/` (loop over `package.json` scripts `check:*`); every one must pass. Update README counts when a suite's count changes.
- Styles via `themedStyles()` + `colors.*` / `spacing` / `radii` tokens only — `check:theme` fails on raw hex colours.
- Plain words, one filled primary per screen, nothing destructive without its existing confirm/undo, nothing removed that users had.
- Leave alone: untracked scratch `preview.html`, `preview.png`, `preview-shot.js`, `build-1.18.0.log`, `docs/HANDOFF_TO_DEVIN_1.17.1.md`, and the two 0-byte files `index.html` / `downloads.html` at the mobile repo root (stray, not ours to delete without asking).

## 6. Verification snapshot (at handoff time)

- `npm run check:screens` → **61 passed, 0 failed**
- `npm run check:welcome` → **21 passed, 0 failed**
- All `check:*` suites → **28/28 pass** (run just before commit `892fc18`; `b4a93c5` changed README only)
- `npm run check:versions` → **8 passed, 0 failed** (1.18.0 / versionCode 63)
- No preview/APK built for the usability commits; nothing installed on the phone.
