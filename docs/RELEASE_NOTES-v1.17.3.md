# FrogPaper Mobile 1.17.3 - release notes

**App 1.17.3 (versionCode 62) · Android 7.0+**

A quick fix for the community chat on edge-to-edge devices.

## Fixed

- **Chat input unusable under the system navigation bar.** On phones running
  edge-to-edge (gesture navigation or 3-button nav), the chat's text field
  sat underneath the back / home / recents buttons and could not be typed
  into. The chat view now respects the system navigation-bar inset, so the
  input row always sits above it.

## Checks

- `npm run check:versions` - 8/8; `app.json`, `package.json` and
  `android/app/build.gradle` agree on **1.17.3 / versionCode 62**.
- Release APK: built, signed with the release key (CN=FrogPaper) and verified
  with `aapt` + `apksigner verify`.

APK SHA-256: `0f5a78592796e079d8da8749b877477414949c0bb965300d2e70d27033c55d83`

## Install

1. Download `FrogPaper-release-signed.apk` below.
2. Android 7.0 or newer. Allow installs from your browser or file manager when
   Android asks ("Install unknown apps").
3. Install over an existing FrogPaper install - same release key, app data kept.
