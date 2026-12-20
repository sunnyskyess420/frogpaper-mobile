# Handoff: FrogPaper Mobile 1.18.0 release

_Status: release built, signed and published (completed by AutoClaw)._

## Released

App **1.18.0 (versionCode 63)** — UI changes:
- Home shows three cards: Generate a wallpaper, Browse gallery, New wallpaper now.
- Community chat is a 5th bottom tab (Home · Generate · Gallery · Chat · Settings).
- Prompt history is a regular entry at the top of Settings.

## Done

- Version bump to **1.18.0 / versionCode 63** in `mobile-app/app.json`,
  `mobile-app/package.json`, `mobile-app/package-lock.json`, `mobile-app/android/app/build.gradle`.
- `npm run check:versions` 8/8; all 28 app `check:*` suites pass.
- Release APK built with `FrogPaperWebsite\tools\release.ps1`, signed with the FrogPaper
  release key (cert SHA-256 `f59a1728…`), verified with `aapt` (`versionCode='63' versionName='1.18.0'`)
  and `apksigner`.
  - File: `FrogPaper-release-signed.apk` (repo root), 80,880,891 bytes
  - SHA-256: `b0a29277ae92d4e56bde3db44ac88b11c46485335ee9525e3a181d1bfe70451d`
  - Build log: `build-1.18.0.log` (scratch, not committed)
- `docs/RELEASE_NOTES-v1.18.0.md` written with the SHA-256.
- GitHub release `v1.18.0` published on `sunnyskyess420/frogpaper-mobile` with
  asset `FrogPaper-release-signed.apk` and the release notes as its description.
- Website `E:\C drive\FrogPaper\FrogPaperWebsite` updated and pushed: version strings
  → 1.18.0, What's new section rewritten, changelog list has the v1.18.0 entry
  ("18 releases"), APK SHA-256 updated in both `data-android-sha256` spots.

## Notes

- Release keystore: `mobile-app/android/keystore.properties` + `app/frogpaper-release.keystore`
  (signer `CN=FrogPaper`; cert SHA-256 `f59a1728b2c14921358137277d596125845b0a83f7e45aaf9c54137307bc0644`).
- Phone `R5CXC1MSVSM` was not visible to adb; APK was not installed on the phone in this session.
- Untracked scratch files left in the mobile repo (do not commit): `preview.html`,
  `preview.png`, `preview-shot.js`, `build-1.18.0.log`, `docs/HANDOFF_TO_DEVIN_1.17.1.md`.
- Website repo has a pre-existing untracked `icon-options.html` (not committed).
