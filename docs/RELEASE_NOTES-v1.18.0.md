# FrogPaper Mobile 1.18.0 - release notes

**App 1.18.0 (versionCode 63) · Android 7.0+**

A calmer Home screen, Community chat in the bottom tab bar, and a tidier Settings screen.

## New

- **Simpler Home screen.** Home now shows just three cards: Generate a wallpaper,
  Browse gallery and New wallpaper now. The old Prompt history, Community chat and
  Settings cards are gone from Home.
- **Community chat is a bottom tab.** Chat now sits next to Home, Generate, Gallery
  and Settings in the bottom tab bar, so The Pond is always one tap away.
- **Prompt history is a regular Settings entry.** It sits at the top of Settings with
  the same card look as everything else there; tap it to open Prompt history.

## Checks

- `npm run check:versions` - 8/8; `app.json`, `package.json` and
  `android/app/build.gradle` agree on **1.18.0 / versionCode 63**.
- All 28 app `check:*` suites pass (including `check:screens` 42/42).
- Release APK: built, signed with the release key (CN=FrogPaper) and verified
  with `aapt` + `apksigner verify`.

APK SHA-256: `b0a29277ae92d4e56bde3db44ac88b11c46485335ee9525e3a181d1bfe70451d`

## Install

1. Download `FrogPaper-release-signed.apk` below.
2. Android 7.0 or newer. Allow installs from your browser or file manager when
   Android asks ("Install unknown apps").
3. Install over an existing FrogPaper install - same release key, app data kept.
