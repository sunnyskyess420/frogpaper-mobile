# FrogPaper Mobile 1.16.0 - release notes

**App 1.16.0 (versionCode 58) · Android 7.0+**

The biggest mobile update yet: the Build screen gets the desktop app's full
vocabulary, the gallery gets real filters and bulk export, the generation
queue becomes cancellable, recipes travel as files, and Android updates
install themselves.

This release also carries the gallery **tags** feature that was staged as
1.15.0 - that version was never published on its own, so everything lands here.

## New

- **Pinned ★ favourites in every Build picker.** Star any option - subject,
  style, lighting, mood, atmosphere, setting, mode - and it collects in a
  *Favourites* section at the top of that row's sheet, above Recent. Pins are
  remembered per row on the phone.
- **Named sessions.** Save a whole setup under a name and load it back in one
  tap: on Build it captures every row, the recipe and its slots, and the exact
  prompt; on Generate it adds engine, size preset and seed. Overwrite-by-name,
  capped at 30, delete with confirm.
- **The desktop's full prompt banks.** Build pickers now offer the desktop
  app's complete lists: 130 subjects, **90 settings** (a brand-new picker row
  where a small suggestion list used to be), 63 styles, 67 lighting options,
  19 colours, 54 moods and 59 atmospheres. Every list has a search field, and
  *Randomise* draws from the same banks - so 🎲 can produce places like
  "alchemist's tower at midnight".
- **Gallery filters, desktop-style.** Two new chip rows above the grid:
  source buckets - All / Generated / Manual / Styled - and aspect ratios
  (16:9 / Portrait / Square) measured from the real pixels with the desktop's
  exact tolerances. They compose with search, sort, favourites and tags, show
  live counts as image sizes are probed, and are remembered between visits.
- **Bulk export.** In select mode, *Export* writes the chosen images -
  original size or a centred 9:16 crop - to a folder you pick with Android's
  folder picker (or the photo library elsewhere). The folder is chosen before
  anything is written, so cancelling leaves no partial files, and one bad
  image never strands the rest. No generation credits involved.
- **Recipe import / export.** Every recipe gets a ⇪ button that shares a
  `.json` file the desktop app imports directly - fill-in-the-blank slots
  survive the trip. *Import a recipe (.json)…* brings desktop recipes onto the
  phone the same way, and malformed files get a readable reason instead of a
  crash.
- **Cancellable generation queue.** The offline queue now lists every waiting
  prompt with its size and a per-row remove button, plus *Stop after this
  one* while a run is busy - it aborts the in-flight request for real. A
  prompt removed mid-run is now skipped instead of still being generated (and
  paid for).
- **In-app updates on Android.** *Get update* (Home) and *Download & install*
  (Settings) now download the release APK, verify it - byte size against the
  release asset and the APK's zip signature - and hand it straight to
  Android's installer. A partial or bogus download is deleted, never
  installed. Other platforms still open the release page.
- **Gallery tags** (staged as 1.15.0): tag a picture from its long-press
  sheet or a whole selection at once; tags filter the grid with live counts,
  de-duplicate case and spacing, cap at 8 per picture, and are cleaned up
  when pictures are deleted.

## Under the hood

- 25 `check:*` suites, 1,200 headless assertions - every feature above is
  pinned by tests, including the desktop's exact ratio tolerances and crop
  geometry, the queue's abort path, and the APK verification rules.
- New dependencies: `expo-document-picker` (recipe import),
  `expo-intent-launcher` (APK install intent). `REQUEST_INSTALL_PACKAGES`
  added to the manifest for the installer hand-off.
- The queue's run loop now re-reads the live queue before every request, so
  mid-run removals are honoured; concurrent callers still share one run.

## Install

1. Download `FrogPaper-release-signed.apk` below.
2. Android 7.0 or newer. Allow installs from your browser or file manager when
   Android asks ("Install unknown apps").
3. Install over an existing FrogPaper install - this build is signed with the
   same release key, so there is no need to uninstall first.

APK SHA-256: `af1b98724c41d46c333044f51d8ddcfeea0aa4cd9df93110f806d5455b0c2677`
