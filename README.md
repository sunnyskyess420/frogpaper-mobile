<img width="1024" height="1024" alt="Gemini_Generated_Image_hpwt4bhpwt4bhpwt" src="https://github.com/user-attachments/assets/9000479d-f5d6-4508-b46f-985b50cd0a2f" />


🎨 Meet Pip, the Chief Curator
Pip is the official mascot of FROGPAPER. While he might look like he’s about to paint a masterpiece with his trusty brush and beret, his real job is making sure your phone and computer screen looks amazing without selling your data. Pip believes in open-source, privacy, and the perfect pixel. Say hi to him in the issues tab! 🐸



# FrogPaper Mobile

AI wallpaper studio for Android. Generate phone wallpapers from a text prompt or
build them from dropdowns, keep them on the phone where they cannot be lost, and
rotate them as your wallpaper.

**Versions:** app **1.19.0** (versionCode 64) · backend **1.9.47**.
They move independently - the backend version changes when the API changes, the
app version when the APK changes.

**Download:** [latest Android release](https://github.com/sunnyskyess420/frogpaper-mobile/releases/latest)
· [landing page](https://sunnyskyess420.github.io/frogpaper-website/)

## What it does

### New in 1.19.0

A usability pass across the whole app - plainer words, fewer taps to the
thing you came for:

- **Build screen simplified** - a one-line "1 pick → 2 preview → 3 use"
  hint, **Use this prompt pinned at the bottom** so it never scrolls away,
  and the power features (Recipe, Sessions) moved below the everyday
  pickers.
- **Calmer Build screen, like the desktop sidebar** - the four everyday rows
  (Mood, Subject, Lighting, Setting) now come first; Mode, Style, Colour and
  Atmosphere sit under a **More options** row that starts closed and shows how
  many of its rows are set. **🎲 Surprise me** is a full-width button at the
  top, and every row opens its sheet with a one-line plain-English hint.
- **Web app friendlier** - the web app opens on **Generate** and remembers the
  last tab you used; Generate's top is just the prompt box, *Random prompt* /
  *Save prompt* pills and the Build row (the AI Engine now lives inside
  **More options** and Sessions moved to the bottom); Ctrl/Cmd+Enter generates;
  Settings cards all start folded, the Connection card speaks plain English and
  a web-only **Install app** card offers one-tap install; Gallery's two
  reminders are slim single rows; wide windows get a centred reading column.
- **Christmas pack is on the Build screen** - a visible Off/On switch right
  above the pickers it controls, with a plain explanation. (It was buried
  in Settings → Appearance in 1.17.0.)
- **Gallery header consolidated** - sort, bucket and ratio filters now live
  in one *Sort & filter* sheet with a live summary; Upload moved into a
  compact **+** menu on the count line.
- **Detail actions moved up** - Set as wallpaper, Save, Share, Add text and
  Generate again sit directly under the image; the file info, prompt and
  Avoided list no longer push them below the fold.
- **Clearer everyday flows** - plain Home status ("Server is awake/napping"
  with Try again), a refreshed welcome tour naming the tabs, safer Prompt
  history buttons (Edit vs Make again), folded engine picker on Generate,
  obvious result actions, a ⋯ button on every gallery tile, empty states
  that offer the next step, and accessibility labels throughout.
- **Help guide rewritten** - Settings → Help → *How to build a prompt*
  now matches the current screen, including the pack, Check prompt and the
  pinned button.

### New in 1.18.0

- **Simpler Home screen** - Home shows three cards: Generate a wallpaper, Browse
  gallery and New wallpaper now. Prompt history, Community chat and Settings cards
  are gone from Home.
- **Community chat is a bottom tab** - Chat sits beside Home, Generate, Gallery and
  Settings in the bottom tab bar.
- **Prompt history is a regular Settings entry** - at the top of Settings, same
  card look as the other cards; tap it to open Prompt history.

### New in 1.17.1

- **Centered wallpaper focal point** - generated wallpapers now put the main
  subject and focal point in the middle of the image, with a calm uncluttered
  lower area, instead of low in the frame where phone home-screen icons and
  the dock cover it. Prompt-only change on the backend (1.9.47), so no app
  UI changed; it applies to every engine - Pollinations, Hugging Face,
  Replicate and Gemini.

### New in 1.17.0

- **Add text to any wallpaper** - a full styling sheet on the Detail screen
  (and long-press in the gallery): editable caption prefilled with the app
  credit, five fonts, an HSV colour picker, a size slider with auto-fit, and
  **tap-to-place** on a live preview of the image. Text can run horizontally
  or vertically (reads up / reads down). The styled copy lands in the gallery
  under *Styled*; the original is never touched.
- **Christmas, inside and out** - a pine-green *Christmas* theme in Settings,
  a **Christmas pack** toggle that narrows every
  Build picker to festive options - Santa, reindeer, snowmen, gingerbread,
  nutcrackers, sleighs - and keeps *Randomise* inside the pack, plus 18 new
  holiday subjects and 5 winter settings in the banks.
- **Smarter prompts** - *Smart negatives* (Generate) scans the prompt for
  trigger words and appends the desktop's avoid-terms automatically, capped
  at the backend's 2,000-character limit; *Keep subject literal* and a
  *Check prompt* audit with one-tap strengthen suggestions live on Build.
- **Tidier gallery header** - tags get a titled *TAGS* section with
  Select several beside Manage, and *Import from my SD folder* now lives
  only in Settings.

### New in 1.16.0

This release carries everything staged since 1.14.1 - the gallery **tags**
feature listed under 1.15.0 (which was never published on its own) plus:

- **Pinned ★ favourites in every Build picker** - star any option and it
  collects in a *Favourites* section at the top of that row's sheet, above
  Recent. Pins are remembered per row on the phone.
- **Named sessions** - save a whole setup (Build rows + recipe + prompt on
  Build; prompt + engine + size + seed on Generate) under a name, then load it
  back in one tap. Overwrite-by-name, capped at 30, delete with confirm.
- **The desktop's full prompt banks** - Build pickers now offer the desktop
  app's complete lists: 130 subjects, 90 settings (new picker row), 63 styles,
  67 lighting, 54 moods, 59 atmospheres. Every list searches, and *Randomise*
  draws from the same banks.
- **Gallery filters, desktop-style** - two new chip rows: source buckets
  (All / Generated / Manual / Styled) and aspect ratios (16:9 / Portrait /
  Square) computed from real pixels, using the desktop's exact tolerances.
  They compose with search, sort, favourites and tags, show live counts, and
  are remembered.
- **Bulk export** - select mode gains *Export*: original size or a centred
  9:16 crop, written to a folder you pick (Android's folder picker, or the
  photo library elsewhere). No generation credits involved - it only copies
  images you already have.
- **Recipe import / export** - every recipe gets a ⇪ button that shares a
  `.json` file the desktop app can import directly (slots intact), and
  *Import a recipe (.json)…* brings desktop recipes onto the phone.
- **Cancellable generation queue** - the offline queue now lists every waiting
  prompt with a per-row remove, a *Stop after this one* button that aborts
  the in-flight request, and a fix so a prompt removed mid-run is never
  generated (or paid for).
- **In-app updates on Android** - *Get update* / *Download & install* now
  download the release APK, verify it (size + APK signature bytes), and hand
  it straight to Android's installer - no browser detour. Other platforms
  still open the release page.

### New in 1.15.0

- **Tags on wallpapers** - tag a picture from its long-press sheet (*Tag this
  wallpaper*), or tag a whole selection at once with *Select* → *Tag*. Tags are
  suggested as you type and offered back as chips, and every tag appears above
  the grid with how many pictures carry it: tap one to see only those, tap
  *Clear* to go back. `Night Sky`, `night sky` and `#night  sky` are one tag;
  a picture holds up to 8. Deleting a picture deletes its tags, and the store is
  kept on the phone only.
- **`npm run check:tags`** - 58 headless checks for the tag store (normalising,
  caps, bulk edits, pruning, a damaged store) and for the gallery wiring.

### New in 1.14.0

- **Five themes, switched in Settings** - Appearance offers Halloween, frog
  green, Tide (deep sea blue), Blossom (plum and pink) and **Daylight**, a
  proper light theme for bright rooms. The choice applies on the spot, reaches
  every screen including headers and modals, and is remembered on the phone.
  Screens now build their styles through `themedStyles()`, so no screen can pin
  one palette, and raw hex colours are gone from screens, components and the
  navigator.
- **Filter and Recents in every picker** - lists of 12+ options get a filter
  field, and the last five values you picked for a row come back as tappable
  chips at the top of its sheet.
- **Clear all is undoable** - six seconds to take it back, right under the
  buttons.
- **Build remembers your choices** - a half-built prompt survives closing the
  app, and the write is flushed when you leave the screen.
- **Recipes are back on the Build screen** - the row, the picker (star, "Yours",
  delete) and the save panel had shipped as unreachable code; they are wired up
  again, so recipe slots are usable once more.
- **History keeps the Avoid list** - "Make again" and "Edit" now carry the
  entry's negative prompt to Generate, so a re-run comes back the same.
- **Screen-level checks** - `npm run check:ui` mounts the Build screen and taps
  through every dropdown, filter, recent, undo and recipe flow;
  `npm run check:screens` mounts all seven screens plus the shared components and
  drives Settings -> Appearance. Both are what would have caught the missing
  recipe picker.

### New in 1.12.0

- **Automatic wallpapers use your engine** - "Once a day" / "Every time I open"
  with "Surprise me" now generate through the engine saved on the Generate
  screen (Hugging Face, Gemini, Replicate or Pollinations) instead of always
  using the free default. With no engine ever saved, a fresh install behaves
  exactly as before.
- **No silent Pollinations downgrade** - if the saved engine is gone, its key
  was removed, or the backend paints a fallback image, the automatic run is
  skipped: the current wallpaper stays, the run is reported as a failure, and
  the normal 2-hour cooldown applies.
- **11 new rotation checks** cover the saved-engine request, the rejected
  fallback (nothing saved or set) and the skipped generation when an engine is
  unavailable.

### New in 1.11.1

- **Type your own value in any Build-screen option** - every row's picker
  (mode, subject, setting, style, lighting, colour, mood, atmosphere, and
  recipe slots) now has a text field at the top: type anything, tap **Use**,
  and it lands in the prompt exactly as typed. Values you typed show up
  selected, and opening the sheet again starts from your text so it can be
  edited. Built on the composer being selection-agnostic - five new builder
  checks pin the behaviour down.

### New in 1.11.0 - Halloween Edition

- **Halloween theme** - for that release the app wore its costume: pumpkin
  orange on a haunted purple night (buttons, notices, cards, every surface).
  It is now one of five themes you can pick in Settings -> Appearance.
- **Full file name on the image screen** - the detail view shows the complete
  file name, wrapped and selectable; gallery captions wrap to two lines.
- **Palette check** - `npm run check:theme` keeps the palettes
  interchangeable (five today): same tokens, same contrast thresholds, no brand
  colours leaking into screens.

### New in 1.10.0

- **Star wallpapers** - a `★` button on an image and a `★` badge on gallery tiles.
  Rotation's "My favourites" now means your **starred pictures**, not prompts.
- **Search, sort & filter the gallery** - search by name **or prompt**, sort
  (newest / oldest / favourites first / A-Z), a favourites-only filter, and a
  name-vs-prompt caption toggle. Your sort and filter are remembered.
- **Long-press action sheet** - set wallpaper / star / save / share / delete from
  the grid, and **Delete is undoable for 5 seconds**.
- **Prompt history screen** - every prompt your wallpapers were made from, built
  from the phone's own gallery (so it works offline), with "Make again" / "Edit".
- **Share & bulk actions** - share an image through the system share sheet;
  multi-select to save or delete several at once.
- **Faster gallery** - cached 360px thumbnails plus list tuning.
- **Engine status** in Settings - which AI engines are ready right now.
- **Storage view & Clear cache** - gallery / thumbnails / cache sizes with a
  one-tap cache clear that never touches your wallpapers.
- **Searchable filenames** (backend) - generated files carry a prompt slug, e.g.
  `pollinations_20260927-1502_lily-pond-at-dawn.png`.
- **Home / Lock / Both** choice when setting a wallpaper (Android).
- **"New wallpaper now"** button and a first-run long-press tip.

- **Generate** from a prompt, or **build** one from dropdowns (see below). 7 size
  presets (inside *More options*), a seed (same seed + prompt = same image), a
  cancel button with elapsed timer, recent prompts, and a *Surprise me* dice with
  20 curated ideas. The primary action is pinned to the bottom of the screen, so
  it is always reachable.
- **Build screen** - assemble a prompt from the desktop app's own lists, merged
  with the desktop keyword bank: 10 **modes** (each with its real style/quality
  wording and its own negative list), plus subjects, settings, styles, lighting,
  colours, moods and atmospheres (130 subjects, 90 settings, 63 styles, 67
  lighting, 19 colours, 54 moods, 59 atmospheres),
  a settings picker, ★ pinned favourites and **Recent** chips on every row,
  and **recipes** (templates with rollable variable slots, importable and
  exportable as `.json`). Named **sessions** save and restore a whole setup.
  Long lists carry a filter field, the last few picks come back as **Recent**
  chips, and the selection is remembered next time the screen opens. A live
  preview shows the sentence as it forms; *Use this prompt* hands the prompt
  (and the mode's negatives) to Generate. *Clear all* can be undone. Mood,
  Subject, Lighting and Setting come first; Mode, Style, Colour and Atmosphere
  are tucked under **More options** (with a count of what is set in there),
  each row's sheet opens with a plain-English hint, and **🎲 Surprise me** is a
  full-width button at the top.
- **Engines** - Pollinations (free, no key), Google Gemini, Hugging Face, Replicate
  (paid). The last three use **your own** keys, stored on the phone only. Your
  engine choice is remembered across restarts; if a saved engine stops being
  usable the app says so instead of silently switching. When a paid engine fails,
  the free one is used and the app tells you.
- **Gallery** - runs from **this phone** by default (your own images, immune to
  server wipes), with the server list available as the other source. Search,
  sort, favourites, tags, source buckets (Generated / Manual / Styled) and
  aspect-ratio filters (16:9 / Portrait / Square), bulk **Export** (original or
  centred 9:16 crop to a picked folder), import the
  wallpapers you saved to an SD-card folder, upload from the device, delete, tag
  a picture or a whole selection and filter by tag, and a
  full-screen viewer with swipe, pinch-zoom, pan and double-tap.
- **When a generation finishes** the image opens full-screen by itself with
  *Set as wallpaper*, *Save to device* and *Generate again* (which re-runs the same
  prompt), plus Copy and Delete.
- **Five themes** - Halloween, frog green, Tide, Blossom and Daylight (light),
  switched in
  Settings -> Appearance. The choice applies instantly across every screen and is
  remembered on the phone.
- **Wallpaper rotation** - one control: `Off` / `Every time I open` / `Once a day`,
  with the source `Surprise me` / `My favourites` / `Random from my gallery`.
  It only ever acts while the app is open, and a failed run backs off for
  2 hours.
- **Access key** - optional shared secret (`FROGPAPER_ACCESS_KEY`). Image URLs also
  accept it as `?key=***` because `<Image>` and `File.downloadFileAsync` cannot send
  headers.

## Repository layout

```
FrogPaperMobile/
|-- backend/                          Flask API (port 5000)
|   |-- app.py                        Routes, validation, JSON errors, access key
|   |-- services/
|   |   |-- image_generation.py       Providers, prompt building, frog/breed variety
|   |   `-- storage.py                Local dir / mounted dir / S3-compatible storage
|   |-- scripts/backup_gallery.py     Mirror a running server's gallery to this PC
|   |-- tests/                        Plain-python test scripts (see Tests)
|   `-- requirements.txt
|-- mobile-app/                       Expo app (SDK 57, RN 0.86)
|   |-- src/data/                     Ported desktop data: promptModes, recipes,
|   |                                 negativePresets, promptOptions
|   |-- src/services/                 api, localGallery, gallerySource, galleryCache,
|   |                                 imageCache, generationQueue, saveTarget,
|   |                                 recipeComposer, negativePresets, promptComposer,
|   |                                 enginePreference, wallpaperRotation, shuffle,
|   |                                 dailyWallpaper, deviceMedia, nativeSave, sentry
|   |-- src/screens/                  Home, Generate, Gallery, Detail, Slideshow,
|   |                                 Settings, Build (PromptBuilder)
|   |-- src/components/               WallpaperImage, ProviderFallbackNotice
|   |-- scripts/                      check-* (node) + extract-desktop-* (python)
|   `-- assets/                       Icons, splash art, mascot (+ assets/source)
`-- docs/                             Status, API, storage, BYOK, cloud notes
```

## Running it

### Backend

```powershell
cd C:\FrogPaperMobile\backend
python -m venv venv
.\venv\Scripts\activate
pip install -r requirements.txt
python app.py                # http://127.0.0.1:5000, also reachable on the LAN
```

### App (development)

```powershell
cd C:\FrogPaperMobile\mobile-app
npm install
npx expo start --web                  # web test at http://localhost:8081
npx expo export --platform web        # bundle check used throughout this project
```

### Release APK for the phone

```powershell
$env:ANDROID_HOME = 'C:\Users\alive\AppData\Local\Android\Sdk'   # required, or Gradle
                                                                     # says "SDK location not found"
cd C:\FrogPaperMobile\mobile-app\android
.\gradlew.bat assembleRelease
adb install -r app\build\outputs\apk\release\app-release.apk
```

The APK is written to `mobile-app\android\app\build\outputs\apk\release\app-release.apk`.
If the launcher still shows an older icon after reinstalling, remove and re-add the
home-screen shortcut - Android caches launcher icons aggressively.

## Where wallpapers live

| Where | What is there | Notes |
|-------|---------------|-------|
| **Phone - the app's own store** (`<documentDirectory>/wallpapers/`) | the default gallery | persistent, survives every restart and every server deploy |
| Phone - your SD-card / photo folder | what you tap *Save to device* on, and what **Import from my SD folder** reads | destination chosen in Settings -> Wallpaper |
| Server gallery (`backend/static/images`, or your bucket when S3 is configured) | the optional "server" gallery source | on Render this is **ephemeral** - a deploy or restart wipes it |
| PC - `C:\FrogPaperBackups` | manual backups | `backend/scripts/backup_gallery.py` mirrors a running server |

Generated wallpapers are deliberately **not committed to git**: the repository is
public and they are personal images.

## Configuration

| Variable | Purpose | Default |
|----------|---------|---------|
| `PORT` | backend port | `5000` |
| `FROGPAPER_ACCESS_KEY` | optional shared secret; when set, every `/api/*` call needs it | unset (open) |
| `FROGPAPER_IMAGES_DIR` | gallery directory (e.g. a mounted Render disk) | `backend/static/images` |
| `FROGPAPER_S3_*` | S3-compatible storage (Cloudflare R2 / AWS S3 / MinIO) | unset (local disk) |

Details in `docs/STORAGE.md`. The app resolves the backend automatically (Expo dev
host, or LAN IP / emulator alias) and can be pointed at any URL in
Settings -> Advanced.

## Tests

Plain Python and Node scripts - no pytest, no test runner. Run `npm install`
in `mobile-app/` first: the Node checks use Babel (and `check:ui` uses
react-test-renderer) to load the app's ESM/JSX modules directly.

| Command | What it covers |
|---------|----------------|
| `npm run check:local-gallery` (in `mobile-app/`) | phone gallery store, SD import bridge (36) |
| `npm run check:recipelib` | saved recipes + favourites store (40) |
| `npm run check:keywords` | keyword bank merge, caps, subject expansion (109) |
| `npm run check:recipes` | recipes, variable slots, negative presets (117) |
| `npm run check:recipetransfer` | recipe JSON export/import, desktop format round-trip (36) |
| `npm run check:builder` | prompt builder, modes, composition (93) |
| `npm run check:ui` | mounts the Build screen: every dropdown, the filter, recents, undo, recipes, live theme switch (160) |
| `npm run check:screens` | every screen mounts under the theme provider; Settings -> Appearance flow, all five themes, Home/Settings shortcuts, Generate/Detail/Gallery/History usability checks (64) |
| `npm run check:engine` | engine preference persistence + provider info labels & filename prefixes (64) |
| `npm run check:rotation` | wallpaper rotation frequencies, sources, cooldown retryAt, last-change record (67) |
| `npm run check:offline` | offline cache + generation queue, incl. cancel + mid-run removal (33) |
| `npm run check:galleryfilters` | gallery buckets, ratio tolerances, 9:16 crop geometry, prefs (38) |
| `npm run check:favorites` | starred pictures + remembered update answer (21) |
| `npm run check:tags` | wallpaper tags: normalising, caps, bulk edits, pruning, damaged store (58) |
| `npm run check:pins` | pinned ★ favourites in Build pickers: order, dedupe, store, wiring (37) |
| `npm run check:sessions` | named sessions: fields, auto-name, overwrite, locked engine, wiring (46) |
| `npm run check:update` | version compare, APK asset picking, offline / no-releases states, update prompt + install wiring (49) |
| `npm run check:theme` | every palette: same tokens, same contrast, no raw colours (51) |
| `npm run check:versions` | app.json / package.json agree; Gradle too when `android/` exists (5) |
| `npm run check:ios` | iOS readiness: bundle id, build number, EAS iOS profiles, Photos permission, capability gating on Home/Settings/Generate/Detail/Gallery, Android-only guards (27) |
| `npm run check:navigation` | every screen is registered and reachable (19) |
| `npm run check:welcome` | first-run flag, replay from Settings (19) |
| `npm run check:errorlog` | error log cap, describe, clear (29) |
| `npm run check:accesskey` | optional shared secret plumbing (23) |
| `npm run check:byok` | BYOK keys via secure storage, web fallback, migration (30) |
| `python backend/tests/test_filenames.py` | searchable filename slugs (17) |
| `python backend/tests/test_subject_enhancer.py` | prompt building + frog variety (98) |
| `python backend/tests/test_focal_placement.py` | centred focal point cue in every provider prompt (12) |
| `python backend/tests/test_storage.py` | storage layer, routes, S3 via a fake bucket (131) |
| `python backend/tests/test_provider_chain.py` | provider wiring + fallbacks (17) |
| `python backend/tests/test_wallpaper_fit.py` | tall-wallpaper geometry (14) |

The two provider/wallpaper scripts talk to the *running* server paths and need
`backend/access_key.txt` moved aside temporarily (they do not send the key).

## Verified for 1.17.1 (2026-12-17)

| Check | Result |
|-------|--------|
| Backend prompt tests | PASS - focal placement 12, subject enhancer 98, filenames 17 |
| App checks (the `check:*` suites) | 27 of 28 suites pass; `check:theme` has 2 pre-existing failures (raw hex colours in GalleryScreen / HistoryScreen / ColorPicker / Slider / TextOverlaySheet; themedStyles bypass in ColorPicker / Slider) |
| Version check (`check:versions`) | PASS - 8/8; app.json, package.json and build.gradle agree on 1.17.1 / versionCode 60 |
| Release APK | **NOT BUILT for 1.17.1** - build and sign with the release key, then verify with `apksigner` |

## Verified for 1.16.0 (2026-12-03)

| Check | Result |
|-------|--------|
| App checks (the `check:*` suites) | PASS - 25 suites, 1,200 checks + signing-config (6); `check:sentry` passes with 2 intended warnings |
| Device test + signed APK | see release notes - build and `apksigner verify` before publishing |

## Verified for 1.14.0 (2026-11-22)

| Check | Result |
|-------|--------|
| App checks (the `check:*` suites) | PASS - 19 suites, 929 checks (`check:sentry` and `check:signing-config` also pass) |
| Sentry checks | PASS with 2 warnings (no DSN configured, as intended) |
| Web bundle compiles (`npx expo export --platform web`) | PASS - 1.2 MB bundle |
| App runs in a browser (`npx expo start --web`) | PASS - all five themes switched by hand; Build dropdowns, filter, recents, undo, recipe picker used |
| Release APK | **NOT RUN for 1.14.0** - build and sign before publishing (versionCode 56) |

## Verified on the device (2026-10-18, 1.12.0)

| Check | Result |
|-------|--------|
| Backend checks (offline) | PASS - subject enhancer 98 + filenames 17 |
| Release APK builds and is release-key signed | PASS - 1.12.0 / versionCode 51 (`apksigner verify`) |
| Access key gate | PASS - `/api/gallery` 401 without the key, 200 with it |
| Offline gallery + generation queue | PASS - verified in airplane mode on the device |
| Phone gallery + SD import | PASS - imported 8 wallpapers from the owner's folder on the device |
| Frog variety | PASS - 17 frog + 5 toad breeds, different species across live generations |
| Engine choice persistence | PASS - survives screen changes and a full app restart |
| Automatic wallpaper engine | PASS - saved engine sent, fallback rejected, 64 + 64 rotation/engine checks |
| Locked-engine help + bottom tabs + update prompt | PASS - new in this revision (locked-engine BYOK sheet, 4-destination tab bar, one-time-per-version modal, Detail 'Made with' row, Settings 'Last automatic change' row) |

## Troubleshooting

**The gallery looked empty / "lost my images"** - before 1.9.39 the gallery was only
the server's list, and the server's storage is wiped by every deploy. The default
source is now **this phone**; switch sources in Settings -> Wallpaper -> Gallery
source, and pull older saves in with **Import from my SD folder**.

**The engine list is empty** - the phone has no internet. The app now says so and
offers Retry; check Wi-Fi or airplane mode.

**"Backend offline"** - the backend isn't running or isn't reachable. Locally start
`python app.py`. On the LAN make sure Windows Firewall allows Python on private
networks.

**Odd or incoherent generations** - the free Pollinations model is the weak one,
especially with unusual subjects; switching to Hugging Face gives noticeably better
results.

## Documentation

- `docs/START_HERE_TOMORROW.md` - current state, build cheat sheet, to-dos
- `docs/BACKEND_COMPLETE.md`, `docs/STORAGE.md`, `docs/BYOK_USER_API_KEYS.md`
- `docs/CLOUD_DEPLOY.md`, `docs/CLOUD_PERSISTENCE.md`, `docs/DEV_BUILD.md`
- `docs/PLAN_STATUS.md` - the project against the original conversion plan
