# FrogPaper Mobile 1.17.1 - release notes

**App 1.17.1 (versionCode 60) · Android 7.0+**

A small, backend-led release: new wallpapers put the subject where you can
actually see it on a phone home screen.

## Changed

- **Focal point centred in the image.** Generated wallpapers used to place the
  main subject low in the frame, where home-screen icons and the dock cover it.
  The prompt now asks for the main subject and focal point to sit in the middle
  of the image, not at the bottom, with a calm uncluttered lower area so phone
  icons do not cover it. This is a prompt-only change on the backend
  (**1.9.47**, already live on Render) and applies to every engine -
  Pollinations, Hugging Face, Replicate and Gemini. No app UI changed; the APK
  carries the version bump so in-app updates pick the release up.

## Checks

- `python backend/tests/test_focal_placement.py` - 12 checks, all pass.
- `python backend/tests/test_subject_enhancer.py` - 98 checks, all pass.
- `python backend/tests/test_filenames.py` - 17 checks, all pass.
- App `check:*` suites - 27 of 28 pass; `check:theme` has 2 pre-existing
  failures (raw hex colours in GalleryScreen / HistoryScreen / ColorPicker /
  Slider / TextOverlaySheet; themedStyles bypass in ColorPicker / Slider),
  unrelated to this release.
- `npm run check:versions` - 8/8; `app.json`, `package.json` and
  `android/app/build.gradle` agree on **1.17.1 / versionCode 60**.
- Release APK: built, signed with the release key (CN=FrogPaper, SHA-256
  `f59a1728b2c14921358137277d596125845b0a83f7e45aaf9c54137307bc0644`)
  and verified with `aapt` (versionCode 60 / versionName 1.17.1) and
  `apksigner verify`.

## Install

1. Download `FrogPaper-release-signed.apk` below.
2. Android 7.0 or newer. Allow installs from your browser or file manager when
   Android asks ("Install unknown apps").
3. Install over an existing FrogPaper install - this build is signed with the
   same release key, so there is no need to uninstall first.

APK SHA-256: DA737FE5E0B03FCFA5D32856447B83B5FAF81ABF0F429607CB155328A59CBC0B
